import type { PGlite } from "@electric-sql/pglite";
import { sql } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { MANDANT_1_ID } from "#shared/tenants.js";
import { DrizzleEmployeeRepository } from "../employees/repository.js";
import { DrizzleLocationRepository } from "../locations/repository.js";
import { DrizzleRoleRepository } from "../roles/repository.js";
import { DrizzleTenantSettingsRepository } from "../tenants/settings-repository.js";
import { appDb, migratedPglite } from "../test-support/pglite.js";
import type { Db } from "./client.js";
import { runWithTenant } from "./tenant-context.js";

// PGlite runs in-process WebAssembly; give it room on a loaded CI runner.
vi.setConfig({ testTimeout: 20_000 });

// AC1/AC4/AC6 of story 8fea1e0b against the real migrations (RLS enabled by
// 0023): two tenants with a row in every tenant table, checked as the app
// role through the same client the API uses.
const A = MANDANT_1_ID;
const B = "01a2414c-b7ca-763e-b610-d59f4be6b000";
const idOf = (t: "a" | "b", n: number) =>
  `01a2414c-b7ca-7000-8000-${t === "a" ? "a" : "b"}${String(n).padStart(11, "0")}`;

const TENANT_TABLES = [
  "users",
  "roles",
  "role_permissions",
  "user_roles",
  "audit_events",
  "location_kinds",
  "locations",
  "location_staffing",
  "contract_types",
  "qualifications",
  "system_accesses",
  "employees",
  "employee_qualifications",
  "employee_system_accesses",
  "employee_locations",
  "absences",
  "availability_rules",
  "shift_assignments",
  "shift_overrides",
  "schedule_copies",
  "schedule_publications",
  "tenant_settings",
] as const;

/** One row per tenant table, inserted as the migration owner (bypasses RLS). */
function seedSql(tenant: string, t: "a" | "b") {
  const id = (n: number) => `'${idOf(t, n)}'`;
  return `
    insert into users (id, tenant_id, email, password_hash) values (${id(1)}, '${tenant}', '${t}@example.org', 'x');
    insert into roles (id, tenant_id, key, name) values (${id(2)}, '${tenant}', 'rls_${t}', 'Rolle ${t}');
    insert into role_permissions (tenant_id, role_id, permission_id) select '${tenant}', ${id(2)}, id from permissions limit 1;
    insert into user_roles (tenant_id, user_id, role_id) values ('${tenant}', ${id(1)}, ${id(2)});
    insert into audit_events (id, tenant_id, entity_type, entity_id, action) values (${id(3)}, '${tenant}', 'location', ${id(5)}, 'created');
    insert into location_kinds (id, tenant_id, name) values (${id(4)}, '${tenant}', 'Art ${t}');
    insert into locations (id, tenant_id, name, kind_id) values (${id(5)}, '${tenant}', 'Standort ${t}', ${id(4)});
    insert into location_staffing (tenant_id, location_id) values ('${tenant}', ${id(5)});
    insert into contract_types (id, tenant_id, name, weekly_minutes) values (${id(6)}, '${tenant}', 'Vertrag ${t}', 600);
    insert into qualifications (id, tenant_id, name) values (${id(7)}, '${tenant}', 'Quali ${t}');
    insert into system_accesses (id, tenant_id, name) values (${id(8)}, '${tenant}', 'System ${t}');
    insert into employees (id, tenant_id, first_name, last_name, contract_type_id) values (${id(9)}, '${tenant}', 'Vor ${t}', 'Nach ${t}', ${id(6)});
    insert into employee_qualifications (tenant_id, employee_id, qualification_id) values ('${tenant}', ${id(9)}, ${id(7)});
    insert into employee_system_accesses (tenant_id, employee_id, system_access_id) values ('${tenant}', ${id(9)}, ${id(8)});
    insert into employee_locations (tenant_id, employee_id, location_id, trained, preference) values ('${tenant}', ${id(9)}, ${id(5)}, true, 'neutral');
    insert into absences (id, tenant_id, employee_id, kind, start_date, end_date) values (${id(10)}, '${tenant}', ${id(9)}, 'vacation', '2026-12-07', '2026-12-08');
    insert into availability_rules (id, tenant_id, employee_id, weekdays) values (${id(11)}, '${tenant}', ${id(9)}, '{mon}');
    insert into schedule_copies (id, tenant_id, source_start, target_starts, location_ids, copied) values (${id(12)}, '${tenant}', '2026-11-30', '[]', '[]', 0);
    insert into shift_assignments (id, tenant_id, location_id, employee_id, date, start_time, end_time, shift_start, shift_end, copy_id)
      values (${id(13)}, '${tenant}', ${id(5)}, ${id(9)}, '2026-12-01', '08:00', '12:00', '08:00', '12:00', ${id(12)});
    insert into shift_overrides (id, tenant_id, location_id, date, kind) values (${id(14)}, '${tenant}', ${id(5)}, '2026-12-02', 'closed');
    insert into schedule_publications (tenant_id, week_start, snapshot) values ('${tenant}', '2026-11-30', '{}');
  `;
}

let pg: PGlite;
let db: Db;

/** Runs SQL as the app role inside `tenant` ('' = no tenant context). */
function asApp<T = Record<string, unknown>>(tenant: string, text: string) {
  return pg.transaction(async (tx) => {
    await tx.query(
      "select set_config('role', 'schichtplaner_app', true), set_config('app.tenant_id', $1, true)",
      [tenant],
    );
    return tx.query<T>(text);
  });
}

async function failure(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    const err = e as { message: string; cause?: { message: string } };
    return err.cause?.message ?? err.message;
  }
  throw new Error("expected the statement to fail");
}

beforeAll(async () => {
  pg = await migratedPglite();
  db = appDb(pg);
  await pg.exec(`
    insert into tenants (id, name) values ('${B}', 'Mandant B');
    insert into tenant_settings (tenant_id) values ('${B}');
    ${seedSql(A, "a")}
    ${seedSql(B, "b")}
  `);
}, 60_000);

describe("RLS is enabled and forced (0023)", () => {
  it("on every tenant table", async () => {
    const r = await pg.query<{
      relname: string;
      on: boolean;
      forced: boolean;
    }>(`
      select relname, relrowsecurity as on, relforcerowsecurity as forced
      from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r'
        and exists (select 1 from pg_attribute where attrelid = pg_class.oid and attname = 'tenant_id')`);
    expect(r.rows.map((x) => x.relname).sort()).toEqual(
      [...TENANT_TABLES].sort(),
    );
    expect(r.rows.filter((x) => !x.on || !x.forced)).toEqual([]);
  });
});

describe.each(TENANT_TABLES)("%s", (table) => {
  it("tenant A sees only its own rows", async () => {
    const r = await asApp<{ own: number; foreign: number }>(
      A,
      `select count(*) filter (where tenant_id = '${A}')::int as own,
              count(*) filter (where tenant_id <> '${A}')::int as foreign
       from ${table}`,
    );
    expect(r.rows[0]?.own).toBeGreaterThan(0);
    expect(r.rows[0]?.foreign).toBe(0);
  });

  it("without tenant context nothing is visible", async () => {
    const r = await asApp<{ n: number }>(
      "",
      `select count(*)::int as n from ${table}`,
    );
    expect(r.rows[0]?.n).toBe(0);
  });

  it("rows of tenant B cannot be written into from tenant A", async () => {
    const message = await failure(
      asApp(
        A,
        `insert into ${table}
         select (jsonb_populate_record(null::${table}, to_jsonb(x) || jsonb_build_object('tenant_id', '${B}'))).*
         from ${table} x limit 1`,
      ),
    );
    expect(message).toMatch(/row-level security/);
  });

  it.skipIf(table === "audit_events")(
    "update and delete of tenant B's rows hit nothing",
    async () => {
      const upd = await asApp(
        A,
        `update ${table} set tenant_id = tenant_id where tenant_id = '${B}'`,
      );
      const del = await asApp(
        A,
        `delete from ${table} where tenant_id = '${B}'`,
      );
      expect(upd.affectedRows).toBe(0);
      expect(del.affectedRows).toBe(0);
      const still = await pg.query<{ n: number }>(
        `select count(*)::int as n from ${table} where tenant_id = '${B}'`,
      );
      expect(still.rows[0]?.n).toBeGreaterThan(0);
    },
  );
});

describe("no references across tenants (AC6)", () => {
  const b = (n: number) => idOf("b", n);
  it.each([
    [
      "employee with B's contract type",
      `insert into employees (id, first_name, last_name, contract_type_id) values ('${idOf("a", 90)}', 'X', 'Y', '${b(6)}')`,
    ],
    [
      "location with B's location kind",
      `insert into locations (id, name, kind_id) values ('${idOf("a", 91)}', 'Z', '${b(4)}')`,
    ],
    [
      "absence for B's employee",
      `insert into absences (id, employee_id, kind, start_date, end_date) values ('${idOf("a", 92)}', '${b(9)}', 'absent', '2026-12-09', '2026-12-09')`,
    ],
    [
      "qualification of B on A's employee",
      `insert into employee_qualifications (employee_id, qualification_id) values ('${idOf("a", 9)}', '${b(7)}')`,
    ],
    [
      "shift at B's location",
      `insert into shift_assignments (id, location_id, employee_id, date, start_time, end_time, shift_start, shift_end)
       values ('${idOf("a", 93)}', '${b(5)}', '${idOf("a", 9)}', '2026-12-03', '08:00', '09:00', '08:00', '09:00')`,
    ],
    [
      "B's role for A's user",
      `insert into user_roles (user_id, role_id) values ('${idOf("a", 1)}', '${b(2)}')`,
    ],
  ])("%s is refused", async (_name, statement) => {
    expect(await failure(asApp(A, statement))).toMatch(/foreign key/);
  });

  it("inserts without tenant context fail instead of landing anywhere", async () => {
    const message = await failure(
      asApp(
        "",
        `insert into location_kinds (id, name) values ('${idOf("a", 94)}', 'ohne Mandant')`,
      ),
    );
    // The policy check fires before NOT NULL — either way it never lands.
    expect(message).toMatch(
      /row-level security|null value in column "tenant_id"/,
    );
  });

  it("inserts inside a tenant are stamped with that tenant", async () => {
    await asApp(
      A,
      `insert into location_kinds (id, name) values ('${idOf("a", 95)}', 'automatisch A')`,
    );
    const r = await pg.query<{ tenant_id: string }>(
      `select tenant_id from location_kinds where id = '${idOf("a", 95)}'`,
    );
    expect(r.rows).toEqual([{ tenant_id: A }]);
  });

  it("names are unique per tenant, not globally (AC4)", async () => {
    await asApp(
      B,
      `insert into location_kinds (id, name) values ('${idOf("b", 96)}', 'Art a')`,
    );
    expect(
      await failure(
        asApp(
          A,
          `insert into location_kinds (id, name) values ('${idOf("a", 96)}', 'Art a')`,
        ),
      ),
    ).toMatch(/duplicate key/);
  });
});

describe("repositories through the app client", () => {
  it("list and get only return the caller's tenant (AC1, AC6)", async () => {
    const locations = new DrizzleLocationRepository(db);
    const inA = await runWithTenant(A, () =>
      locations.list({ includeInactive: true }),
    );
    expect(inA.map((l) => l.id)).toContain(idOf("a", 5));
    expect(inA.map((l) => l.id)).not.toContain(idOf("b", 5));
    expect(
      await runWithTenant(A, () => locations.get(idOf("b", 5))),
    ).toBeNull();
    expect(
      (await runWithTenant(B, () => locations.get(idOf("b", 5))))?.name,
    ).toBe("Standort b");

    const employees = new DrizzleEmployeeRepository(db);
    const staffA = await runWithTenant(A, () => employees.list());
    expect(staffA.map((e) => e.id)).toEqual([idOf("a", 9)]);
  });

  it("the role screen lists only the tenant's users", async () => {
    const roles = new DrizzleRoleRepository(db);
    const { users } = await runWithTenant(B, () => roles.list());
    expect(users.map((u) => u.email)).toEqual(["b@example.org"]);
  });

  it("each tenant reads its own settings (AC5)", async () => {
    const settings = new DrizzleTenantSettingsRepository(db);
    expect(await runWithTenant(B, () => settings.get())).toEqual({
      settings: {},
      version: 1,
    });
    expect(await settings.get()).toBeNull();
  });

  it("without a tenant the app sees nothing", async () => {
    const r = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from employees`,
    );
    expect(r.rows).toEqual([{ n: 0 }]);
  });
});
