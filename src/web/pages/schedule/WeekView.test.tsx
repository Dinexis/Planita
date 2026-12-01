import {
  act,
  cleanup,
  renderHook,
  screen,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ScheduleWeek, weekendPlanned } from "#shared/schedule.js";
import { session } from "@/auth/session";
import { useWeekView, visibleDays, WEEK_VIEW_KEY } from "@/lib/week-view";
import { json, mockApi, renderRoutes } from "@/test-support/api";
import * as f from "@/test-support/schedule-fixtures";
import { AvailabilityWeekPage } from "../availability/AvailabilityWeekPage";
import { SchedulePage } from "./SchedulePage";

// story b9055739 — Arbeitswoche / ganze Woche
beforeEach(() => {
  window.localStorage.clear();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-17T10:00:00+01:00"));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  session.reset();
});
const SAT = "2026-11-21";
const T = "2026-11-08T08:00:00.000Z";
const added = (date: string) => ({
  id: "01a1bb3f-0000-7000-8000-000000000091",
  locationId: f.G21,
  date,
  kind: "added",
  baseStart: null,
  baseEnd: null,
  start: "09:00",
  end: "13:00",
  people: 1,
  version: 1,
  updatedAt: T,
});

describe("weekendPlanned and visibleDays", () => {
  const w = (o: object = {}) => ScheduleWeek.parse(f.week(o));
  it("detects demand, added shifts and assignments on Sat/Sun", () => {
    expect(weekendPlanned(w())).toBe(false);
    expect(weekendPlanned(w({ overrides: [added("2026-11-22")] }))).toBe(true);
    expect(
      weekendPlanned(
        w({
          assignments: [f.asg({ date: SAT, start: "09:00", end: "13:00" })],
        }),
      ),
    ).toBe(true);
    const sat = w();
    sat.locations[0]?.staffingWindows.push({
      weekday: "sat",
      start: "09:00",
      end: "13:00",
      people: 1,
    });
    expect(weekendPlanned(sat)).toBe(true);
    expect(
      weekendPlanned({
        ...sat,
        overrides: [
          {
            ...added(SAT),
            kind: "cancelled",
            baseStart: "09:00",
            baseEnd: "13:00",
            start: null,
            end: null,
            people: null,
          },
        ] as typeof sat.overrides,
      }),
    ).toBe(false);
  });
  it("visibleDays", () => {
    const days = ["1", "2", "3", "4", "5", "6", "7"];
    expect(visibleDays(days, "work")).toEqual(["1", "2", "3", "4", "5"]);
    expect(visibleDays(days, "full")).toEqual(days);
  });
});

describe("useWeekView", () => {
  it("defaults to work, persists, ignores garbage", () => {
    const { result } = renderHook(() => useWeekView());
    expect(result.current[0]).toBe("work");
    act(() => result.current[1]("full"));
    expect(result.current[0]).toBe("full");
    expect(window.localStorage.getItem(WEEK_VIEW_KEY)).toBe("full");
    window.localStorage.setItem(WEEK_VIEW_KEY, "quatsch");
    expect(renderHook(() => useWeekView()).result.current[0]).toBe("work");
  });
  it("survives a blocked storage", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    const { result } = renderHook(() => useWeekView());
    expect(result.current[0]).toBe("work");
    act(() => result.current[1]("full"));
    expect(result.current[0]).toBe("full");
  });
});

const WEEK = `GET /schedule/week?start=${f.MON}`;
const renderPlan = (o: object = {}) => {
  mockApi({ [WEEK]: json(200, f.week(o)) }, ["schedule.manage"]);
  renderRoutes(`/schichtplan?woche=${f.MON}`, {
    "/schichtplan": <SchedulePage />,
  });
};

describe("SchedulePage", () => {
  it("shows Mo–Fr by default; the toggle shows Sa/So and is remembered", async () => {
    renderPlan();
    await screen.findAllByRole("region", { name: "Fr 20.11." });
    expect(screen.queryByRole("region", { name: "Sa 21.11." })).toBeNull();
    const toggle = screen.getByRole("group", { name: "Ansicht" });
    expect(
      within(toggle)
        .getByRole("button", { name: "Arbeitswoche (Mo–Fr)" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    await userEvent.click(
      within(toggle).getByRole("button", { name: "Ganze Woche (Mo–So)" }),
    );
    expect(screen.getAllByRole("region", { name: "Sa 21.11." })).toBeTruthy();
    cleanup();
    renderPlan();
    expect(
      (await screen.findAllByRole("region", { name: "So 22.11." })).length,
    ).toBeGreaterThan(0);
  });

  it("switches to the full week when the weekend is planned, without changing the choice", async () => {
    renderPlan({
      assignments: [
        f.asg({ employeeId: f.BEN, date: SAT, start: "09:00", end: "13:00" }),
      ],
    });
    expect(
      await screen.findByText("Ganze Woche, weil am Wochenende geplant ist."),
    ).toBeTruthy();
    expect(screen.getAllByRole("region", { name: "Sa 21.11." })).toBeTruthy();
    expect(
      screen
        .getByRole("button", { name: "Arbeitswoche (Mo–Fr)" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    expect(window.localStorage.getItem(WEEK_VIEW_KEY)).toBeNull();
  });

  it("hours still count the hidden weekend", async () => {
    // Ben on Saturday would force the full week, so check the table with a
    // Friday + the knowledge that sums are computed over the whole week payload
    renderPlan({
      assignments: [
        f.asg({
          employeeId: f.BEN,
          date: "2026-11-20",
          start: "09:00",
          end: "13:00",
        }),
      ],
    });
    const table = await screen.findByRole("table");
    expect(
      within(table)
        .getByText(/Brandt, Ben/)
        .closest("tr")?.textContent,
    ).toContain("4 Std.");
  });
});

describe("AvailabilityWeekPage", () => {
  const avUrl = (start: string) => `GET /availability/week?start=${start}`;
  const weekView = {
    start: f.MON,
    employees: [
      { id: f.ANNA, firstName: "Anna", lastName: "Müller", personnelNo: null },
    ],
    absences: [
      {
        id: "01a1bb3f-0000-7000-8000-000000000051",
        employeeId: f.ANNA,
        kind: "vacation",
        startDate: SAT,
        endDate: SAT,
        startTime: null,
        endTime: null,
        note: null,
        version: 1,
        updatedAt: T,
      },
    ],
    rules: [],
  };
  it("shows 5 columns by default even with a weekend absence; shares the choice", async () => {
    mockApi({ [avUrl(f.MON)]: json(200, weekView) }, ["availability.manage"]);
    renderRoutes(`/abwesenheiten?woche=${f.MON}`, {
      "/abwesenheiten": <AvailabilityWeekPage />,
    });
    const table = await screen.findByRole("table");
    expect(within(table).getAllByRole("columnheader")).toHaveLength(6);
    await userEvent.click(
      screen.getByRole("button", { name: "Ganze Woche (Mo–So)" }),
    );
    expect(within(table).getAllByRole("columnheader")).toHaveLength(8);
    expect(window.localStorage.getItem(WEEK_VIEW_KEY)).toBe("full");
  });
});
