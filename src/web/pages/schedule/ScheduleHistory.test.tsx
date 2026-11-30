import { cleanup, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ScheduleWeek } from "#shared/schedule.js";
import { session } from "@/auth/session";
import { json, mockApi, renderRoutes } from "@/test-support/api";
import * as f from "@/test-support/schedule-fixtures";
import { ScheduleHistory } from "./ScheduleHistory";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  session.reset();
});

const entry = (id: string, to: object) => ({
  id,
  action: "assigned",
  actorEmail: "anke@example.org",
  occurredAt: "2026-11-17T09:00:00.000Z",
  changes: { entry: { from: null, to } },
  employeeName: "Ben Brandt",
});
const snap = {
  date: "2026-11-17",
  employeeId: f.BEN,
  start: "08:00",
  end: "12:00",
  shiftStart: "07:30",
  shiftEnd: "19:00",
};

describe("ScheduleHistory", () => {
  it("marks an assignment confirmed as alone (040cdd74)", async () => {
    mockApi(
      {
        [`GET /schedule/history?locationId=${f.G21}&start=${f.MON}`]: json(
          200,
          {
            entries: [
              entry("01a1bb3f-0000-7000-8000-000000000091", {
                ...snap,
                aloneConfirmed: true,
              }),
              entry("01a1bb3f-0000-7000-8000-000000000092", snap),
            ],
          },
        ),
      },
      ["schedule.manage"],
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
    expect(items[0]?.textContent).toContain(
      "eingeteilt – trotz Hinweis allein",
    );
    expect(items[1]?.textContent).not.toContain("trotz Hinweis");
  });
});
