import type { NeonQueryFunction } from "@neondatabase/serverless";
import { describe, expect, it } from "vitest";
import { CONTEXT_SQL, withTenantContext } from "./client.js";
import { runWithTenant } from "./tenant-context.js";

type Built = { text: string; params: unknown[]; opts?: unknown };
const A = "01a2414c-b7ca-763e-b610-d59f4be65120";
const B = "01a2414c-b7ca-763e-b610-d59f4be65121";

/** Stand-in for neon(): records every transaction it is asked to run. */
function fakeNeon() {
  const transactions: Built[][] = [];
  const query = (text: string, params: unknown[] = [], opts?: unknown) =>
    ({ text, params, opts }) as Built;
  const transaction = async (queries: Built[]) => {
    transactions.push(queries);
    return queries.map((q) => ({ echo: q.text }));
  };
  const inner = Object.assign(query, { query, transaction });
  return {
    transactions,
    client: withTenantContext(
      inner as unknown as NeonQueryFunction<false, false>,
    ),
  };
}

describe("tenant-aware Neon client (ADR-006)", () => {
  it("runs a single query as [context, query] and returns the query's result", async () => {
    const { client, transactions } = fakeNeon();
    const result = await runWithTenant(A, () =>
      client.query("select 1", [], { fullResults: true }),
    );
    expect(result).toEqual({ echo: "select 1" });
    expect(transactions).toEqual([
      [
        { text: CONTEXT_SQL, params: [A], opts: undefined },
        { text: "select 1", params: [], opts: { fullResults: true } },
      ],
    ]);
  });

  it("prepends the context to a batch and strips its result", async () => {
    const { client, transactions } = fakeNeon();
    const results = await runWithTenant(A, () =>
      client.transaction([client.query("q1", [1]), client.query("q2", [2])]),
    );
    expect(results).toEqual([{ echo: "q1" }, { echo: "q2" }]);
    expect(transactions[0]?.map((q) => q.text)).toEqual([
      CONTEXT_SQL,
      "q1",
      "q2",
    ]);
    expect(transactions[0]?.[0]?.params).toEqual([A]);
  });

  it("passes an empty tenant without context — policies then match nothing", async () => {
    const { client, transactions } = fakeNeon();
    await client.query("select 1");
    expect(transactions[0]?.[0]).toMatchObject({
      text: CONTEXT_SQL,
      params: [""],
    });
  });

  it("drops to the app role in the context statement", () => {
    expect(CONTEXT_SQL).toContain(
      "set_config('role', 'schichtplaner_app', true)",
    );
    expect(CONTEXT_SQL).toContain("set_config('app.tenant_id', $1, true)");
  });

  it("keeps concurrent requests of different tenants apart", async () => {
    const { client, transactions } = fakeNeon();
    const tick = () => new Promise((r) => setTimeout(r, 1));
    await Promise.all([
      runWithTenant(A, async () => {
        await tick();
        await client.query("a");
      }),
      runWithTenant(B, async () => {
        await client.query("b");
        await tick();
        await client.query("b2");
      }),
    ]);
    const byQuery = Object.fromEntries(
      transactions.map((t) => [t[1]?.text, t[0]?.params[0]]),
    );
    expect(byQuery).toEqual({ a: A, b: B, b2: B });
  });

  it("refuses a batch that mixes tenants", async () => {
    const { client } = fakeNeon();
    // Wrapped in an object: runWithTenant would otherwise await (= run) them.
    const { q: qa } = await runWithTenant(A, () => ({ q: client.query("a") }));
    const { q: qb } = await runWithTenant(B, () => ({ q: client.query("b") }));
    await expect(client.transaction([qa, qb])).rejects.toThrow(
      /different tenants/,
    );
  });

  it("executes a query only once, however often it is awaited", async () => {
    const { client, transactions } = fakeNeon();
    const q = client.query("once");
    await q;
    await q;
    expect(transactions).toHaveLength(1);
  });
});
