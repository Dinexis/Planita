import { describe, expect, it } from "vitest";
import type { Absence, AvailabilityRule } from "./availability.js";
import {
  ALONE_WARNING,
  type Assignment,
  aloneEntries,
  aloneLine,
  isAlone,
  leftAlone,
  planCopy,
  rankCandidates,
  type ScheduleEmployee,
  type ScheduleWeek,
} from "./schedule.js";

// story 040cdd74 — "nur in Doppelbesetzung"
const T = "2026-11-08T08:00:00.000Z";
const L1 = "01a1bb3f-0000-7000-8000-000000000031";
const L2 = "01a1bb3f-0000-7000-8000-000000000032";
const A = "01a1bb3f-0000-7000-8000-000000000041";
const B = "01a1bb3f-0000-7000-8000-000000000042";
const C = "01a1bb3f-0000-7000-8000-000000000043";
const MON = "2026-11-23";
const TODAY = "2026-11-17";

const hours = ["mon", "tue", "wed", "thu", "fri"].map((weekday) => ({
  weekday: weekday as "mon",
  start: "07:30",
  end: "19:00",
}));
const emp = (o: Partial<ScheduleEmployee> = {}): ScheduleEmployee => ({
  id: A,
  firstName: "Anna",
  lastName: "Müller",
  active: true,
  isFloater: false,
  weeklyTarget: 2400,
  allowedShiftMinutes: [],
  maxDailyMinutes: null,
  locations: [],
  ...o,
});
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
const absence = (o: Partial<Absence>): Absence => ({
  id: "01a1bb3f-0000-7000-8000-000000000071",
  employeeId: B,
  kind: "vacation",
  startDate: MON,
  endDate: MON,
  startTime: null,
  endTime: null,
  note: null,
  version: 1,
  updatedAt: T,
  ...o,
});
const rule = (o: Partial<AvailabilityRule>): AvailabilityRule => ({
  id: "01a1bb3f-0000-7000-8000-000000000081",
  employeeId: B,
  weekdays: ["mon"],
  startTime: null,
  endTime: null,
  version: 1,
  updatedAt: T,
  ...o,
});
const week = (o: Partial<ScheduleWeek> = {}): ScheduleWeek => ({
  start: MON,
  today: TODAY,
  locations: [
    {
      id: L1,
      name: "Gebäude 21",
      openingHours: hours,
      staffingWindows: ["mon", "tue"].map((weekday) => ({
        weekday,
        start: "07:30",
        end: "19:00",
        people: 3,
      })),
    },
    { id: L2, name: "Gebäude 5", openingHours: hours, staffingWindows: [] },
  ],
  employees: [
    emp({ requiresPartner: true }),
    emp({ id: B, firstName: "Ben", lastName: "Brandt" }),
    emp({ id: C, firstName: "Cara", lastName: "Celik" }),
  ],
  assignments: [],
  absences: [],
  rules: [],
  overrides: [],
  ...o,
});

describe("isAlone", () => {
  const anna = asg({});
  it("is alone without any colleague", () => {
    expect(isAlone(anna, week({ assignments: [anna] }))).toBe(true);
  });
  it("is not alone with a partial overlap at the same location", () => {
    const ben = asg({ employeeId: B, start: "11:00", end: "15:00" });
    expect(isAlone(anna, week({ assignments: [anna, ben] }))).toBe(false);
  });
  it("needs a real overlap, touching is not enough", () => {
    const ben = asg({ employeeId: B, start: "12:00", end: "15:00" });
    expect(isAlone(anna, week({ assignments: [anna, ben] }))).toBe(true);
  });
  it("ignores colleagues at another location or day", () => {
    const other = asg({ employeeId: B, locationId: L2 });
    const tue = asg({ employeeId: C, date: "2026-11-24" });
    expect(isAlone(anna, week({ assignments: [anna, other, tue] }))).toBe(true);
  });
  it("is never alone without the rule", () => {
    const w = week({ assignments: [anna] });
    w.employees[0] = emp();
    expect(isAlone(anna, w)).toBe(false);
  });
  it("two rule holders cover each other", () => {
    const ben = asg({ employeeId: B });
    const w = week({ assignments: [anna, ben] });
    w.employees[1] = emp({ id: B, requiresPartner: true });
    expect(isAlone(anna, w)).toBe(false);
    expect(isAlone(ben, w)).toBe(false);
  });
  it("an inactive colleague does not count", () => {
    const ben = asg({ employeeId: B });
    const w = week({ assignments: [anna, ben] });
    w.employees[1] = emp({ id: B, active: false });
    expect(isAlone(anna, w)).toBe(true);
  });
  it("a hard absence of the colleague counts, a soft one does not", () => {
    const ben = asg({ employeeId: B });
    expect(
      isAlone(
        anna,
        week({ assignments: [anna, ben], absences: [absence({})] }),
      ),
    ).toBe(true);
    expect(
      isAlone(
        anna,
        week({
          assignments: [anna, ben],
          absences: [absence({ kind: "wish_off" })],
        }),
      ),
    ).toBe(false);
    // timed absence outside her time does not matter
    expect(
      isAlone(
        anna,
        week({
          assignments: [anna, ben],
          absences: [absence({ startTime: "14:00", endTime: "16:00" })],
        }),
      ),
    ).toBe(false);
  });
  it("an availability rule of the colleague counts", () => {
    const ben = asg({ employeeId: B });
    expect(
      isAlone(anna, week({ assignments: [anna, ben], rules: [rule({})] })),
    ).toBe(true);
  });
});

describe("leftAlone", () => {
  const anna = asg({});
  const ben = asg({ employeeId: B, start: "09:00", end: "12:00" });
  const cara = asg({ employeeId: C, start: "07:30", end: "09:00" });
  it("lists her when the only colleague is removed", () => {
    const w = week({ assignments: [anna, ben] });
    expect(leftAlone(w, { removedIds: [ben.id] })).toEqual([anna]);
  });
  it("lists nobody while another colleague still overlaps", () => {
    const w = week({ assignments: [anna, ben, cara] });
    expect(leftAlone(w, { removedIds: [ben.id] })).toEqual([]);
  });
  it("does not list assignments that are alone already", () => {
    const w = week({ assignments: [anna] });
    expect(leftAlone(w, { removedIds: [] })).toEqual([]);
  });
  it("lists her when the colleague becomes absent", () => {
    const w = week({ assignments: [anna, ben] });
    expect(
      leftAlone(w, {
        absence: { employeeId: B, startDate: MON, endDate: MON },
      }),
    ).toEqual([anna]);
    expect(
      leftAlone(w, {
        absence: {
          employeeId: B,
          startDate: MON,
          endDate: MON,
          startTime: "13:00",
          endTime: "15:00",
        },
      }),
    ).toEqual([]);
  });
  it("formats an impact line", () => {
    const w = week({ assignments: [anna, ben] });
    const [entry] = aloneEntries(leftAlone(w, { removedIds: [ben.id] }), w);
    expect(entry && aloneLine(entry)).toBe(
      "Anna Müller wäre dann allein: Gebäude 21 Mo 23.11. 08:00–12:00",
    );
  });
});

describe("rankCandidates and planCopy", () => {
  it("warns for a candidate who would be alone, without changing the order", () => {
    const ranked = rankCandidates(week(), L1, {
      date: MON,
      start: "08:00",
      end: "12:00",
    });
    const anna = ranked.find((r) => r.employee.id === A);
    expect(anna?.warnings).toContainEqual({
      code: "alone",
      message: ALONE_WARNING,
    });
    expect(anna?.blocks).toEqual([]);
    const ben = ranked.find((r) => r.employee.id === B);
    expect(ben?.warnings.some((x) => x.code === "alone")).toBe(false);
  });
  it("no warning once a colleague is there", () => {
    const ranked = rankCandidates(
      week({ assignments: [asg({ employeeId: B })] }),
      L1,
      { date: MON, start: "10:00", end: "14:00" },
    );
    const anna = ranked.find((r) => r.employee.id === A);
    expect(anna?.warnings.some((x) => x.code === "alone")).toBe(false);
  });
  it("copies an alone assignment instead of skipping it", () => {
    const source = week({
      start: "2026-11-16",
      assignments: [asg({ date: "2026-11-16" })],
    });
    const result = planCopy({
      source,
      targets: [week()],
      locationIds: [L1],
      today: TODAY,
    });
    expect(result.skipped).toEqual([]);
    expect(result.create).toHaveLength(1);
  });
});
