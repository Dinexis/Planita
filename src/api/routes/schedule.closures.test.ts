import { beforeEach, describe, expect, it } from "vitest";
import { SEEDED_KIND_IDS } from "#shared/locations.js";
import { makeTestApp } from "../test-support/fakes.js";
import { bearer, client, PLANNER_ID } from "../test-support/http.js";

// story 9ebfc3d5 — close days for several locations
const TODAY = "2026-12-01";
const XMAS = "2026-12-24"; // Thursday
const MON = "2026-12-21";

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
  const mk = async (name: string) =>
    (
      await call("POST", "/locations", {
        name,
        kindId: SEEDED_KIND_IDS.customerArea,
        openingHours: hours,
      })
    ).body.id;
  g21 = await mk("Gebäude 21");
  g5 = await mk("Gebäude 5");
  for (const id of [g21, g5])
    await call("PUT", `/locations/${id}/staffing`, {
      version: 0,
      windows: ["mon", "tue", "wed", "thu", "fri"].map((weekday) => ({
        weekday,
        start: "07:30",
        end: "19:00",
        people: 2,
      })),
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
    date: XMAS,
    start: "08:00",
    end: "12:00",
    shiftStart: "07:30",
    shiftEnd: "19:00",
    ...o,
  });
const close = (o: object = {}) =>
  call("POST", "/schedule/closures", {
    from: XMAS,
    to: "2026-12-26",
    locationIds: [g21, g5],
    reason: "Weihnachten",
    ...o,
  });
const shiftsOn = async (loc: string, date: string) => {
  const w = await call("GET", `/schedule/week?start=${MON}`);
  return w.body.overrides.filter(
    (o: { locationId: string; date: string }) =>
      o.locationId === loc && o.date === date,
  );
};

describe("closing days", () => {
  it("closes several locations and days, replacing the day's exceptions", async () => {
    await call("POST", "/schedule/overrides", {
      kind: "added",
      locationId: g21,
      date: XMAS,
      start: "19:00",
      end: "21:00",
      people: 1,
    });
    const r = await close();
    expect(r.status).toBe(201);
    expect(r.body).toEqual({ closed: 6, removed: 0 });
    expect(await shiftsOn(g21, XMAS)).toEqual([
      expect.objectContaining({ kind: "closed", reason: "Weihnachten" }),
    ]);
    const h = await call(
      "GET",
      `/schedule/history?locationId=${g5}&start=${MON}`,
    );
    expect(h.body.entries.map((e: { action: string }) => e.action)).toEqual([
      "day_closed",
      "day_closed",
      "day_closed",
    ]);
    // closing again only updates the reason, no duplicates
    expect((await close({ reason: "Feiertag" })).status).toBe(201);
    expect(await shiftsOn(g21, XMAS)).toEqual([
      expect.objectContaining({ kind: "closed", reason: "Feiertag" }),
    ]);
  });

  it("asks before removing assignments, then removes them", async () => {
    await assign();
    const ask = await close();
    expect(ask.status).toBe(409);
    expect(ask.body).toMatchObject({
      error: "has_assignments",
      count: 1,
      names: ["Anna Müller"],
    });
    expect(ctx.schedule.rows.size).toBe(1);
    const ok = await close({ removeAssignments: true });
    expect(ok.body).toEqual({ closed: 6, removed: 1 });
    expect(ctx.schedule.rows.size).toBe(0);
  });

  it("refuses past days, more than 31 days and unknown locations", async () => {
    expect((await close({ from: "2026-11-30" })).status).toBe(400);
    expect((await close({ to: "2027-01-25" })).status).toBe(400);
    expect(
      (await close({ locationIds: ["01a1bb3f-0000-7000-8000-000000000099"] }))
        .status,
    ).toBe(404);
  });

  it("blocks assigning and single exceptions on a closed day", async () => {
    await close();
    expect((await assign()).body.error).toBe("unknown_shift");
    const ov = await call("POST", "/schedule/overrides", {
      kind: "added",
      locationId: g21,
      date: XMAS,
      start: "19:00",
      end: "21:00",
      people: 1,
    });
    expect(ov.status).toBe(409);
    expect(ov.body.error).toBe("day_closed");
    const [closed] = await shiftsOn(g21, XMAS);
    expect(
      (await call("DELETE", `/schedule/overrides/${closed.id}?version=1`))
        .status,
    ).toBe(400);
  });

  it("reopens for one location; normal shifts are back, idempotent, audited", async () => {
    await close();
    const r = await call("POST", "/schedule/closures/reopen", {
      from: XMAS,
      to: XMAS,
      locationIds: [g21],
    });
    expect(r.body).toEqual({ reopened: 1 });
    expect(await shiftsOn(g21, XMAS)).toEqual([]);
    expect(await shiftsOn(g5, XMAS)).toHaveLength(1);
    expect((await assign()).status).toBe(201);
    const again = await call("POST", "/schedule/closures/reopen", {
      from: XMAS,
      to: XMAS,
      locationIds: [g21],
    });
    expect(again.body).toEqual({ reopened: 0 });
    const h = await call(
      "GET",
      `/schedule/history?locationId=${g21}&start=${MON}`,
    );
    expect(h.body.entries.map((e: { action: string }) => e.action)).toContain(
      "day_reopened",
    );
  });

  it("needs schedule.manage", async () => {
    const other = await bearer(PLANNER_ID, ["locations.manage"]);
    expect((await call("POST", "/schedule/closures", {}, other)).status).toBe(
      403,
    );
  });
});
