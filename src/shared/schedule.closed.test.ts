import { describe, expect, it } from "vitest";
import {
  type Assignment,
  CloseDaysInput,
  datesBetween,
  effectiveShifts,
  planCopy,
  type ScheduleWeek,
  type ShiftOverride,
} from "./schedule.js";

// story 9ebfc3d5 — closed days
const T = "2026-11-08T08:00:00.000Z";
const L1 = "01a1bb3f-0000-7000-8000-000000000031";
const A = "01a1bb3f-0000-7000-8000-000000000041";
const MON = "2026-12-21";
const hours = ["mon", "tue", "wed", "thu", "fri"].map((weekday) => ({
  weekday: weekday as "mon",
  start: "07:30",
  end: "19:00",
}));
const location = {
  id: L1,
  name: "Gebäude 21",
  openingHours: hours,
  staffingWindows: ["mon", "tue", "wed", "thu"].map((weekday) => ({
    weekday,
    start: "07:30",
    end: "19:00",
    people: 1,
  })),
};
const ov = (o: Partial<ShiftOverride>): ShiftOverride => ({
  id: "01a1bb3f-0000-7000-8000-000000000081",
  locationId: L1,
  date: "2026-12-24",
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

describe("effectiveShifts with a closed day", () => {
  it("has no shifts at all, also not added or changed ones", () => {
    const r = effectiveShifts(location, "2026-12-24", [
      ov({}),
      ov({
        id: "01a1bb3f-0000-7000-8000-000000000082",
        kind: "added",
        start: "17:00",
        end: "21:00",
        people: 1,
        reason: null,
      }),
    ]);
    expect(r.shifts).toEqual([]);
    expect(r.cancelled).toEqual([]);
    expect(r.closed?.reason).toBe("Weihnachten");
  });
  it("other days are unaffected", () => {
    const r = effectiveShifts(location, "2026-12-23", [ov({})]);
    expect(r.shifts).toHaveLength(1);
    expect(r.closed).toBeUndefined();
  });
});

describe("planCopy into a closed day", () => {
  it("skips with the reason", () => {
    const asg: Assignment = {
      id: "01a1bb3f-0000-7000-8000-000000000091",
      locationId: L1,
      employeeId: A,
      date: "2026-12-17",
      start: "08:00",
      end: "12:00",
      shiftStart: "07:30",
      shiftEnd: "19:00",
      version: 1,
      updatedAt: T,
    };
    const week = (
      start: string,
      o: Partial<ScheduleWeek> = {},
    ): ScheduleWeek => ({
      start,
      today: "2026-12-01",
      locations: [location],
      employees: [
        {
          id: A,
          firstName: "Anna",
          lastName: "Müller",
          active: true,
          isFloater: false,
          weeklyTarget: 2400,
          allowedShiftMinutes: [],
          maxDailyMinutes: null,
          locations: [],
        },
      ],
      assignments: [],
      absences: [],
      rules: [],
      overrides: [],
      ...o,
    });
    const r = planCopy({
      source: week("2026-12-14", { assignments: [asg] }),
      targets: [week(MON, { overrides: [ov({})] })],
      locationIds: [L1],
      today: "2026-12-01",
    });
    expect(r.create).toEqual([]);
    expect(r.skipped[0]).toMatchObject({
      reason: "closed",
      message: "Tag geschlossen (Weihnachten)",
    });
  });
});

describe("CloseDaysInput", () => {
  const base = { from: "2026-12-24", to: "2026-12-26", locationIds: [L1] };
  it("normalises the reason and checks the range", () => {
    expect(CloseDaysInput.parse({ ...base, reason: "  " }).reason).toBeNull();
    expect(
      CloseDaysInput.parse({ ...base, reason: " Weihnachten " }).reason,
    ).toBe("Weihnachten");
    expect(
      CloseDaysInput.safeParse({ ...base, to: "2026-12-23" }).success,
    ).toBe(false);
    expect(
      CloseDaysInput.safeParse({ ...base, to: "2027-01-24" }).success,
    ).toBe(false);
    expect(
      CloseDaysInput.safeParse({ ...base, to: "2027-01-23" }).success,
    ).toBe(true);
    expect(CloseDaysInput.safeParse({ ...base, locationIds: [] }).success).toBe(
      false,
    );
  });
  it("datesBetween", () => {
    expect(datesBetween("2026-12-30", "2027-01-02")).toEqual([
      "2026-12-30",
      "2026-12-31",
      "2027-01-01",
      "2027-01-02",
    ]);
  });
});
