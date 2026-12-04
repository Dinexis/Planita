import { beforeEach, describe, expect, it } from "vitest";
import { SEEDED_KIND_IDS } from "#shared/locations.js";
import { makeTestApp } from "../test-support/fakes.js";
import { assistantAuth, client, memberAuth } from "../test-support/http.js";

// story 1dbc152e — Aushang drucken
const TODAY = "2026-12-04"; // Friday
const NEXT = "2026-12-07"; // KW 50
const AFTER = "2026-12-14"; // KW 51
const LATER = "2026-12-21"; // KW 52
const THU = "2026-12-10";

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
      name: "Empfang",
      kindId: SEEDED_KIND_IDS.reception,
      openingHours: hours,
    })
  ).body.id;
  await call("PUT", `/locations/${g21}/staffing`, {
    version: 0,
    windows: ["mon", "thu"].map((weekday) => ({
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
      mobile: "0151 23456789",
      contractTypeId: ct,
    })
  ).body.id;
  await call("POST", "/schedule/assignments", {
    locationId: g21,
    employeeId: anna,
    date: NEXT,
    start: "08:00",
    end: "12:00",
    shiftStart: "07:30",
    shiftEnd: "19:00",
  });
  await call("POST", "/schedule/closures", {
    from: THU,
    to: THU,
    locationIds: [g21],
    reason: "Weihnachten",
  });
});

const publish = (...starts: string[]) =>
  call("POST", "/schedule/publications", {
    weeks: starts.map((start) => ({ start, version: null })),
  });
const print = (q: string, as?: Record<string, string>) =>
  call("GET", `/schedule/print?${q}`, undefined, as);

describe("GET /schedule/print", () => {
  it("returns the published weeks per location, unpublished ones flagged", async () => {
    expect((await publish(NEXT, LATER)).status).toBe(201);
    const res = await print(`from=${THU}&weeks=3`); // any day → its Monday
    expect(res.status).toBe(200);
    expect(
      res.body.weeks.map((w: { isoWeek: number; published: boolean }) => [
        w.isoWeek,
        w.published,
      ]),
    ).toEqual([
      [50, true],
      [51, false],
      [52, true],
    ]);
    const [kw50] = res.body.weeks;
    expect(kw50.start).toBe(NEXT);
    expect(kw50.publishedAt).toEqual(expect.any(String));
    expect(kw50.locations.map((l: { name: string }) => l.name)).toEqual([
      "Empfang",
      "Gebäude 21",
    ]);
    expect(kw50.locations[0].days).toEqual([]);
    expect(kw50.locations[1].days).toEqual([
      {
        date: NEXT,
        closed: null,
        shifts: [{ start: "07:30", end: "19:00" }],
        assignments: [{ name: "Müller, Anna", start: "08:00", end: "12:00" }],
      },
      {
        date: THU,
        closed: { reason: "Weihnachten" },
        shifts: [],
        assignments: [],
      },
    ]);
    expect(res.body.weeks[1].locations).toEqual([]);
  });

  it("contains no contact data", async () => {
    await publish(NEXT);
    const res = await print(`from=${NEXT}&weeks=1`);
    const text = JSON.stringify(res.body);
    expect(text).not.toContain("mobile");
    expect(text).not.toContain("0151");
  });

  it("prints the published state even after later changes", async () => {
    await publish(NEXT);
    const before = (await call("GET", `/employees/${anna}`)).body;
    const renamed = await call("PUT", `/employees/${anna}`, {
      ...before,
      lastName: "Schmidt",
    });
    const [a] = [...ctx.schedule.rows.values()];
    const removed = await call(
      "DELETE",
      `/schedule/assignments/${a?.id}?version=${a?.version}`,
    );
    const off = await call("POST", `/locations/${g5}/deactivate`, {
      version: 1,
    });
    expect([renamed.status, removed.status, off.status]).toEqual([
      200, 204, 200,
    ]);
    const kw50 = (await print(`from=${NEXT}&weeks=1`)).body.weeks[0];
    expect(kw50.locations.map((l: { name: string }) => l.name)).toEqual([
      "Empfang",
      "Gebäude 21",
    ]);
    expect(kw50.locations[1].days[0].assignments).toEqual([
      { name: "Müller, Anna", start: "08:00", end: "12:00" },
    ]);
  });

  it("an old snapshot without names falls back to current data", async () => {
    await publish(NEXT);
    const p = ctx.schedule.published.get(NEXT);
    if (!p) throw new Error("not published");
    const { assignments, shifts } = p.snapshot;
    p.snapshot = { assignments, shifts };
    const kw50 = (await print(`from=${NEXT}&weeks=1`)).body.weeks[0];
    // Empfang had no shifts: unknown to a legacy snapshot
    expect(kw50.locations.map((l: { name: string }) => l.name)).toEqual([
      "Gebäude 21",
    ]);
    expect(kw50.locations[0].days[0].assignments[0].name).toBe("Müller, Anna");
    expect(kw50.locations[0].days[1].closed).toEqual({
      reason: "Weihnachten",
    });
  });

  it("nothing published: every week flagged", async () => {
    const res = await print(`from=${AFTER}&weeks=2`);
    expect(res.status).toBe(200);
    expect(
      res.body.weeks.every((w: { published: boolean }) => !w.published),
    ).toBe(true);
  });

  it.each([
    "weeks=1",
    "from=nope&weeks=1",
    `from=${NEXT}&weeks=0`,
    `from=${NEXT}&weeks=13`,
    `from=${NEXT}&weeks=1.5`,
  ])("400 for %s", async (q) => {
    const res = await print(q);
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("validation_failed");
  });

  it("only with schedule.manage", async () => {
    expect((await print(`from=${NEXT}`, await assistantAuth())).status).toBe(
      403,
    );
    expect((await print(`from=${NEXT}`, await memberAuth())).status).toBe(403);
  });
});
