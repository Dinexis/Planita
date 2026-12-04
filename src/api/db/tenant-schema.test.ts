import { is } from "drizzle-orm";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import * as schema from "#shared/db/schema.js";

// ADR-006: every table carries tenant_id unless it is listed here on purpose.
// A new table without tenant_id fails CI instead of leaking across tenants.
const WITHOUT_TENANT = new Set([
  "tenants", // operator data
  "permissions", // permission catalog of the code
  "rate_limits", // keyed by IP / e-mail, before any login
  "refresh_tokens", // hashes + user_id, read only by the auth repository
  "email_verification_tokens",
]);

const tables = (Object.values(schema) as unknown[])
  .filter((v): v is PgTable => is(v, PgTable))
  .map((t) => getTableConfig(t));

describe("tenant schema guard (8fea1e0b)", () => {
  it.each(
    tables.filter((t) => !WITHOUT_TENANT.has(t.name)).map((t) => [t.name, t]),
  )("%s has a non-null tenant_id", (_name, table) => {
    const column = table.columns.find((c) => c.name === "tenant_id");
    expect(column?.notNull).toBe(true);
  });

  it("the allowlist only names existing tables", () => {
    const names = new Set(tables.map((t) => t.name));
    for (const name of WITHOUT_TENANT) expect(names).toContain(name);
  });

  it("foreign keys between tenant tables include tenant_id", () => {
    // Actor columns (created_by, …) point at users by id only: their values
    // come from the verified token, never from request input.
    const actorColumns = new Set([
      "actor_user_id",
      "created_by",
      "undone_by",
      "published_by",
    ]);
    const offenders = tables.flatMap((t) =>
      t.foreignKeys
        .map((fk) => fk.reference())
        .filter((ref) => {
          const target = getTableConfig(ref.foreignTable).name;
          if (target === "tenants" || WITHOUT_TENANT.has(target)) return false;
          if (WITHOUT_TENANT.has(t.name)) return false;
          const cols = ref.columns.map((c) => c.name);
          if (cols.length === 1 && actorColumns.has(cols[0] ?? ""))
            return false;
          return !cols.includes("tenant_id");
        })
        .map(
          (ref) =>
            `${t.name}(${ref.columns.map((c) => c.name).join(", ")}) → ${getTableConfig(ref.foreignTable).name}`,
        ),
    );
    expect(offenders).toEqual([]);
  });
});
