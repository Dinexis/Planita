import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ScheduleWeek } from "#shared/schedule.js";
import { session } from "@/auth/session";
import { json, mockApi, renderRoutes } from "@/test-support/api";
import * as f from "@/test-support/schedule-fixtures";
import { AssignDialog, type Shift } from "./AssignDialog";
import { SchedulePage } from "./SchedulePage";

// story 040cdd74 — "nur in Doppelbesetzung"
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  session.reset();
});
const PERMS = ["schedule.manage"];
const TUE = "2026-11-17";
const base = f.week();
// Ben must never be alone at a location
const employees = base.employees.map((e) =>
  e.id === f.BEN ? { ...e, requiresPartner: true } : e,
);
const benAsg = f.asg({
  id: "01a1bb3f-0000-7000-8000-000000000072",
  employeeId: f.BEN,
  date: TUE,
  start: "08:00",
  end: "12:00",
});
const annaAsg = f.asg({
  id: "01a1bb3f-0000-7000-8000-000000000073",
  employeeId: f.ANNA,
  date: TUE,
  start: "10:00",
  end: "14:00",
});

const renderPage = (assignments: object[]) => {
  mockApi(
    {
      [`GET /schedule/week?start=${f.MON}`]: json(
        200,
        f.week({ employees, assignments }),
      ),
    },
    PERMS,
  );
  renderRoutes(`/schichtplan?woche=${f.MON}`, {
    "/schichtplan": <SchedulePage />,
  });
};
const tuesday = async () =>
  (
    await screen.findAllByRole("region", { name: "Di 17.11." })
  )[0] as HTMLElement;

describe("SchedulePage", () => {
  it("marks an alone assignment, not one with a colleague", async () => {
    renderPage([benAsg]);
    expect(
      within(await tuesday()).getByText("Konflikt: allein am Standort"),
    ).toBeTruthy();
    cleanup();
    renderPage([benAsg, annaAsg]);
    await tuesday();
    expect(screen.queryByText("Konflikt: allein am Standort")).toBeNull();
  });

  it("warns before unassigning the only colleague", async () => {
    renderPage([benAsg, annaAsg]);
    const day = await tuesday();
    await userEvent.click(
      within(day).getByRole("button", { name: "Müller, Anna, 10:00–14:00" }),
    );
    await userEvent.click(
      within(day).getByRole("button", { name: "Müller, Anna austeilen" }),
    );
    expect(
      within(day).getByRole("list", { name: "Wäre dann allein" }).textContent,
    ).toContain(
      "Ben Brandt wäre dann allein: Gebäude 21 Di 17.11. 08:00–12:00",
    );
  });
});

describe("AssignDialog", () => {
  const week = ScheduleWeek.parse(f.week({ employees }));
  const shift: Shift = {
    location: week.locations[0] as (typeof week.locations)[number],
    date: TUE,
    start: "07:30",
    end: "19:00",
    from: "08:00",
    to: "12:00",
  };
  const render = (w = week) => {
    const onClose = vi.fn();
    renderRoutes("/x", {
      "/x": <AssignDialog week={w} shift={shift} onClose={onClose} />,
    });
    return onClose;
  };

  it("asks before assigning someone alone and sends the confirmation", async () => {
    const bodies: Record<string, unknown>[] = [];
    mockApi(
      {
        "POST /schedule/assignments": (init) => {
          const body = JSON.parse(String(init.body));
          bodies.push(body);
          return json(201, f.asg({ ...body, id: benAsg.id }));
        },
      },
      PERMS,
    );
    const onClose = render();
    const ben = screen.getByRole("button", { name: /Brandt, Ben/ });
    expect(ben.textContent).toContain(
      "wäre allein am Standort (nur in Doppelbesetzung)",
    );
    await userEvent.click(ben);
    const ask = screen.getByRole("group", {
      name: "Allein einteilen bestätigen",
    });
    expect(bodies).toEqual([]);
    await userEvent.click(
      within(ask).getByRole("button", { name: "Abbrechen" }),
    );
    expect(
      screen.queryByRole("group", { name: "Allein einteilen bestätigen" }),
    ).toBeNull();
    await userEvent.click(ben);
    await userEvent.click(
      screen.getByRole("button", { name: "Trotzdem allein einteilen" }),
    );
    await vi.waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(bodies[0]).toMatchObject({
      employeeId: f.BEN,
      aloneConfirmed: true,
    });
  });

  it("asks when the server reports alone_unconfirmed (plan changed meanwhile)", async () => {
    const bodies: Record<string, unknown>[] = [];
    mockApi(
      {
        "POST /schedule/assignments": (init) => {
          const body = JSON.parse(String(init.body));
          bodies.push(body);
          return body.aloneConfirmed
            ? json(201, f.asg({ ...body, id: benAsg.id }))
            : json(409, {
                error: "alone_unconfirmed",
                reasons: [{ code: "alone", message: "x" }],
              });
        },
      },
      PERMS,
    );
    // locally Anna still covers Ben
    const onClose = render(
      ScheduleWeek.parse(f.week({ employees, assignments: [annaAsg] })),
    );
    await userEvent.click(screen.getByRole("button", { name: /Brandt, Ben/ }));
    await userEvent.click(
      await screen.findByRole("button", { name: "Trotzdem allein einteilen" }),
    );
    await vi.waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(bodies.map((b) => b.aloneConfirmed)).toEqual([undefined, true]);
  });
});
