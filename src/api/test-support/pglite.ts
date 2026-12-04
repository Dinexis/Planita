// Embedded Postgres for isolation tests (ADR-006): all migrations, real RLS,
// the real tenant-aware client — only the transport differs from Neon.
import { fileURLToPath } from "node:url";
import { PGlite, type Transaction } from "@electric-sql/pglite";
import { btree_gist } from "@electric-sql/pglite/contrib/btree_gist";
import type { NeonQueryFunction } from "@neondatabase/serverless";
import { drizzle as drizzleNeon } from "drizzle-orm/neon-http";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { type Db, withTenantContext } from "../db/client.js";

const MIGRATIONS = fileURLToPath(new URL("../../../drizzle", import.meta.url));

// Neon hands dates and timestamps over as text; keep PGlite the same.
const raw = (v: string) => v;
const PARSERS = { 1082: raw, 1114: raw, 1184: raw };

/** A fresh database with every migration applied, as the migration owner. */
export async function migratedPglite(): Promise<PGlite> {
  const pg = new PGlite({ extensions: { btree_gist } });
  await migrate(drizzlePglite(pg), { migrationsFolder: MIGRATIONS });
  return pg;
}

type Built = {
  text: string;
  params: unknown[];
  opts?: { arrayMode?: boolean; fullResults?: boolean };
};

async function run(tx: Transaction, q: Built) {
  const r = await tx.query(q.text, q.params, {
    rowMode: q.opts?.arrayMode ? "array" : "object",
    parsers: PARSERS,
  });
  if (!q.opts?.fullResults) return r.rows;
  return {
    rows: r.rows,
    fields: r.fields,
    rowCount: r.affectedRows ?? r.rows.length,
    rowAsArray: q.opts.arrayMode === true,
    command: "",
  };
}

/** Speaks the slice of the neon() API that the tenant wrapper uses. */
function neonOverPglite(pg: PGlite): NeonQueryFunction<false, false> {
  const query = (text: string, params: unknown[] = [], opts?: Built["opts"]) =>
    ({ text, params, opts }) as Built;
  const transaction = (queries: Built[]) =>
    pg.transaction(async (tx) => {
      const out: unknown[] = [];
      for (const q of queries) out.push(await run(tx, q));
      return out;
    });
  return Object.assign(query, {
    query,
    transaction,
  }) as unknown as NeonQueryFunction<false, false>;
}

/** The app's Db (drizzle neon-http + tenant wrapper) on top of PGlite. */
export function appDb(pg: PGlite): Db {
  return drizzleNeon(withTenantContext(neonOverPglite(pg)));
}
