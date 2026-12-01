import { describe, expect, it } from "vitest";
import {
  type Assignment,
  effectiveShifts,
  qualificationGaps,
  qualificationGapText,
  rankCandidates,
  type ScheduleEmployee,
  type ScheduleWeek,
  type ShiftOverride,
} from "./schedule.js";
import { StaffingWindow } from "./staffing.js";

// story 4a6e2b45 — Qualifikationsbedarf
const T = "2026-11-08T08:00:00.000Z";
const L1 = "01a1bb3f-0000-7000-8000-000000000031";
const KB = "01a1bb3f-0000-7000-8000-0000000000a1";
const EH = "01a1bb3f-0000-7000-8000-0000000000a2";
const A = "01a1bb3f-0000-7000-8000-000000000041";
const B = "01a1bb3f-0000-7000-8000-000000000042";
const C = "01a1bb3f-0000-7000-8000-000000000043";
const MON = "2026-12-21";
const hours = ["mon", "tue"].map((weekday) => ({
  weekday: weekday as "mon",
  start: "07:30",
  end: "19:00",
}));
const loc = (qualifications = [{ qualificationId: KB, min: 2 }]) => ({
  id: L1,
  name: "Gebäude 21",
  openingHours: hours,
  staffingWindows: [
    { weekday: "mon", start: "08:00", end: "16:00", people: 2, qualifications },
  ],
});
const emp = (
  id: string,
  qualificationIds: string[],
  o: Partial<ScheduleEmployee> = {},
): ScheduleEmployee => ({
  id,
  firstName: id === A ? "Anna" : id === B ? "Ben" : "Cara",
  lastName: id === A ? "Müller" : id === B ? "Brandt" : "Celik",
  active: true,
  isFloater: false,
  weeklyTarget: 2400,
  allowedShiftMinutes: [],
  maxDailyMinutes: null,
  locations: [],
  qualificationIds,
  ...o,
});
let n = 0;
const asg = (o: Partial<Assignment>): Assignment => ({
  id: `01a1bb3f-0000-7000-8000-0000000009${String(++n).padStart(2, "0")}`,
  locationId: L1,
  employeeId: A,
  date: MON,
  start: "08:00",
  end: "16:00",
  shiftStart: "08:00",
  shiftEnd: "16:00",
  version: 1,
  updatedAt: T,
  ...o,
});
const employees = [emp(A, [KB, EH]), emp(B, []), emp(C, [KB])];

describe("StaffingWindow validation", () => {
  const w = { weekday: "mon", start: "08:00", end: "16:00", people: 2 };
  it("min ≤ people, each qualification once, optional", () => {
    expect(StaffingWindow.safeParse(w).success).toBe(true);
    expect(
      StaffingWindow.safeParse({
        ...w,
        qualifications: [{ qualificationId: KB, min: 3 }],
      }).success,
    ).toBe(false);
    expect(
      StaffingWindow.safeParse({
        ...w,
        qualifications: [
          { qualificationId: KB, min: 1 },
          { qualificationId: KB, min: 1 },
        ],
      }).success,
    ).toBe(false);
  });
});

describe("effectiveShifts inherits the demand", () => {
  const changed: ShiftOverride = {
    id: "01a1bb3f-0000-7000-8000-000000000081",
    locationId: L1,
    date: MON,
    kind: "changed",
    baseStart: "08:00",
    baseEnd: "16:00",
    start: "08:00",
    end: "12:00",
    people: 1,
    version: 1,
    updatedAt: T,
  };
  it("standard, changed (capped to people), added", () => {
    expect(effectiveShifts(loc(), MON).shifts[0]?.qualifications).toEqual([
      { qualificationId: KB, min: 2 },
    ]);
    expect(
      effectiveShifts(loc(), MON, [changed]).shifts[0]?.qualifications,
    ).toEqual([{ qualificationId: KB, min: 1 }]);
    const added = effectiveShifts(loc(), "2026-12-22", [
      {
        ...changed,
        date: "2026-12-22",
        kind: "added",
        baseStart: null,
        baseEnd: null,
      },
    ]).shifts;
    expect(added[0]?.qualifications).toEqual([]);
  });
});

describe("qualificationGaps", () => {
  it("none without demand or when covered", () => {
    expect(qualificationGaps(loc([]), MON, [], [], employees)).toEqual([]);
    expect(
      qualificationGaps(
        loc(),
        MON,
        [asg({}), asg({ employeeId: C })],
        [],
        employees,
      ),
    ).toEqual([]);
  });
  it("minute-exact with a partial assignment; unqualified people do not count", () => {
    const gaps = qualificationGaps(
      loc(),
      MON,
      [asg({}), asg({ employeeId: C, start: "12:00" }), asg({ employeeId: B })],
      [],
      employees,
    );
    expect(gaps).toEqual([
      {
        qualificationId: KB,
        start: "08:00",
        end: "12:00",
        required: 2,
        present: 1,
      },
    ]);
    expect(
      qualificationGapText(gaps[0] as (typeof gaps)[number], {
        name: "Kundenbereich",
        active: false,
      }),
    ).toBe("Kundenbereich (deaktiviert) 08:00–12:00: 1 fehlt");
  });
  it("one person counts for two qualifications; overlapping windows add up", () => {
    const l = loc([
      { qualificationId: KB, min: 1 },
      { qualificationId: EH, min: 1 },
    ]);
    expect(qualificationGaps(l, MON, [asg({})], [], employees)).toEqual([]);
    const two = {
      ...l,
      staffingWindows: [
        ...l.staffingWindows,
        {
          weekday: "mon",
          start: "10:00",
          end: "12:00",
          people: 1,
          qualifications: [{ qualificationId: KB, min: 1 }],
        },
      ],
    };
    expect(qualificationGaps(two, MON, [asg({})], [], employees)).toEqual([
      {
        qualificationId: KB,
        start: "10:00",
        end: "12:00",
        required: 2,
        present: 1,
      },
    ]);
  });
});

describe("rankCandidates", () => {
  const week = (assignments: Assignment[] = []): ScheduleWeek => ({
    start: MON,
    today: "2026-12-01",
    locations: [loc()],
    employees,
    assignments,
    absences: [],
    rules: [],
    overrides: [],
    qualifications: [
      { id: KB, name: "Kundenbereich", active: true },
      { id: EH, name: "Ersthelfer", active: true },
    ],
  });
  it("ranks people who fill the gap first and warns the others without blocking", () => {
    const ranked = rankCandidates(week([asg({})]), L1, {
      date: MON,
      start: "08:00",
      end: "16:00",
    });
    expect(ranked.map((r) => r.employee.id)).toEqual([C, B, A]);
    const ben = ranked.find((r) => r.employee.id === B);
    expect(ben?.blocks).toEqual([]);
    expect(ben?.warnings).toContainEqual({
      code: "qualification_missing",
      message: "Kundenbereich fehlt noch (1 von 2)",
    });
    expect(
      ranked
        .find((r) => r.employee.id === C)
        ?.warnings.some((w) => w.code === "qualification_missing"),
    ).toBe(false);
  });
});
