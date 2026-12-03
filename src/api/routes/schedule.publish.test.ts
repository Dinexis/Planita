import { beforeEach, describe, expect, it } from "vitest";
import { SEEDED_KIND_IDS } from "#shared/locations.js";
import { makeTestApp } from "../test-support/fakes.js";
import { bearer, client, PLANNER_ID } from "../test-support/http.js";

// story f06c5243 — publish weeks
const TODAY = "2026-11-17"; // Tuesday
const THIS = "2026-11-16";
const NEXT = "2026-11-23";

let ctx: ReturnType<typeof makeTestApp>;
let call: ReturnType<typeof client>;
let g21: string;
let g5: string;
let anna: string;

beforeEach(async () => {
  ctx = makeTestApp({ today: () => TODAY });
  call = client(ctx.app);
  const hours = ["mon", "tue", "wed", "thu", "fri"].map((weekday) => ({
    weekday,
    start: "07:30",
    end: "19:00",
  }));
  g21 = (
    await call("POST", "/locations", {
      name: "Gebäude 21",
      kindId: SEEDED_KIND_IDS.customerArea,
      openingHours: hours,
    })
  ).body.id;
  g5 = (
    await call("POST", "/locations", {
      name: "Gebäude 5",
      kindId: SEEDED_KIND_IDS.reception,
      openingHours: hours,
    })
  ).body.id;
  await call("PUT", `/locations/${g21}/staffing`, {
    version: 0,
    windows: [{ weekday: "mon", start: "07:30", end: "19:00", people: 2 }],
  });
  const ct = (
    await call("POST", "/contract-types", { name: "30", weeklyMinutes: 1800 })
  ).body.id;
  anna = (
    await call("POST", "/employees", {
      firstName: "Anna",
      lastName: "Müller",
      contractTypeId: ct,
    })
  ).body.id;
});

const assign = (o: object = {}) =>
  call("POST", "/schedule/assignments", {
    locationId: g21,
    employeeId: anna,
    date: NEXT,
    start: "08:00",
    end: "12:00",
    shiftStart: "07:30",
    shiftEnd: "19:00",
    ...o,
  });
const publish = (weeks: object[]) =>
  call("POST", "/schedule/publications", { weeks });

describe("publishing", () => {
  it("publishes several weeks, sets the week's publication and audits every location", async () => {
    await assign();
    const r = await publish([
      { start: THIS, version: null },
      { start: NEXT, version: null },
    ]);
    expect(r.status).toBe(201);
    expect(
      r.body.weeks.map(
        (w: { publication: { version: number } }) => w.publication.version,
      ),
    ).toEqual([1, 1]);
    const w = await call("GET", `/schedule/week?start=${NEXT}`);
    expect(w.body.publication).toMatchObject({
      weekStart: NEXT,
      version: 1,
      snapshot: {
        assignments: [
          {
            employeeId: anna,
            locationId: g21,
            date: NEXT,
            start: "08:00",
            end: "12:00",
          },
        ],
      },
    });
    for (const loc of [g21, g5]) {
      const h = await call(
        "GET",
        `/schedule/history?locationId=${loc}&start=${NEXT}`,
      );
      expect(h.body.entries[0]).toMatchObject({ action: "published" });
    }
  });

  it("refuses past and non-Monday weeks", async () => {
    expect(
      (await publish([{ start: "2026-11-09", version: null }])).status,
    ).toBe(400);
    expect(
      (await publish([{ start: "2026-11-24", version: null }])).status,
    ).toBe(400);
  });

  it("re-publishing needs the current version; a conflict writes nothing", async () => {
    await publish([{ start: NEXT, version: null }]);
    // someone else publishes this week meanwhile → stale null for NEXT
    const both = await publish([
      { start: THIS, version: null },
      { start: NEXT, version: null },
    ]);
    expect(both.status).toBe(409);
    expect(both.body).toMatchObject({
      error: "version_conflict",
      weeks: [NEXT],
    });
    expect(ctx.schedule.published.has(THIS)).toBe(false);
    expect((await publish([{ start: NEXT, version: 2 }])).status).toBe(409);
    const ok = await publish([{ start: NEXT, version: 1 }]);
    expect(ok.status).toBe(201);
    expect(ok.body.weeks[0].publication.version).toBe(2);
  });

  it("lists weeks with change lines since publication", async () => {
    await assign();
    await publish([{ start: NEXT, version: null }]);
    const a = ctx.schedule.rows.values().next().value as { id: string };
    await call("DELETE", `/schedule/assignments/${a.id}?version=1`);
    await assign({ start: "09:00", end: "13:00" });
    await assign({ date: "2026-11-30" });
    const r = await call("GET", `/schedule/publications?from=${TODAY}&weeks=3`);
    expect(r.status).toBe(200);
    expect(r.body.weeks.map((w: { start: string }) => w.start)).toEqual([
      THIS,
      NEXT,
      "2026-11-30",
    ]);
    expect(r.body.weeks[0]).toEqual({
      start: THIS,
      publication: null,
      changes: [],
    });
    expect(r.body.weeks[1].changes).toEqual([
      "Zeit geändert: Müller, Anna · Gebäude 21 · Mo 23.11. 09:00–13:00 (vorher 08:00–12:00)",
    ]);
    expect(r.body.weeks[2].publication).toBeNull();
    expect((await call("GET", "/schedule/publications?weeks=13")).status).toBe(
      400,
    );
  });
});

describe("withdrawing", () => {
  it("version-checked; 404 when not published; audited", async () => {
    await publish([{ start: NEXT, version: null }]);
    expect(
      (await call("DELETE", `/schedule/publications/${NEXT}?version=2`)).status,
    ).toBe(409);
    expect(
      (await call("DELETE", `/schedule/publications/${NEXT}?version=1`)).status,
    ).toBe(204);
    expect(
      (await call("DELETE", `/schedule/publications/${NEXT}?version=1`)).status,
    ).toBe(404);
    expect(
      (await call("DELETE", "/schedule/publications/2026-11-09?version=1"))
        .status,
    ).toBe(400);
    const w = await call("GET", `/schedule/week?start=${NEXT}`);
    expect(w.body.publication).toBeNull();
    const h = await call(
      "GET",
      `/schedule/history?locationId=${g21}&start=${NEXT}`,
    );
    expect(h.body.entries.map((e: { action: string }) => e.action)).toEqual([
      "unpublished",
      "published",
    ]);
  });

  it("needs schedule.manage", async () => {
    const other = await bearer(PLANNER_ID, ["locations.manage"]);
    expect(
      (await call("POST", "/schedule/publications", { weeks: [] }, other))
        .status,
    ).toBe(403);
    expect(
      (await call("GET", "/schedule/publications", undefined, other)).status,
    ).toBe(403);
  });
});
