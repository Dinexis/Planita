import { asc, eq, inArray, sql } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";
import {
  permissions,
  rolePermissions,
  roles,
  userRoles,
  users,
} from "#shared/db/schema.js";
import type { AuditEntry } from "#shared/locations.js";
import {
  type AssignableRole,
  ROLES_MANAGE,
  type RolesListResponse,
  type RoleUser,
} from "#shared/roles.js";
import { historyForType } from "../audit/history.js";
import type { Db } from "../db/client.js";

export const ROLE_ENTITY = "user_roles";

export type SetRolesResult =
  | { kind: "ok"; user: RoleUser }
  | { kind: "not_found" }
  | { kind: "invalid_role" }
  | { kind: "version_conflict"; current: RoleUser }
  | { kind: "last_role_manager"; current: RoleUser };

/** Role management persistence (story 4656b5b9, ADR-004: no SQL in endpoints). */
export interface RoleRepository {
  list(): Promise<RolesListResponse>;
  /** Replaces the user's assignable roles with `roleIds`, atomically. */
  setRoles(
    userId: string,
    roleIds: string[],
    version: number,
    actorId: string,
  ): Promise<SetRolesResult>;
  history(): Promise<AuditEntry[]>;
}

type Outcome = {
  user_exists: boolean;
  version_ok: boolean;
  changed: boolean;
  guard_ok: boolean;
};

export class DrizzleRoleRepository implements RoleRepository {
  constructor(private readonly db: Db) {}

  private async assignableRoles(): Promise<AssignableRole[]> {
    const rows = await this.db
      .select({
        id: roles.id,
        key: roles.key,
        name: roles.name,
        // Spelled out: in a single-table select drizzle renders columns
        // unqualified, and "id" would bind to the subquery's tables.
        managesRoles: sql<boolean>`exists (
          select 1 from role_permissions rp
          join permissions p on p.id = rp.permission_id
          where rp.role_id = "roles"."id" and p.key = ${ROLES_MANAGE}
        )`,
      })
      .from(roles)
      .where(eq(roles.assignable, true))
      .orderBy(asc(roles.name));
    return rows.map((r) => ({ ...r, managesRoles: Boolean(r.managesRoles) }));
  }

  private async users(ids?: string[]): Promise<RoleUser[]> {
    const rows = await this.db
      .select({
        id: users.id,
        email: users.email,
        version: users.roleVersion,
        roleIds: sql<string[]>`coalesce(
          array_agg(${roles.id} order by ${roles.name}) filter (where ${roles.id} is not null),
          '{}'
        )`,
      })
      .from(users)
      .leftJoin(userRoles, eq(userRoles.userId, users.id))
      .leftJoin(
        roles,
        sql`${roles.id} = ${userRoles.roleId} and ${roles.assignable}`,
      )
      .where(ids ? inArray(users.id, ids) : undefined)
      .groupBy(users.id)
      .orderBy(asc(users.email));
    return rows;
  }

  async list() {
    const [assignable, all] = await Promise.all([
      this.assignableRoles(),
      this.users(),
    ]);
    return { roles: assignable, users: all };
  }

  async setRoles(
    userId: string,
    roleIds: string[],
    version: number,
    actorId: string,
  ): Promise<SetRolesResult> {
    const assignable = await this.assignableRoles();
    if (roleIds.some((id) => !assignable.some((r) => r.id === id)))
      return { kind: "invalid_role" };
    // At most one audit row per assignable role; ids come from the app (ADR-004).
    const auditIds = assignable.map(() => uuidv7());
    const desired = `{${roleIds.join(",")}}`;
    const ids = `{${auditIds.join(",")}}`;

    // neon-http batch = one transaction. The advisory lock serialises every
    // role write, so two planners cannot revoke each other at the same moment
    // and leave nobody with roles.manage (AC4). Under READ COMMITTED the
    // second statement sees everything committed before the lock was granted.
    const [, result] = await this.db.batch([
      this.db.execute(
        // Per tenant (8fea1e0b): tenants never serialise each other.
        sql`select pg_advisory_xact_lock(hashtext(${ROLES_MANAGE} || ':' || current_setting('app.tenant_id')))`,
      ),
      this.db.execute<Outcome>(sql`
        with
        assignable as (select id, name from ${roles} where assignable),
        manager_roles as (
          select rp.role_id from ${rolePermissions} rp
          join ${permissions} p on p.id = rp.permission_id
          where p.key = ${ROLES_MANAGE}
        ),
        target as (
          select id from ${users} where id = ${userId} and role_version = ${version}
        ),
        cur as (
          select ur.role_id from ${userRoles} ur
          join assignable a on a.id = ur.role_id
          where ur.user_id = ${userId}
        ),
        des as (select unnest(${desired}::uuid[]) as role_id),
        added as (select role_id from des except select role_id from cur),
        removed as (select role_id from cur except select role_id from des),
        changed as (
          select exists (select 1 from added) or exists (select 1 from removed) as v
        ),
        holders_before as (
          select distinct ur.user_id from ${userRoles} ur
          where ur.role_id in (select role_id from manager_roles)
        ),
        holders_after as (
          select user_id from holders_before where user_id <> ${userId}
          union
          select ${userId}::uuid from (
            select ur.role_id from ${userRoles} ur
            where ur.user_id = ${userId}
              and ur.role_id not in (select id from assignable)
            union
            select role_id from des
          ) r
          where r.role_id in (select role_id from manager_roles)
        ),
        guard as (
          select exists (select 1 from holders_after)
              or not exists (select 1 from holders_before) as ok
        ),
        bumped as (
          update ${users}
          set role_version = role_version + 1, updated_at = now()
          where id in (select id from target)
            and (select v from changed)
            and (select ok from guard)
          returning id
        ),
        del as (
          delete from ${userRoles}
          where user_id in (select id from bumped)
            and role_id in (select role_id from removed)
          returning role_id
        ),
        ins as (
          insert into ${userRoles} (user_id, role_id)
          select b.id, a.role_id from bumped b cross join added a
          returning role_id
        ),
        events as (
          select role_id, 'role_granted' as action from added
          union all
          select role_id, 'role_revoked' as action from removed
        ),
        numbered as (
          select e.role_id, e.action,
                 row_number() over (order by e.action, e.role_id) as rn
          from events e
        ),
        audit as (
          insert into audit_events (id, entity_type, entity_id, action, actor_user_id, changes)
          select (${ids}::uuid[])[n.rn], ${ROLE_ENTITY}, b.id, n.action, ${actorId}::uuid,
                 case when n.action = 'role_granted'
                   then jsonb_build_object('role', jsonb_build_object('from', null, 'to', a.name))
                   else jsonb_build_object('role', jsonb_build_object('from', a.name, 'to', null))
                 end
          from bumped b
          cross join numbered n
          join assignable a on a.id = n.role_id
          returning id
        )
        select
          exists (select 1 from ${users} where id = ${userId}) as user_exists,
          exists (select 1 from target) as version_ok,
          (select v from changed) as changed,
          (select ok from guard) as guard_ok,
          (select count(*) from del) + (select count(*) from ins)
            + (select count(*) from audit) as written
      `),
    ]);
    const outcome = (result as { rows: Outcome[] }).rows[0];
    if (!outcome?.user_exists) return { kind: "not_found" };
    const [current] = await this.users([userId]);
    if (!current) return { kind: "not_found" };
    if (!outcome.version_ok) return { kind: "version_conflict", current };
    if (outcome.changed && !outcome.guard_ok)
      return { kind: "last_role_manager", current };
    return { kind: "ok", user: current };
  }

  history() {
    return historyForType(this.db, ROLE_ENTITY);
  }
}
