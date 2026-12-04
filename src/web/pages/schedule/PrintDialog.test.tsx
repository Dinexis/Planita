import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { session } from "@/auth/session";
import { json, mockApi, renderRoutes } from "@/test-support/api";
import * as f from "@/test-support/schedule-fixtures";
import { SchedulePage } from "./SchedulePage";

// story 1dbc152e — Drucken / PDF: button and dialog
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
const WEEK = `GET /schedule/week?start=${f.MON}`;
const NEXT = "2026-11-23";
const pubs = (from: string, published: boolean[]) =>
  json(200, {
    weeks: published.map((p, i) => ({
      start: i === 0 ? from : NEXT,
      publication: p
        ? {
            publishedAt: "2026-11-16T13:05:00.000Z",
            actorEmail: "anke@example.org",
            version: 1,
          }
        : null,
      changes: [],
    })),
  });
const render = () =>
  renderRoutes(`/schichtplan?woche=${f.MON}`, {
    "/schichtplan": <SchedulePage />,
    "/schichtplan/aushang": <p>Aushang geöffnet</p>,
  });

describe("„Drucken / PDF“ button", () => {
  it("is there for schedule.manage", async () => {
    mockApi({ [WEEK]: json(200, f.week()) }, ["schedule.manage"]);
    render();
    expect(
      await screen.findByRole("button", { name: "Drucken / PDF" }),
    ).toBeTruthy();
  });

  it("is not there for the Planungsassistenz (schedule.read)", async () => {
    mockApi({ [WEEK]: json(200, f.week()) }, [
      "schedule.read",
      "availability.manage",
    ]);
    render();
    await screen.findAllByRole("region", { name: "Di 17.11." });
    expect(screen.queryByRole("button", { name: "Drucken / PDF" })).toBeNull();
  });
});

describe("PrintDialog", () => {
  it("lists the chosen weeks with their status and opens the print view", async () => {
    mockApi(
      {
        [WEEK]: json(200, f.week()),
        [`GET /schedule/publications?from=${f.MON}&weeks=1`]: pubs(f.MON, [
          true,
        ]),
        [`GET /schedule/publications?from=${f.MON}&weeks=2`]: pubs(f.MON, [
          true,
          false,
        ]),
      },
      ["schedule.manage"],
    );
    render();
    await userEvent.click(
      await screen.findByRole("button", { name: "Drucken / PDF" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Drucken / PDF" });
    expect(
      (within(dialog).getByLabelText("Von Woche") as HTMLSelectElement).value,
    ).toBe(f.MON);
    await userEvent.selectOptions(
      within(dialog).getByLabelText("Anzahl Wochen"),
      "2",
    );
    const list = await within(dialog).findByRole("list", {
      name: "Gewählte Wochen",
    });
    await within(list).findByText("KW 48 · 23.11.–29.11.");
    expect(within(list).getByText("KW 47 · 16.11.–22.11.")).toBeTruthy();
    expect(within(list).getByText(/^veröffentlicht am/)).toBeTruthy();
    expect(within(list).getByText("nicht veröffentlicht")).toBeTruthy();
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Druckansicht öffnen" }),
    );
    expect(await screen.findByText("Aushang geöffnet")).toBeTruthy();
  });

  it("nothing published: hint, button disabled", async () => {
    mockApi(
      {
        [WEEK]: json(200, f.week()),
        [`GET /schedule/publications?from=${f.MON}&weeks=1`]: pubs(f.MON, [
          false,
        ]),
      },
      ["schedule.manage"],
    );
    render();
    await userEvent.click(
      await screen.findByRole("button", { name: "Drucken / PDF" }),
    );
    expect(
      await screen.findByText(
        "In diesem Zeitraum ist keine Woche veröffentlicht. Es gibt nichts zu drucken.",
      ),
    ).toBeTruthy();
    expect(
      (
        screen.getByRole("button", {
          name: "Druckansicht öffnen",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });
});
