import type { PGlite } from "@electric-sql/pglite";
import { sql } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { MANDANT_1_ID } from "#shared/tenants.js";
import { DrizzleAuthRepository } from "../auth/repository.js";
import { hashToken } from "../auth/tokens.js";
import { appDb, migratedPglite } from "../test-support/pglite.js";
import type { Db } from "./client.js";
import { runWithTenant } from "./tenant-context.js";

// PGlite runs in-process WebAssembly; give it room on a loaded CI runner.
vi.setConfig({ testTimeout: 20_000 });

// Deploy 1 (migrations 0021 + 0022): structure, role, policies, pre-auth
// functions — exercised through the real tenant-aware client (8fea1e0b).
let pg: PGlite;

/** drizzle wraps driver errors; the Postgres message sits in `cause`. */
async function dbError(p: PromiseLike<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    const err = e as { message: string; cause?: { message: string } };
    return err.cause?.message ?? err.message;
  }
  throw new Error("expected the query to fail");
}
let db: Db;

beforeAll(async () => {
  pg = await migratedPglite();
  db = appDb(pg);
}, 60_000);

describe("tenant wiring (ADR-006)", () => {
  it("existing data belongs to Mandant 1, which has its settings row", async () => {
    const tenants = await pg.query("select id, name, status from tenants");
    expect(tenants.rows).toEqual([
      { id: MANDANT_1_ID, name: "Mandant 1", status: "active" },
    ]);
    const roles = await pg.query<{ tenant_id: string }>(
      "select distinct tenant_id from roles",
    );
    expect(roles.rows).toEqual([{ tenant_id: MANDANT_1_ID }]);
    const settings = await pg.query("select tenant_id from tenant_settings");
    expect(settings.rows).toEqual([{ tenant_id: MANDANT_1_ID }]);
  });

  it("every tenant table has the isolation policy for the app role", async () => {
    const r = await pg.query<{ table: string }>(`
      select c.relname as table from pg_class c
      join pg_attribute a on a.attrelid = c.oid and a.attname = 'tenant_id'
      where c.relkind = 'r' and c.relnamespace = 'public'::regnamespace
        and not exists (select 1 from pg_policy p
          where p.polrelid = c.oid and p.polname = 'tenant_isolation')`);
    expect(r.rows).toEqual([]);
  });

  it("app queries run as schichtplaner_app inside the request's tenant", async () => {
    const r = await runWithTenant(MANDANT_1_ID, () =>
      db.execute<{ who: string; tenant: string }>(
        sql`select current_user as who, current_setting('app.tenant_id') as tenant`,
      ),
    );
    expect(r.rows).toEqual([
      { who: "schichtplaner_app", tenant: MANDANT_1_ID },
    ]);
  });

  it("batches run in the context too", async () => {
    const [, r] = await runWithTenant(MANDANT_1_ID, () =>
      db.batch([
        db.execute(sql`select 1`),
        db.execute<{ who: string }>(sql`select current_user as who`),
      ]),
    );
    expect(r.rows).toEqual([{ who: "schichtplaner_app" }]);
  });

  it("the audit log is append-only for the app (ADR-015)", async () => {
    expect(
      await dbError(
        runWithTenant(MANDANT_1_ID, () =>
          db.execute(sql`update audit_events set action = action`),
        ),
      ),
    ).toMatch(/permission denied/);
    expect(
      await dbError(
        runWithTenant(MANDANT_1_ID, () =>
          db.execute(sql`delete from audit_events`),
        ),
      ),
    ).toMatch(/permission denied/);
  });

  it("tenants and permissions are read-only for the app", async () => {
    expect(
      await dbError(db.execute(sql`update tenants set status = 'suspended'`)),
    ).toMatch(/permission denied/);
    expect(await dbError(db.execute(sql`delete from permissions`))).toMatch(
      /permission denied/,
    );
  });
});

describe("auth across the tenant boundary", () => {
  const repo = () => new DrizzleAuthRepository(db);
  const userId = "01a2414c-b7ca-763e-b610-d59f4be65200";

  it("signup lands in the given tenant with that tenant's default role", async () => {
    await repo().createUserWithVerification({
      tenantId: MANDANT_1_ID,
      userId,
      email: "neu@example.org",
      passwordHash: "hash",
      verification: {
        id: "01a2414c-b7ca-763e-b610-d59f4be65201",
        tokenHash: hashToken("verify-me"),
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    const r = await pg.query<{ tenant_id: string; key: string }>(
      `select u.tenant_id, r.key from users u
       join user_roles ur on ur.user_id = u.id join roles r on r.id = ur.role_id
       where u.id = $1`,
      [userId],
    );
    expect(r.rows).toEqual([{ tenant_id: MANDANT_1_ID, key: "member" }]);
  });

  it("finds users before login without a tenant context (pre-auth functions)", async () => {
    const byEmail = await repo().findUserByEmail("neu@example.org");
    expect(byEmail).toMatchObject({
      id: userId,
      tenantId: MANDANT_1_ID,
      tenantStatus: "active",
      passwordHash: "hash",
      emailVerifiedAt: null,
    });
    const byId = await repo().findUserById(userId);
    expect(byId).toMatchObject({
      email: "neu@example.org",
      tenantId: MANDANT_1_ID,
    });
    expect(await repo().findUserByEmail("niemand@example.org")).toBeNull();
  });

  it("verifies the e-mail inside the user's tenant", async () => {
    expect(
      await repo().consumeVerificationToken(hashToken("verify-me")),
    ).toEqual({ userId });
    const user = await repo().findUserById(userId);
    expect(user?.emailVerifiedAt).toBeInstanceOf(Date);
    expect(
      await repo().consumeVerificationToken(hashToken("verify-me")),
    ).toBeNull();
  });
});
