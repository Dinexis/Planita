import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { session } from "@/auth/session";
import { json, mockApi, renderRoutes } from "@/test-support/api";
import { PrintPage } from "./PrintPage";

// story 1dbc152e — Aushang drucken: the print view
const L1 = "01a1bb3f-0000-7000-8000-000000000031";
const L2 = "01a1bb3f-0000-7000-8000-000000000032";
const MON = "2026-12-07";
const PRINT = `GET /schedule/print?from=${MON}&weeks=3`;
const plan = {
  weeks: [
    {
      start: MON,
      isoWeek: 50,
      published: true,
      publishedAt: "2026-12-03T09:12:00.000Z",
      locations: [
        { id: L2, name: "Empfang", days: [] },
        {
          id: L1,
          name: "Gebäude 21",
          days: [
            {
              date: MON,
              closed: null,
              shifts: [
                { start: "07:30", end: "12:00" },
                { start: "12:00", end: "19:00" },
              ],
              assignments: [
                { name: "Müller, Anna", start: "08:00", end: "12:00" },
                { name: "Brandt, Ben", start: "12:00", end: "16:00" },
              ],
            },
            {
              date: "2026-12-10",
              closed: { reason: "Weihnachten" },
              shifts: [],
              assignments: [],
            },
            {
              date: "2026-12-11",
              closed: { reason: null },
              shifts: [],
              assignments: [],
            },
          ],
        },
      ],
    },
    {
      start: "2026-12-14",
      isoWeek: 51,
      published: false,
      publishedAt: null,
      locations: [],
    },
    {
      start: "2026-12-21",
      isoWeek: 52,
      published: true,
      publishedAt: "2026-12-03T09:12:00.000Z",
      locations: [{ id: L1, name: "Gebäude 21", days: [] }],
    },
  ],
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  session.reset();
});
const render = (q = `from=2026-12-09&weeks=3`) =>
  renderRoutes(`/schichtplan/aushang?${q}`, {
    "/schichtplan/aushang": <PrintPage />,
  });

describe("PrintPage", () => {
  it("one sheet per published week × location, with header and days", async () => {
    mockApi({ [PRINT]: json(200, plan) }, ["schedule.manage"]);
    render(); // a Wednesday → its Monday
    const sheets = await screen.findAllByRole("region");
    expect(sheets.map((s) => s.getAttribute("aria-label"))).toEqual([
      "Empfang · KW 50",
      "Gebäude 21 · KW 50",
      "Gebäude 21 · KW 52",
    ]);
    const g21 = sheets[1] as HTMLElement;
    expect(
      within(g21).getByRole("heading", { name: "Gebäude 21" }),
    ).toBeTruthy();
    expect(within(g21).getByText("KW 50 · 07.12.–13.12.2026")).toBeTruthy();
    expect(within(g21).getByText("Veröffentlicht am 03.12.2026")).toBeTruthy();
    expect(within(g21).getByText("07:30–12:00 · 12:00–19:00")).toBeTruthy();
    expect(within(g21).getByText("Müller, Anna")).toBeTruthy();
    expect(within(g21).getByText("geschlossen (Weihnachten)")).toBeTruthy();
    expect(within(g21).getByText("geschlossen")).toBeTruthy();
    expect(
      within(sheets[0] as HTMLElement).getByText(
        "Keine Einteilungen in dieser Woche.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText("Nicht enthalten: KW 51 (nicht veröffentlicht)"),
    ).toBeTruthy();
  });

  it("the toolbar button opens the print dialog", async () => {
    mockApi({ [PRINT]: json(200, plan) }, ["schedule.manage"]);
    const print = vi.spyOn(window, "print").mockImplementation(() => {});
    render();
    await userEvent.click(
      await screen.findByRole("button", {
        name: "Drucken / als PDF speichern",
      }),
    );
    expect(print).toHaveBeenCalledOnce();
    expect(screen.getByText(/Als PDF speichern/)).toBeTruthy();
  });

  it("nothing published: a hint and no print button", async () => {
    mockApi(
      {
        [`GET /schedule/print?from=${MON}&weeks=1`]: json(200, {
          weeks: [{ ...plan.weeks[1], start: MON }],
        }),
      },
      ["schedule.manage"],
    );
    render(`from=${MON}&weeks=1`);
    expect(
      await screen.findByText(
        "In diesem Zeitraum ist keine Woche veröffentlicht. Es gibt nichts zu drucken.",
      ),
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Drucken / als PDF speichern" }),
    ).toBeNull();
  });

  it("without schedule.manage: no-permission text", async () => {
    mockApi({}, ["schedule.read"]);
    render();
    expect(
      await screen.findByText(
        "Dir fehlt das Recht, den Schichtplan zu drucken.",
      ),
    ).toBeTruthy();
  });

  it("an error offers a retry", async () => {
    mockApi({ [PRINT]: json(500, { error: "internal_error" }) }, [
      "schedule.manage",
    ]);
    render();
    expect(
      await screen.findByRole("button", { name: "Erneut versuchen" }),
    ).toBeTruthy();
  });
});
