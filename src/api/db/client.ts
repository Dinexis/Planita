import {
  type NeonQueryFunction,
  type NeonQueryPromise,
  neon,
} from "@neondatabase/serverless";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/neon-http";
import { currentTenant } from "./tenant-context.js";

const PING_TIMEOUT_MS = 2000;

export const APP_DB_ROLE = "schichtplaner_app";

/**
 * Runs first in every transaction (ADR-006): drops to the RLS-bound role and
 * sets the tenant, both transaction-local. Without a tenant the setting is ''
 * and every policy matches nothing (fail-closed).
 */
export const CONTEXT_SQL = `select set_config('role', '${APP_DB_ROLE}', true), set_config('app.tenant_id', $1, true)`;

type Neon = NeonQueryFunction<false, false>;
type QueryPromise = NeonQueryPromise<false, false>;
type Deferred = {
  text: string;
  params: unknown[] | undefined;
  opts: Parameters<Neon["query"]>[2];
  tenantId: string;
};

const DEFERRED = Symbol("deferred query");

/**
 * Wraps the Neon HTTP client that drizzle uses (neon-http session: `query` for
 * single statements, `transaction` for db.batch). neon-http holds no session
 * (ADR-004), so the context cannot be set per connection: a single query
 * becomes a two-statement transaction, a batch gets the context prepended.
 * The tenant is captured when the query is built, i.e. in the request's
 * async context.
 */
export function withTenantContext(inner: Neon): Neon {
  const context = (tenantId: string) =>
    inner.query(CONTEXT_SQL, [tenantId]) as QueryPromise;
  // Per-query options (arrayMode, fullResults) still apply inside a transaction.
  const materialise = (q: Deferred) =>
    inner.query(q.text, q.params, q.opts) as QueryPromise;

  const query = (
    text: string,
    params?: unknown[],
    opts?: Parameters<Neon["query"]>[2],
  ) => {
    const deferred: Deferred = {
      text,
      params,
      opts,
      tenantId: currentTenant() ?? "",
    };
    let run: Promise<unknown> | undefined;
    const exec = () => {
      run ??= inner
        .transaction([context(deferred.tenantId), materialise(deferred)])
        .then((results) => results[1]);
      return run;
    };
    return {
      [DEFERRED]: deferred,
      // biome-ignore lint/suspicious/noThenProperty: must be awaitable like the NeonQueryPromise it stands in for
      then: (ok?: (v: unknown) => unknown, err?: (e: unknown) => unknown) =>
        exec().then(ok, err),
      catch: (err?: (e: unknown) => unknown) => exec().catch(err),
      finally: (fn?: () => void) => exec().finally(fn),
    } as unknown as QueryPromise;
  };

  const transaction = async (
    queries: QueryPromise[],
    opts?: Parameters<Neon["transaction"]>[1],
  ) => {
    const deferred = queries.map((q) => {
      const d = (q as unknown as Record<symbol, Deferred | undefined>)[
        DEFERRED
      ];
      if (!d) throw new Error("query was not built by the tenant-aware client");
      return d;
    });
    const tenantId = deferred[0]?.tenantId ?? currentTenant() ?? "";
    if (deferred.some((d) => d.tenantId !== tenantId)) {
      throw new Error("batch mixes queries of different tenants");
    }
    const results = await inner.transaction(
      [context(tenantId), ...deferred.map(materialise)],
      opts,
    );
    return results.slice(1);
  };

  return Object.assign(query, { query, transaction }) as unknown as Neon;
}

function withPing(db: ReturnType<typeof drizzle>) {
  /** Never throws and never logs the URL — false means "not reachable". */
  async function ping(): Promise<boolean> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<false>((resolve) => {
      timer = setTimeout(() => resolve(false), PING_TIMEOUT_MS);
    });
    const query = db
      .execute(sql`select 1`)
      .then(() => true)
      .catch(() => false);
    try {
      return await Promise.race([query, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }
  return ping;
}

/** The app's database: every statement runs as APP_DB_ROLE in the current tenant (ADR-006). */
export function createDb(url: string) {
  const db = drizzle(withTenantContext(neon(url)));
  return { db, ping: withPing(db) };
}

/** Owner connection without tenant context — migrations only (ADR-006). */
export function createOwnerDb(url: string) {
  return drizzle(neon(url));
}

export type Db = ReturnType<typeof createDb>["db"];
