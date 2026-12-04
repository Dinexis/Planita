import { AsyncLocalStorage } from "node:async_hooks";

// The tenant of the current request (ADR-006). Set by requireAuth from the
// verified access token, or explicitly by auth flows and scripts. The DB
// wrapper (client.ts) reads it for every query — no tenant, no rows.
const storage = new AsyncLocalStorage<{ tenantId: string }>();

/**
 * Awaits inside the context on purpose: drizzle queries are lazy and only run
 * when awaited — `runWithTenant(t, () => db.execute(q))` must still run in t.
 */
export function runWithTenant<T>(
  tenantId: string,
  fn: () => T | PromiseLike<T>,
): Promise<T> {
  return storage.run({ tenantId }, async () => await fn());
}

export function currentTenant(): string | undefined {
  return storage.getStore()?.tenantId;
}
