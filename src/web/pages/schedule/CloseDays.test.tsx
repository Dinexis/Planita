import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ScheduleWeek } from "#shared/schedule.js";
import { session } from "@/auth/session";
import { json, mockApi, renderRoutes } from "@/test-support/api";
import * as f from "@/test-support/schedule-fixtures";
import { ExceptionDay } from "../locations/ExceptionDay";
import { ScheduleHistory } from "./ScheduleHistory";
import { SchedulePage } from "./SchedulePage";

// story 9ebfc3d5 — Tage schließen
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-16T10:00:00+01:00"));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  session.reset();
});
const PERMS = ["schedule.manage"];
const TUE = "2026-11-17";
const closed = {
  id: "01a1bb3f-0000-7000-8000-000000000081",
  locationId: f.G21,
  date: TUE,
  kind: "closed",
  baseStart: null,
  baseEnd: null,
  start: null,
  end: null,
  people: null,
  reason: "Betriebsruhe",
  version: 1,
  updatedAt: "2026-11-08T08:00:00.000Z",
};
const WEEK = `GET /schedule/week?start=${f.MON}`;
const render = () =>
  renderRoutes(`/schichtplan?woche=${f.MON}`, {
    "/schichtplan": <SchedulePage />,
  });

describe("SchedulePage – closed day", () => {
  it("shows 'geschlossen' with the reason and no '+'", async () => {
    mockApi({ [WEEK]: json(200, f.week({ overrides: [closed] })) }, PERMS);
    render();
    const day = (
      await screen.findAllByRole("region", { name: "Di 17.11." })
    )[0] as HTMLElement;
    expect(within(day).getByText("geschlossen")).toBeTruthy();
    expect(within(day).getByText("Betriebsruhe")).toBeTruthy();
    expect(within(day).queryByRole("button", { name: /einteilen/ })).toBeNull();
    expect(
      within(day).getByRole("button", { name: "Di 17.11.: wieder öffnen" }),
    ).toBeTruthy();
  });
});

describe("CloseDaysDialog", () => {
  it("closes with all locations preselected, confirming removals", async () => {
    const bodies: Record<string, unknown>[] = [];
    mockApi(
      {
        [WEEK]: json(200, f.week()),
        "POST /schedule/closures": (init) => {
          const b = JSON.parse(String(init.body));
          bodies.push(b);
          return b.removeAssignments
            ? json(201, { closed: 4, removed: 1 })
            : json(409, {
                error: "has_assignments",
                count: 1,
                names: ["Ben Brandt"],
              });
        },
      },
      PERMS,
    );
    render();
    await userEvent.click(
      await screen.findByRole("button", { name: "Tage schließen" }),
    );
    const dialog = screen.getByRole("dialog");
    expect(
      (within(dialog).getByLabelText("Gebäude 21") as HTMLInputElement).checked,
    ).toBe(true);
    expect(
      (within(dialog).getByLabelText("Gebäude 5") as HTMLInputElement).checked,
    ).toBe(true);
    await userEvent.type(within(dialog).getByLabelText("Von"), "2026-11-18");
    await userEvent.type(
      within(dialog).getByLabelText("Bis (leer = ein Tag)"),
      "2026-11-19",
    );
    await userEvent.type(
      within(dialog).getByLabelText("Grund (optional)"),
      "Weihnachten",
    );
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Tage schließen" }),
    );
    const ask = await within(dialog).findByRole("group", {
      name: "Einteilungen entfernen",
    });
    expect(ask.textContent).toContain(
      "1 Einteilung wird entfernt (Ben Brandt)",
    );
    await userEvent.click(
      within(ask).getByRole("button", { name: "Ja, entfernen und schließen" }),
    );
    await vi.waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies[1]).toEqual({
      from: "2026-11-18",
      to: "2026-11-19",
      locationIds: [f.G21, f.G5],
      reason: "Weihnachten",
      removeAssignments: true,
    });
  });

  it("refuses more than 31 days", async () => {
    mockApi({ [WEEK]: json(200, f.week()) }, PERMS);
    render();
    await userEvent.click(
      await screen.findByRole("button", { name: "Tage schließen" }),
    );
    const dialog = screen.getByRole("dialog");
    await userEvent.type(within(dialog).getByLabelText("Von"), "2026-11-20");
    await userEvent.type(
      within(dialog).getByLabelText("Bis (leer = ein Tag)"),
      "2026-12-31",
    );
    expect(
      within(dialog).getByText("Höchstens 31 Tage auf einmal."),
    ).toBeTruthy();
    expect(
      (
        within(dialog).getByRole("button", {
          name: "Tage schließen",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it("reopens a day from the day head for that location", async () => {
    let body: Record<string, unknown> = {};
    mockApi(
      {
        [WEEK]: json(200, f.week({ overrides: [closed] })),
        "POST /schedule/closures/reopen": (init) => {
          body = JSON.parse(String(init.body));
          return json(200, { reopened: 1 });
        },
      },
      PERMS,
    );
    render();
    await userEvent.click(
      await screen.findByRole("button", { name: "Di 17.11.: wieder öffnen" }),
    );
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("heading").textContent).toBe(
      "Tage wieder öffnen",
    );
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Tage wieder öffnen" }),
    );
    await vi.waitFor(() =>
      expect(body).toEqual({ from: TUE, to: TUE, locationIds: [f.G21] }),
    );
  });
});

describe("ExceptionDay and history", () => {
  it("ExceptionDay shows the closed day and reopens it", async () => {
    let body: Record<string, unknown> = {};
    mockApi(
      {
        [WEEK]: json(200, f.week({ overrides: [closed] })),
        "POST /schedule/closures/reopen": (init) => {
          body = JSON.parse(String(init.body));
          return json(200, { reopened: 1 });
        },
      },
      PERMS,
    );
    renderRoutes("/x", {
      "/x": <ExceptionDay locationId={f.G21} date={TUE} />,
    });
    expect(
      await screen.findByText(/Tag ist geschlossen \(Betriebsruhe\)/),
    ).toBeTruthy();
    await userEvent.click(
      screen.getByRole("button", { name: "Di 17.11. wieder öffnen" }),
    );
    await vi.waitFor(() =>
      expect(body).toEqual({ from: TUE, to: TUE, locationIds: [f.G21] }),
    );
  });

  it("history labels", async () => {
    mockApi(
      {
        [`GET /schedule/history?locationId=${f.G21}&start=${f.MON}`]: json(
          200,
          {
            entries: [
              {
                id: "01a1bb3f-0000-7000-8000-000000000095",
                action: "day_reopened",
                actorEmail: "anke@example.org",
                occurredAt: "2026-11-17T09:00:00.000Z",
                changes: {
                  entry: {
                    from: { date: TUE, kind: "closed", reason: "Betriebsruhe" },
                    to: null,
                  },
                },
                employeeName: null,
              },
              {
                id: "01a1bb3f-0000-7000-8000-000000000096",
                action: "day_closed",
                actorEmail: "anke@example.org",
                occurredAt: "2026-11-17T08:00:00.000Z",
                changes: {
                  entry: {
                    from: null,
                    to: { date: TUE, kind: "closed", reason: "Betriebsruhe" },
                  },
                },
                employeeName: null,
              },
            ],
          },
        ),
      },
      PERMS,
    );
    renderRoutes("/x", {
      "/x": (
        <ScheduleHistory
          locationId={f.G21}
          week={ScheduleWeek.parse(f.week())}
        />
      ),
    });
    await userEvent.click(
      screen.getByRole("button", { name: "Änderungsverlauf anzeigen" }),
    );
    const items = await screen.findAllByRole("listitem");
    expect(items[0]?.textContent).toContain("Tag wieder geöffnet: Di 17.11.");
    expect(items[1]?.textContent).toContain(
      "Tag geschlossen: Di 17.11. (Betriebsruhe)",
    );
  });
});
