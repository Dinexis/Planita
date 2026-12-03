import { beforeEach, describe, expect, it } from "vitest";
import { SEEDED_KIND_IDS } from "#shared/locations.js";
import { makeTestApp } from "../test-support/fakes.js";
import { bearer, client, PLANNER_ID } from "../test-support/http.js";

// story 05fb7b20 — Standort-Arten pflegbar
let ctx: ReturnType<typeof makeTestApp>;
let call: ReturnType<typeof client>;
let manage: Record<string, string>;

beforeEach(async () => {
  ctx = makeTestApp();
  call = client(ctx.app);
  manage = await bearer(PLANNER_ID, ["locations.manage"]);
});

const names = async () =>
  (await call("GET", "/location-kinds", undefined, manage)).body.items.map(
    (k: { name: string }) => k.name,
  );

describe("location kinds", () => {
  it("lists the four seeded kinds, for every signed-in user", async () => {
    expect(await names()).toEqual([
      "Empfang",
      "Kundenbereich",
      "Schulungszentrum",
      "Sonstiges",
    ]);
    const member = await bearer(PLANNER_ID, []);
    expect(
      (await call("GET", "/location-kinds", undefined, member)).status,
    ).toBe(200);
  });

  it("creates, renames, hides and shows a kind, with history", async () => {
    const created = await call(
      "POST",
      "/location-kinds",
      { name: "Lager" },
      manage,
    );
    expect(created.status).toBe(201);
    const id = created.body.id;
    const renamed = await call(
      "PUT",
      `/location-kinds/${id}`,
      { name: "Außenlager", version: 1 },
      manage,
    );
    expect(renamed.body).toMatchObject({ name: "Außenlager", version: 2 });
    const hidden = await call(
      "POST",
      `/location-kinds/${id}/deactivate`,
      { version: 2 },
      manage,
    );
    expect(hidden.body).toMatchObject({ active: false });
    const shown = await call(
      "POST",
      `/location-kinds/${id}/reactivate`,
      { version: 3 },
      manage,
    );
    expect(shown.body).toMatchObject({ active: true });

    const history = await call(
      "GET",
      "/location-kinds/history",
      undefined,
      manage,
    );
    expect(history.status).toBe(200);
    expect(
      history.body.entries.map((e: { action: string }) => e.action),
    ).toEqual(["reactivated", "deactivated", "updated", "created"]);
    expect(history.body.entries[2]).toMatchObject({
      entityId: id,
      changes: { name: { from: "Lager", to: "Außenlager" } },
    });
  });

  it("names are unique ignoring case, hidden ones count", async () => {
    expect(
      (await call("POST", "/location-kinds", { name: "empfang" }, manage)).body,
    ).toMatchObject({ error: "name_taken" });
    await call(
      "POST",
      `/location-kinds/${SEEDED_KIND_IDS.other}/deactivate`,
      { version: 1 },
      manage,
    );
    const dup = await call(
      "POST",
      "/location-kinds",
      { name: "SONSTIGES" },
      manage,
    );
    expect(dup.status).toBe(409);
    expect(dup.body.error).toBe("name_taken");
  });

  it("a stale version gets version_conflict with the current state", async () => {
    await call(
      "PUT",
      `/location-kinds/${SEEDED_KIND_IDS.reception}`,
      { name: "Pforte", version: 1 },
      manage,
    );
    const stale = await call(
      "PUT",
      `/location-kinds/${SEEDED_KIND_IDS.reception}`,
      { name: "Eingang", version: 1 },
      manage,
    );
    expect(stale.status).toBe(409);
    expect(stale.body).toMatchObject({
      error: "version_conflict",
      current: { name: "Pforte", version: 2 },
    });
  });

  it("the last active kind cannot be hidden", async () => {
    for (const id of [
      SEEDED_KIND_IDS.customerArea,
      SEEDED_KIND_IDS.reception,
      SEEDED_KIND_IDS.trainingCenter,
    ])
      expect(
        (
          await call(
            "POST",
            `/location-kinds/${id}/deactivate`,
            { version: 1 },
            manage,
          )
        ).status,
      ).toBe(200);
    const last = await call(
      "POST",
      `/location-kinds/${SEEDED_KIND_IDS.other}/deactivate`,
      { version: 1 },
      manage,
    );
    expect(last.status).toBe(409);
    expect(last.body).toMatchObject({
      error: "last_active_kind",
      current: { active: true },
    });
  });

  it("writes and history need locations.manage", async () => {
    const other = await bearer(PLANNER_ID, [
      "employees.manage",
      "schedule.read",
    ]);
    const id = SEEDED_KIND_IDS.other;
    for (const [method, path, body] of [
      ["POST", "/location-kinds", { name: "X" }],
      ["PUT", `/location-kinds/${id}`, { name: "X", version: 1 }],
      ["POST", `/location-kinds/${id}/deactivate`, { version: 1 }],
      ["POST", `/location-kinds/${id}/reactivate`, { version: 1 }],
      ["GET", "/location-kinds/history", undefined],
    ] as const)
      expect((await call(method, path, body, other)).status).toBe(403);
  });
});
