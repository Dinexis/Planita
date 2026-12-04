// In-memory role management (story 4656b5b9). Shares users and role keys with
// the auth fake, so a change shows up in the permissions of the next token.

import { v7 as uuidv7 } from "uuid";
import type { AuditEntry } from "#shared/locations.js";
import { ROLES_MANAGE, type RoleUser } from "#shared/roles.js";
import type { RoleRepository, SetRolesResult } from "../roles/repository.js";
import type { InMemoryAuthRepository } from "./fakes.js";

export const ROLE_IDS = {
  planner: "01a1ba61-3987-7335-b191-45b842820e6d",
  planning_assistant: "01a23a57-3173-76c0-bc0c-3ef5534f3014",
  member: "01a1ba61-3987-7335-b191-45b842820e00",
} as const;

const ROLES = [
  { id: ROLE_IDS.planner, key: "planner", name: "Planerin", assignable: true },
  {
    id: ROLE_IDS.planning_assistant,
    key: "planning_assistant",
    name: "Planungsassistenz",
    assignable: true,
  },
  { id: ROLE_IDS.member, key: "member", name: "Mitglied", assignable: false },
];

export class InMemoryRoleRepository implements RoleRepository {
  versions = new Map<string, number>();
  audit: (AuditEntry & { actorId: string })[] = [];
  private tick = 0;

  constructor(private readonly auth: InMemoryAuthRepository) {}

  private assignable() {
    return ROLES.filter((r) => r.assignable)
      .map(({ id, key, name }) => ({
        id,
        key,
        name,
        managesRoles: (this.auth.rolePermissions[key] ?? []).includes(
          ROLES_MANAGE,
        ),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }
  private keys(userId: string) {
    let keys = this.auth.userRoleKeys.get(userId);
    if (!keys) {
      keys = new Set();
      this.auth.userRoleKeys.set(userId, keys);
    }
    return keys;
  }
  private row(userId: string): RoleUser | null {
    const user = this.auth.users.get(userId);
    if (!user) return null;
    const keys = this.keys(userId);
    return {
      id: user.id,
      email: user.email,
      roleIds: this.assignable()
        .filter((r) => keys.has(r.key))
        .map((r) => r.id),
      version: this.versions.get(userId) ?? 1,
    };
  }
  private holdsManage(userId: string) {
    return [...this.keys(userId)].some((k) =>
      (this.auth.rolePermissions[k] ?? []).includes(ROLES_MANAGE),
    );
  }

  async list() {
    return {
      roles: this.assignable(),
      users: [...this.auth.users.keys()]
        .map((id) => this.row(id) as RoleUser)
        .sort((a, b) => a.email.localeCompare(b.email)),
    };
  }

  async setRoles(
    userId: string,
    roleIds: string[],
    version: number,
    actorId: string,
  ): Promise<SetRolesResult> {
    const roles = this.assignable();
    if (roleIds.some((id) => !roles.some((r) => r.id === id)))
      return { kind: "invalid_role" };
    const current = this.row(userId);
    if (!current) return { kind: "not_found" };
    if (current.version !== version)
      return { kind: "version_conflict", current };
    const added = roleIds.filter((id) => !current.roleIds.includes(id));
    const removed = current.roleIds.filter((id) => !roleIds.includes(id));
    if (added.length + removed.length === 0)
      return { kind: "ok", user: current };

    const holdersBefore = [...this.auth.users.keys()].filter((id) =>
      this.holdsManage(id),
    );
    const keys = this.keys(userId);
    const snapshot = new Set(keys);
    for (const r of roles) {
      if (added.includes(r.id)) keys.add(r.key);
      if (removed.includes(r.id)) keys.delete(r.key);
    }
    const holdersAfter = [...this.auth.users.keys()].filter((id) =>
      this.holdsManage(id),
    );
    if (holdersBefore.length > 0 && holdersAfter.length === 0) {
      this.auth.userRoleKeys.set(userId, snapshot);
      return { kind: "last_role_manager", current };
    }
    this.versions.set(userId, version + 1);
    const name = (id: string) => roles.find((r) => r.id === id)?.name;
    for (const id of added)
      this.log(userId, "role_granted", actorId, null, name(id));
    for (const id of removed)
      this.log(userId, "role_revoked", actorId, name(id), null);
    return { kind: "ok", user: this.row(userId) as RoleUser };
  }

  private log(
    entityId: string,
    action: AuditEntry["action"],
    actorId: string,
    from: unknown,
    to: unknown,
  ) {
    this.audit.push({
      id: uuidv7(),
      entityId,
      action,
      actorId,
      actorEmail: this.auth.users.get(actorId)?.email ?? null,
      occurredAt: new Date(Date.now() + this.tick++).toISOString(),
      changes: { role: { from: from ?? null, to: to ?? null } },
    });
  }

  async history() {
    return [...this.audit].reverse().map(({ actorId: _a, ...e }) => e);
  }
}
