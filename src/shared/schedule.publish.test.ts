import { describe, expect, it } from "vitest";
import {
  type Assignment,
  buildSnapshot,
  changeLines,
  publicationDiff,
  type ScheduleWeek,
  type ShiftOverride,
} from "./schedule.js";

// story f06c5243 — "seit Veröffentlichung geändert"
const T = "2026-11-08T08:00:00.000Z";
const L1 = "01a1bb3f-0000-7000-8000-000000000031";
const A = "01a1bb3f-0000-7000-8000-000000000041";
const B = "01a1bb3f-0000-7000-8000-000000000042";
const MON = "2026-11-23";
const TUE = "2026-11-24";

const hours = ["mon", "tue", "wed", "thu", "fri"].map((weekday) => ({
  weekday: weekday as "mon",
  start: "07:30",
  end: "19:00",
}));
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
  date: MON,
  kind: "changed",
  baseStart: "07:30",
  baseEnd: "19:00",
  start: "07:30",
  end: "15:00",
  people: 2,
  version: 1,
  updatedAt: T,
  ...o,
});
const week = (o: Partial<ScheduleWeek> = {}): ScheduleWeek => ({
  start: MON,
  today: "2026-11-17",
  locations: [
    {
      id: L1,
      name: "Gebäude 21",
      openingHours: hours,
      staffingWindows: ["mon", "tue"].map((weekday) => ({
        weekday,
        start: "07:30",
        end: "19:00",
        people: 2,
      })),
    },
  ],
  employees: [],
  assignments: [],
  absences: [],
  rules: [],
  overrides: [],
  ...o,
});
const names = {
  employee: (id: string) => (id === A ? "Müller, Anna" : "Brandt, Ben"),
  location: () => "Gebäude 21",
};

describe("publicationDiff", () => {
  it("empty week vs. empty snapshot: nothing", () => {
    const w = week();
    expect(publicationDiff(w, buildSnapshot(w, MON)).count).toBe(0);
  });

  it("snapshot holds the week's assignments and effective shifts", () => {
    const w = week({ assignments: [asg({}), asg({ date: "2026-12-01" })] });
    const snap = buildSnapshot(w, MON);
    expect(snap.assignments).toHaveLength(1);
    expect(snap.shifts).toEqual([
      { locationId: L1, date: MON, start: "07:30", end: "19:00", people: 2 },
      { locationId: L1, date: TUE, start: "07:30", end: "19:00", people: 2 },
    ]);
  });

  it("added and removed assignments", () => {
    const anna = asg({});
    const snap = buildSnapshot(week({ assignments: [anna] }), MON);
    const ben = asg({ employeeId: B });
    const d = publicationDiff(week({ assignments: [ben] }), snap);
    expect(d.added).toEqual([ben]);
    expect(d.removed).toEqual([
      {
        employeeId: A,
        locationId: L1,
        date: MON,
        start: "08:00",
        end: "12:00",
      },
    ]);
    expect(d.count).toBe(2);
  });

  it("out and in again identically is no change", () => {
    const snap = buildSnapshot(week({ assignments: [asg({})] }), MON);
    // a new row (new id) with the same data
    const d = publicationDiff(week({ assignments: [asg({})] }), snap);
    expect(d.count).toBe(0);
  });

  it("a changed time (e.g. re-anchored by a shift change) is timeChanged", () => {
    const snap = buildSnapshot(week({ assignments: [asg({})] }), MON);
    const moved = asg({ start: "09:00", shiftEnd: "15:00" });
    const d = publicationDiff(week({ assignments: [moved] }), snap);
    expect(d.timeChanged).toEqual([
      { assignment: moved, before: { start: "08:00", end: "12:00" } },
    ]);
    expect(d.added).toEqual([]);
    expect(d.removed).toEqual([]);
  });

  it("two assignments of one person and day are matched by time", () => {
    const early = asg({});
    const late = asg({ start: "14:00", end: "18:00" });
    const snap = buildSnapshot(week({ assignments: [early, late] }), MON);
    const d = publicationDiff(
      week({ assignments: [early, asg({ start: "15:00", end: "18:00" })] }),
      snap,
    );
    expect(d.timeChanged).toHaveLength(1);
    expect(d.timeChanged[0]?.before).toEqual({ start: "14:00", end: "18:00" });
    expect(d.count).toBe(1);
  });

  it("shift changed, added and cancelled", () => {
    const snap = buildSnapshot(week(), MON);
    const changed = publicationDiff(
      week({ overrides: [override({})] }),
      snap,
    ).shifts;
    expect(changed).toEqual([
      {
        locationId: L1,
        date: MON,
        kind: "changed",
        before: { start: "07:30", end: "19:00", people: 2 },
        after: { start: "07:30", end: "15:00", people: 2 },
      },
    ]);
    const people = publicationDiff(
      week({ overrides: [override({ end: "19:00", people: 3 })] }),
      snap,
    ).shifts;
    expect(people[0]?.kind).toBe("changed");
    const added = publicationDiff(
      week({
        overrides: [
          override({
            kind: "added",
            date: "2026-11-25",
            baseStart: null,
            baseEnd: null,
            start: "17:00",
            end: "21:00",
            people: 1,
          }),
        ],
      }),
      snap,
    ).shifts;
    expect(added).toEqual([
      {
        locationId: L1,
        date: "2026-11-25",
        kind: "added",
        after: { start: "17:00", end: "21:00", people: 1 },
      },
    ]);
    const cancelled = publicationDiff(
      week({
        overrides: [override({ kind: "cancelled", start: null, end: null })],
      }),
      snap,
    ).shifts;
    expect(cancelled).toEqual([
      {
        locationId: L1,
        date: MON,
        kind: "cancelled",
        before: { start: "07:30", end: "19:00", people: 2 },
      },
    ]);
  });
});

describe("changeLines", () => {
  it("German lines, ordered by day and time", () => {
    const snap = buildSnapshot(
      week({ assignments: [asg({}), asg({ employeeId: B, date: TUE })] }),
      MON,
    );
    const d = publicationDiff(
      week({
        assignments: [
          asg({ start: "09:00" }),
          asg({ date: TUE, start: "13:00", end: "17:00" }),
        ],
        overrides: [override({ date: TUE })],
      }),
      snap,
    );
    expect(changeLines(d, names)).toEqual([
      "Zeit geändert: Müller, Anna · Gebäude 21 · Mo 23.11. 09:00–12:00 (vorher 08:00–12:00)",
      "Schicht geändert: Gebäude 21 · Di 24.11. 07:30–15:00 (Soll 2) (vorher 07:30–19:00 (Soll 2))",
      "ausgeteilt: Brandt, Ben · Gebäude 21 · Di 24.11. 08:00–12:00",
      "neu: Müller, Anna · Gebäude 21 · Di 24.11. 13:00–17:00",
    ]);
  });
});
