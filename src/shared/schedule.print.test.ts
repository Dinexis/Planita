import { describe, expect, it } from "vitest";
import {
  type Assignment,
  buildSnapshot,
  type PrintFallback,
  printPlan,
  type ScheduleEmployee,
  type ScheduleWeek,
  type ShiftOverride,
} from "./schedule.js";

// story 1dbc152e — Aushang drucken
const T = "2026-12-03T09:12:00.000Z";
const L1 = "01a1bb3f-0000-7000-8000-000000000031";
const L2 = "01a1bb3f-0000-7000-8000-000000000032";
const A = "01a1bb3f-0000-7000-8000-000000000041";
const B = "01a1bb3f-0000-7000-8000-000000000042";
const MON = "2026-12-07";
const TUE = "2026-12-08";
const THU = "2026-12-10";
const NEXT = "2026-12-14";

const windows = ["mon", "tue", "wed", "thu", "fri"].map((weekday) => ({
  weekday,
  start: "07:30",
  end: "19:00",
  people: 2,
}));
const loc = (id: string, name: string) => ({
  id,
  name,
  openingHours: [],
  staffingWindows: windows,
});
const emp = (id: string, firstName: string, lastName: string) =>
  ({
    id,
    firstName,
    lastName,
    active: true,
    isFloater: false,
    weeklyTarget: 1800,
    allowedShiftMinutes: [],
    maxDailyMinutes: null,
    locations: [],
    // contact data the snapshot must never pick up
    mobile: "0151 23456789",
  }) as ScheduleEmployee;
let n = 0;
const asg = (o: Partial<Assignment>): Assignment => ({
  id: `01a1bb3f-0000-7000-8000-0000000009${String(++n).padStart(2, "0")}`,
  locationId: L1,
  employeeId: A,
  date: MON,
  start: "08:00",
  end: "12:00",
  shiftStart: "07:30",
  shiftEnd: "19:00",
  version: 1,
  updatedAt: T,
  ...o,
});
const override = (o: Partial<ShiftOverride>): ShiftOverride => ({
  id: "01a1bb3f-0000-7000-8000-000000000081",
  locationId: L1,
  date: THU,
  kind: "closed",
  baseStart: null,
  baseEnd: null,
  start: null,
  end: null,
  people: null,
  reason: "Weihnachten",
  version: 1,
  updatedAt: T,
  ...o,
});
const week = (o: Partial<ScheduleWeek> = {}): ScheduleWeek => ({
  start: MON,
  today: "2026-12-04",
  locations: [loc(L1, "Gebäude 21"), loc(L2, "Empfang")],
  employees: [emp(A, "Anna", "Müller"), emp(B, "Ben", "Brandt")],
  assignments: [],
  absences: [],
  rules: [],
  overrides: [],
  ...o,
});
const NO_FALLBACK: PrintFallback = {
  locationNames: {},
  employeeNames: {},
  overrides: [],
};
const pub = (snapshot: ReturnType<typeof buildSnapshot>, weekStart = MON) => ({
  weekStart,
  publishedAt: T,
  snapshot,
});

describe("buildSnapshot (print fields)", () => {
  it("adds locations, assigned employees (names only) and closures", () => {
    const snap = buildSnapshot(
      week({
        assignments: [asg({})],
        overrides: [override({}), override({ date: NEXT })],
      }),
      MON,
    );
    expect(snap.locations).toEqual([
      { id: L1, name: "Gebäude 21" },
      { id: L2, name: "Empfang" },
    ]);
    expect(snap.employees).toEqual([
      { id: A, firstName: "Anna", lastName: "Müller" },
    ]);
    expect(snap.closures).toEqual([
      { locationId: L1, date: THU, reason: "Weihnachten" },
    ]);
    expect(JSON.stringify(snap)).not.toContain("0151");
  });
});

describe("printPlan", () => {
  it("one entry per location, sorted by name; empty days left out", () => {
    const w = week({
      assignments: [
        asg({ employeeId: B, start: "13:00", end: "17:00" }),
        asg({ start: "13:00", end: "17:00" }),
        asg({}),
      ],
    });
    const plan = printPlan([pub(buildSnapshot(w, MON))], MON, 1, NO_FALLBACK);
    const [wk] = plan.weeks;
    expect(wk).toMatchObject({
      start: MON,
      isoWeek: 50,
      published: true,
      publishedAt: T,
    });
    expect(wk?.locations.map((l) => l.name)).toEqual(["Empfang", "Gebäude 21"]);
    const g21 = wk?.locations[1];
    // Mon–Fri have shifts, the weekend has nothing
    expect(g21?.days.map((d) => d.date)).toEqual([
      MON,
      TUE,
      "2026-12-09",
      THU,
      "2026-12-11",
    ]);
    expect(g21?.days[0]).toEqual({
      date: MON,
      closed: null,
      shifts: [{ start: "07:30", end: "19:00" }],
      assignments: [
        { name: "Müller, Anna", start: "08:00", end: "12:00" },
        { name: "Brandt, Ben", start: "13:00", end: "17:00" },
        { name: "Müller, Anna", start: "13:00", end: "17:00" },
      ],
    });
  });

  it("a closed day shows only the result, with and without a reason", () => {
    const w = week({
      overrides: [
        override({}),
        override({
          id: "01a1bb3f-0000-7000-8000-000000000082",
          date: TUE,
          reason: null,
        }),
      ],
    });
    const plan = printPlan([pub(buildSnapshot(w, MON))], MON, 1, NO_FALLBACK);
    const days = plan.weeks[0]?.locations[1]?.days ?? [];
    expect(days.find((d) => d.date === THU)).toEqual({
      date: THU,
      closed: { reason: "Weihnachten" },
      shifts: [],
      assignments: [],
    });
    expect(days.find((d) => d.date === TUE)?.closed).toEqual({ reason: null });
  });

  it("a changed or added shift shows only the effective time", () => {
    const w = week({
      overrides: [
        override({
          kind: "changed",
          date: MON,
          baseStart: "07:30",
          baseEnd: "19:00",
          start: "07:30",
          end: "15:00",
          people: 2,
          reason: null,
        }),
        override({
          id: "01a1bb3f-0000-7000-8000-000000000083",
          kind: "added",
          date: "2026-12-12",
          start: "10:00",
          end: "14:00",
          people: 1,
          reason: null,
        }),
      ],
    });
    const days =
      printPlan([pub(buildSnapshot(w, MON))], MON, 1, NO_FALLBACK).weeks[0]
        ?.locations[1]?.days ?? [];
    expect(days[0]?.shifts).toEqual([{ start: "07:30", end: "15:00" }]);
    expect(days.find((d) => d.date === "2026-12-12")?.shifts).toEqual([
      { start: "10:00", end: "14:00" },
    ]);
  });

  it("flags unpublished weeks and keeps the order", () => {
    const plan = printPlan(
      [
        pub(buildSnapshot(week(), MON)),
        pub(buildSnapshot(week(), "2026-12-21"), "2026-12-21"),
      ],
      MON,
      3,
      NO_FALLBACK,
    );
    expect(
      plan.weeks.map((w) => [w.isoWeek, w.published, w.locations.length]),
    ).toEqual([
      [50, true, 2],
      [51, false, 0],
      [52, true, 2],
    ]);
  });

  it("prints the published state, not later changes", () => {
    const snap = buildSnapshot(week({ assignments: [asg({})] }), MON);
    // later: Anna renamed, location renamed — the print keeps the snapshot
    const plan = printPlan([pub(snap)], MON, 1, {
      locationNames: { [L1]: "Neu" },
      employeeNames: { [A]: { firstName: "Anna", lastName: "Neu" } },
      overrides: [override({ date: MON })],
    });
    const g21 = plan.weeks[0]?.locations.find((l) => l.id === L1);
    expect(g21?.name).toBe("Gebäude 21");
    expect(g21?.days[0]?.closed).toBeNull();
    expect(g21?.days[0]?.assignments[0]?.name).toBe("Müller, Anna");
  });

  it("a location deactivated later is still printed (it is in the snapshot)", () => {
    const snap = buildSnapshot(week(), MON);
    const plan = printPlan([pub(snap)], MON, 1, NO_FALLBACK);
    expect(plan.weeks[0]?.locations.map((l) => l.id)).toContain(L2);
  });

  it("legacy snapshot: falls back to current names and closures", () => {
    const full = buildSnapshot(week({ assignments: [asg({})] }), MON);
    const legacy = { assignments: full.assignments, shifts: full.shifts };
    const plan = printPlan([pub(legacy)], MON, 1, {
      locationNames: { [L1]: "Gebäude 21 (inaktiv)", [L2]: "Empfang" },
      employeeNames: { [A]: { firstName: "Anna", lastName: "Müller" } },
      overrides: [override({ locationId: L2, reason: "Inventur" })],
    });
    const [empfang, g21] = plan.weeks[0]?.locations ?? [];
    expect(g21?.name).toBe("Gebäude 21 (inaktiv)");
    expect(g21?.days[0]?.assignments[0]?.name).toBe("Müller, Anna");
    expect(empfang?.days.find((d) => d.date === THU)?.closed).toEqual({
      reason: "Inventur",
    });
  });
});
