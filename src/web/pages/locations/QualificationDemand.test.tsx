import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ScheduleWeek } from "#shared/schedule.js";
import { session } from "@/auth/session";
import { json, mockApi, renderRoutes } from "@/test-support/api";
import * as f from "@/test-support/schedule-fixtures";
import { AssignDialog } from "../schedule/AssignDialog";
import { SchedulePage } from "../schedule/SchedulePage";
import { LocationDetailPage } from "./LocationDetailPage";
import { StaffingFormPage } from "./StaffingFormPage";

// story 4a6e2b45 — Qualifikationsbedarf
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
const KB = "01a1bb3f-0000-7000-8000-0000000000a1";
const OLD = "01a1bb3f-0000-7000-8000-0000000000a2";
const T = "2026-11-08T08:00:00.000Z";
const catalog = {
  items: [
    { id: KB, name: "Kundenbereich", active: true, version: 1, updatedAt: T },
    { id: OLD, name: "Altschein", active: false, version: 1, updatedAt: T },
  ],
};
const location = {
  id: f.G21,
  name: "Gebäude 21",
  kindId: "01a23a8f-3a53-7e1a-be89-39e1de45ccde",
  kindName: "Kundenbereich",
  kindActive: true,
  openingHours: [{ weekday: "mon", start: "07:30", end: "19:00" }],
  active: true,
  version: 1,
  updatedAt: T,
};

describe("StaffingFormPage", () => {
  it("adds a requirement, validates it and sends it", async () => {
    let body: Record<string, unknown> = {};
    mockApi(
      {
        [`GET /locations/${f.G21}`]: json(200, location),
        [`GET /locations/${f.G21}/staffing`]: json(200, {
          windows: [
            { weekday: "mon", start: "07:30", end: "19:00", people: 2 },
          ],
          version: 1,
          updatedAt: T,
        }),
        "GET /qualifications": json(200, catalog),
        [`PUT /locations/${f.G21}/staffing`]: (init) => {
          body = JSON.parse(String(init.body));
          return json(200, { windows: body.windows, version: 2, updatedAt: T });
        },
      },
      ["locations.manage", "employees.manage"],
    );
    renderRoutes(`/standorte/${f.G21}/bedarf`, {
      "/standorte/:id/bedarf": <StaffingFormPage />,
      "/standorte/:id": <p>Detail</p>,
    });
    await userEvent.click(
      await screen.findByRole("button", {
        name: "Montag, Zeitfenster 1: Qualifikation hinzufügen",
      }),
    );
    const select = screen.getByLabelText(
      "Montag, Zeitfenster 1, Qualifikation 1",
    ) as HTMLSelectElement;
    // inactive entries are not offered for new requirements
    expect(within(select).queryByText(/Altschein/)).toBeNull();
    await userEvent.selectOptions(select, KB);
    const min = screen.getByLabelText(
      "Montag, Zeitfenster 1, Qualifikation 1, mindestens",
    );
    await userEvent.clear(min);
    await userEvent.type(min, "3");
    await userEvent.click(screen.getByRole("button", { name: "Speichern" }));
    expect(
      await screen.findByText("Höchstens so viele wie Personen (2)."),
    ).toBeTruthy();
    await userEvent.clear(min);
    await userEvent.type(min, "2");
    await userEvent.click(screen.getByRole("button", { name: "Speichern" }));
    expect(await screen.findByText("Detail")).toBeTruthy();
    expect(body.windows).toEqual([
      {
        weekday: "mon",
        start: "07:30",
        end: "19:00",
        people: 2,
        qualifications: [{ qualificationId: KB, min: 2 }],
      },
    ]);
  });
});

describe("LocationDetailPage", () => {
  it("summarises the demand and labels the history entry", async () => {
    mockApi(
      {
        [`GET /locations/${f.G21}`]: json(200, location),
        [`GET /locations/${f.G21}/staffing`]: json(200, {
          windows: [
            {
              weekday: "mon",
              start: "07:30",
              end: "19:00",
              people: 2,
              qualifications: [
                { qualificationId: KB, min: 2 },
                { qualificationId: OLD, min: 1 },
              ],
            },
          ],
          version: 1,
          updatedAt: T,
        }),
        "GET /qualifications": json(200, catalog),
        [`GET /locations/${f.G21}/history`]: json(200, {
          entries: [
            {
              id: "01a1bb3f-0000-7000-8000-000000000099",
              action: "updated",
              actorEmail: "anke@example.org",
              occurredAt: T,
              changes: { staffing: { from: [], to: [] } },
            },
          ],
        }),
      },
      ["locations.manage", "employees.manage"],
    );
    renderRoutes(`/standorte/${f.G21}`, {
      "/standorte/:id": <LocationDetailPage />,
    });
    const list = await screen.findByRole("list", {
      name: "Qualifikationsbedarf",
    });
    await vi.waitFor(() =>
      expect(list.textContent).toBe(
        "Montag 07:30–19:00 · 2 Personen, davon 2 Kundenbereich, 1 Altschein (deaktiviert)",
      ),
    );
    expect(await screen.findByText("Besetzungsbedarf geändert")).toBeTruthy();
  });
});

const weekWith = (assignments: object[]) =>
  f.week({
    locations: [
      {
        id: f.G21,
        name: "Gebäude 21",
        openingHours: ["mon", "tue"].map((weekday) => ({
          weekday,
          start: "07:30",
          end: "19:00",
        })),
        staffingWindows: [
          {
            weekday: "tue",
            start: "08:00",
            end: "16:00",
            people: 2,
            qualifications: [{ qualificationId: KB, min: 2 }],
          },
        ],
      },
    ],
    employees: f
      .week()
      .employees.map((e) =>
        e.id === f.BEN
          ? { ...e, qualificationIds: [KB] }
          : { ...e, qualificationIds: [] },
      ),
    assignments,
    rules: [],
    qualifications: [{ id: KB, name: "Kundenbereich", active: true }],
  });

describe("SchedulePage and AssignDialog", () => {
  it("shows the gap line under the coverage", async () => {
    mockApi(
      {
        [`GET /schedule/week?start=${f.MON}`]: json(
          200,
          weekWith([
            f.asg({
              employeeId: f.BEN,
              date: "2026-11-17",
              start: "08:00",
              end: "16:00",
              shiftStart: "08:00",
              shiftEnd: "16:00",
            }),
          ]),
        ),
      },
      ["schedule.manage"],
    );
    renderRoutes(`/schichtplan?woche=${f.MON}`, {
      "/schichtplan": <SchedulePage />,
    });
    const day = (
      await screen.findAllByRole("region", { name: "Di 17.11." })
    )[0] as HTMLElement;
    expect(
      within(day).getByText("Kundenbereich 08:00–16:00: 1 fehlt"),
    ).toBeTruthy();
  });

  it("ranks the qualified person first and warns the others", async () => {
    mockApi({}, ["schedule.manage"]);
    const week = ScheduleWeek.parse(weekWith([]));
    renderRoutes("/x", {
      "/x": (
        <AssignDialog
          week={week}
          shift={{
            location: week.locations[0] as (typeof week.locations)[number],
            date: "2026-11-17",
            start: "08:00",
            end: "16:00",
          }}
          onClose={vi.fn()}
        />
      ),
    });
    const buttons = within(
      screen.getByRole("list", { name: "Mitarbeiter" }),
    ).getAllByRole("button");
    expect(buttons[0]?.textContent).toContain("Brandt, Ben");
    const anna = screen.getByRole("button", { name: /Müller, Anna/ });
    expect(anna.textContent).toContain("Kundenbereich fehlt noch (0 von 2)");
    expect((anna as HTMLButtonElement).disabled).toBe(false);
  });
});
