import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { session } from "@/auth/session";
import { json, mockApi, renderRoutes } from "@/test-support/api";
import * as f from "@/test-support/employee-fixtures";
import { EmployeeDetailPage } from "./EmployeeDetailPage";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  session.reset();
});

function setup(
  employee: object,
  history: object[] = [],
  extra: Record<string, Response | ((init: RequestInit) => Response)> = {},
  permissions?: string[],
) {
  mockApi(
    {
      ...extra,
      [`GET /employees/${f.ANNA}`]: json(200, employee),
      [`GET /employees/${f.ANNA}/history`]: json(200, { entries: history }),
      "GET /contract-types": json(200, f.contractTypes),
      "GET /qualifications": json(200, f.qualifications),
      "GET /system-accesses": json(200, f.systems),
      ...(permissions?.includes("locations.manage") === false
        ? {}
        : { "GET /locations?includeInactive=true": json(200, f.locations) }),
      "GET /locations": json(200, f.locations),
    },
    permissions,
  );
  renderRoutes(`/mitarbeiter/${f.ANNA}`, {
    "/mitarbeiter/:id": <EmployeeDetailPage />,
  });
}

describe("EmployeeDetailPage – Planungsassistenz (49452a82)", () => {
  it("shows the locations of the profile without asking for inactive ones", async () => {
    setup(
      { ...f.anna, locationMode: "all_except_blocked" },
      [],
      {
        [`GET /employees/${f.ANNA}/availability`]: json(200, {
          absences: [],
          rules: [],
        }),
      },
      ["availability.manage", "schedule.read"],
    );
    expect(await screen.findByText("Gebäude 5")).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Bearbeiten/ })).toBeNull();
  });
});

describe("EmployeeDetailPage (dc6c6578)", () => {
  it("shows a missing mobile number and the mode with releases", async () => {
    setup(
      {
        ...f.anna,
        mobile: null,
        locationMode: "only_selected",
        locations: [
          {
            locationId: f.G21,
            trained: true,
            preference: "preferred",
            released: true,
          },
        ],
      },
      [
        {
          id: "01a1bb3f-0000-7000-8000-000000000099",
          action: "updated",
          actor: "planerin@example.org",
          at: "2026-11-17T09:00:00.000Z",
          changes: {
            locationMode: {
              from: "all_except_blocked",
              to: "only_selected",
            },
          },
        },
      ],
    );
    const profile = (await screen.findByText("Handynummer")).parentElement;
    expect(profile?.textContent).toContain("–");
    expect(
      screen.getByText("nur an ausgewählten Standorten", { exact: false }),
    ).toBeTruthy();
    const g21 = screen.getByText("Gebäude 21").closest("li") as HTMLElement;
    expect(within(g21).getByText("freigegeben")).toBeTruthy();
    expect(within(g21).getByText("bevorzugt")).toBeTruthy();
    const g5 = screen.getByText("Gebäude 5").closest("li") as HTMLElement;
    expect(within(g5).getByText("nicht freigegeben")).toBeTruthy();
  });

  it("keeps the old view for all_except_blocked", async () => {
    setup(f.anna);
    expect(
      await screen.findByText("an allen Standorten außer gesperrten", {
        exact: false,
      }),
    ).toBeTruthy();
    expect(screen.queryByText("nicht freigegeben")).toBeNull();
  });
});

describe("EmployeeDetailPage — Regeln (040cdd74)", () => {
  it("shows the rule and its history entry", async () => {
    setup({ ...f.anna, requiresPartner: true }, [
      {
        id: "01a1bb3f-0000-7000-8000-000000000098",
        action: "updated",
        actorEmail: "planerin@example.org",
        occurredAt: "2026-11-17T09:00:00.000Z",
        changes: { requiresPartner: { from: false, to: true } },
      },
    ]);
    expect(
      await screen.findByText(
        "nur in Doppelbesetzung – nie allein am Standort",
      ),
    ).toBeTruthy();
    expect(
      await screen.findByText("Nur in Doppelbesetzung: nein → ja"),
    ).toBeTruthy();
  });

  it("shows 'keine' without the rule", async () => {
    setup(f.anna);
    expect(await screen.findByText("keine")).toBeTruthy();
  });

  it("deactivation lists who would be left alone", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-17T10:00:00+01:00"));
    try {
      setup(
        f.anna,
        [],
        {
          [`POST /employees/${f.ANNA}/deactivate`]: json(409, {
            error: "has_assignments",
            count: 2,
          }),
          [`GET /schedule/alone-impact?employeeId=${f.ANNA}&from=2026-11-18&to=last`]:
            json(200, {
              entries: [
                {
                  employeeId: "01a1bb3f-0000-7000-8000-000000000042",
                  employeeName: "Ben Brandt",
                  locationId: f.G21,
                  locationName: "Gebäude 21",
                  date: "2026-11-18",
                  start: "08:00",
                  end: "12:00",
                },
              ],
            }),
        },
        ["employees.manage", "schedule.manage"],
      );
      await userEvent.click(
        await screen.findByRole("button", { name: "Deaktivieren" }),
      );
      await userEvent.click(
        screen.getByRole("button", { name: "Ja, deaktivieren" }),
      );
      const confirm = await screen.findByRole("group", {
        name: "Einteilungen entfernen",
      });
      expect(
        (await within(confirm).findByRole("list", { name: "Wäre dann allein" }))
          .textContent,
      ).toContain(
        "Ben Brandt wäre dann allein: Gebäude 21 Mi 18.11. 08:00–12:00",
      );
    } finally {
      vi.useRealTimers();
    }
  });
});
