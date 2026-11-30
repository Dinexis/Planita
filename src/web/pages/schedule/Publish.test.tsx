import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildSnapshot, ScheduleWeek } from "#shared/schedule.js";
import { session } from "@/auth/session";
import { json, mockApi, renderRoutes } from "@/test-support/api";
import * as f from "@/test-support/schedule-fixtures";
import { ScheduleHistory } from "./ScheduleHistory";
import { SchedulePage } from "./SchedulePage";

// story f06c5243 — Veröffentlichen
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-17T10:00:00+01:00"));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  session.reset();
});
const PERMS = ["schedule.manage"];
const TUE = "2026-11-17";
const ben = f.asg({
  id: "01a1bb3f-0000-7000-8000-000000000072",
  employeeId: f.BEN,
  date: TUE,
  start: "08:00",
  end: "12:00",
});
const anna = f.asg({
  id: "01a1bb3f-0000-7000-8000-000000000073",
  employeeId: f.ANNA,
  date: TUE,
  start: "09:00",
  end: "11:00",
});
const published = (assignments: object[]) => {
  const w = ScheduleWeek.parse(f.week({ assignments }));
  return {
    weekStart: f.MON,
    publishedAt: "2026-11-16T13:05:00.000Z",
    actorEmail: "anke@example.org",
    version: 1,
    snapshot: buildSnapshot(w, f.MON),
  };
};
const WEEK = `GET /schedule/week?start=${f.MON}`;
const render = () =>
  renderRoutes(`/schichtplan?woche=${f.MON}`, {
    "/schichtplan": <SchedulePage />,
  });
const tuesday = async () =>
  (
    await screen.findAllByRole("region", { name: "Di 17.11." })
  )[0] as HTMLElement;

describe("SchedulePage – publication markers", () => {
  it("no publication: status 'nicht veröffentlicht', no markers", async () => {
    mockApi({ [WEEK]: json(200, f.week({ assignments: [ben] })) }, PERMS);
    render();
    expect(await screen.findByText("nicht veröffentlicht")).toBeTruthy();
    const day = await tuesday();
    expect(within(day).queryByText(/seit Veröffentlichung/)).toBeNull();
  });

  it("marks new, time-changed, removed and shift changes; identical is unmarked", async () => {
    const snapshotWith = published([ben, anna]);
    mockApi(
      {
        [WEEK]: json(
          200,
          f.week({
            assignments: [
              // ben identical (new id) → unmarked; anna moved; carl new
              { ...ben, id: "01a1bb3f-0000-7000-8000-000000000082" },
              { ...anna, start: "10:00", end: "12:00" },
            ],
            overrides: [
              {
                id: "01a1bb3f-0000-7000-8000-000000000091",
                locationId: f.G21,
                date: TUE,
                kind: "changed",
                baseStart: "07:30",
                baseEnd: "19:00",
                start: "07:30",
                end: "19:00",
                people: 2,
                version: 1,
                updatedAt: "2026-11-08T08:00:00.000Z",
              },
            ],
            publication: snapshotWith,
          }),
        ),
      },
      PERMS,
    );
    render();
    expect(
      await screen.findByText(/am 16\.11\.2026, 14:05 \(anke@example\.org\)/),
    ).toBeTruthy();
    const day = await tuesday();
    expect(
      within(day).getByRole("button", {
        name: /Müller, Anna, 10:00–12:00 \(.*seit Veröffentlichung geändert \(vorher 09:00–11:00\)/,
      }),
    ).toBeTruthy();
    expect(
      within(day).getByRole("button", { name: "Brandt, Ben, 08:00–12:00" }),
    ).toBeTruthy();
    expect(
      within(day).getByText(
        "geändert seit Veröffentlichung (vorher 07:30–19:00, Soll 1)",
      ),
    ).toBeTruthy();
    expect(
      within(day).queryByRole("list", {
        name: "Ausgeteilt seit Veröffentlichung",
      }),
    ).toBeNull();
  });

  it("lists removed assignments struck through", async () => {
    mockApi(
      {
        [WEEK]: json(
          200,
          f.week({ assignments: [anna], publication: published([ben, anna]) }),
        ),
      },
      PERMS,
    );
    render();
    const day = await tuesday();
    const list = await within(day).findByRole("list", {
      name: "Ausgeteilt seit Veröffentlichung",
    });
    expect(list.textContent).toBe("ausgeteilt: Brandt, Ben 08:00–12:00");
  });

  it("withdraws after confirming", async () => {
    let deleted = "";
    mockApi(
      {
        [WEEK]: json(200, f.week({ publication: published([]) })),
        [`DELETE /schedule/publications/${f.MON}?version=1`]: (init) => {
          deleted = String(init.method);
          return new Response(null, { status: 204 });
        },
      },
      PERMS,
    );
    render();
    await userEvent.click(
      await screen.findByRole("button", { name: "Zurücknehmen" }),
    );
    const ask = screen.getByRole("group", {
      name: "Veröffentlichung zurücknehmen",
    });
    expect(deleted).toBe("");
    await userEvent.click(
      within(ask).getByRole("button", { name: "Ja, zurücknehmen" }),
    );
    await vi.waitFor(() => expect(deleted).toBe("DELETE"));
  });
});

describe("PublishDialog", () => {
  const LIST = `GET /schedule/publications?from=${f.MON}&weeks=9`;
  const weeks = (o: Record<string, object> = {}) => ({
    weeks: Array.from({ length: 9 }, (_, i) => {
      const d = new Date(Date.UTC(2026, 10, 16 + 7 * i))
        .toISOString()
        .slice(0, 10);
      return { start: d, publication: null, changes: [], ...(o[d] ?? {}) };
    }),
  });

  it("preselects the shown week, shows changes and sends versions", async () => {
    let body: Record<string, unknown> = {};
    mockApi(
      {
        [WEEK]: json(200, f.week()),
        [LIST]: json(
          200,
          weeks({
            [f.MON]: {
              publication: {
                publishedAt: "2026-11-16T13:05:00.000Z",
                actorEmail: null,
                version: 3,
              },
              changes: [
                "neu: Brandt, Ben · Gebäude 21 · Di 17.11. 08:00–12:00",
              ],
            },
          }),
        ),
        "POST /schedule/publications": (init) => {
          body = JSON.parse(String(init.body));
          return json(201, { weeks: [] });
        },
      },
      PERMS,
    );
    render();
    await userEvent.click(
      await screen.findByRole("button", { name: "Veröffentlichen" }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(
      await within(dialog).findByText(/veröffentlicht am .* – 1 Änderung/),
    ).toBeTruthy();
    expect(
      within(dialog).getByRole("list", { name: "Änderungen KW 47" })
        .textContent,
    ).toContain("neu: Brandt, Ben");
    await userEvent.click(within(dialog).getByLabelText(/KW 48/));
    await userEvent.click(
      within(dialog).getByRole("button", {
        name: "Veröffentlichen (2 Wochen)",
      }),
    );
    await vi.waitFor(() =>
      expect(body).toEqual({
        weeks: [
          { start: f.MON, version: 3 },
          { start: "2026-11-23", version: null },
        ],
      }),
    );
  });

  it("shows a hint on a version conflict", async () => {
    mockApi(
      {
        [WEEK]: json(200, f.week()),
        [LIST]: json(200, weeks()),
        "POST /schedule/publications": json(409, {
          error: "version_conflict",
          weeks: [f.MON],
        }),
      },
      PERMS,
    );
    render();
    await userEvent.click(
      await screen.findByRole("button", { name: "Veröffentlichen" }),
    );
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(
      await within(dialog).findByRole("button", {
        name: "Veröffentlichen (1 Woche)",
      }),
    );
    expect(
      await within(dialog).findByText(
        "Inzwischen von jemand anderem veröffentlicht – bitte prüfen.",
      ),
    ).toBeTruthy();
  });
});

describe("ScheduleHistory – publication entries", () => {
  it("labels published and withdrawn weeks", async () => {
    const entry = (id: string, action: string, changes: object) => ({
      id,
      action,
      actorEmail: "anke@example.org",
      occurredAt: "2026-11-17T09:00:00.000Z",
      changes,
      employeeName: null,
    });
    mockApi(
      {
        [`GET /schedule/history?locationId=${f.G21}&start=${f.MON}`]: json(
          200,
          {
            entries: [
              entry("01a1bb3f-0000-7000-8000-000000000095", "unpublished", {
                entry: { from: { date: f.MON, kind: "week" }, to: null },
              }),
              entry("01a1bb3f-0000-7000-8000-000000000096", "published", {
                entry: {
                  from: null,
                  to: { date: f.MON, kind: "week", changes: 3 },
                },
              }),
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
    expect(items[0]?.textContent).toContain(
      "Veröffentlichung zurückgenommen: KW 47",
    );
    expect(items[1]?.textContent).toContain(
      "veröffentlicht: KW 47 (3 Änderungen)",
    );
  });
});
