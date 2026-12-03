import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { session } from "@/auth/session";
import { json, mockApi, renderRoutes } from "@/test-support/api";
import { LocationKindsPage } from "./LocationKindsPage";

// story 05fb7b20 — Standort-Arten pflegen
const T = "2026-11-08T08:00:00.000Z";
const KU = "01a23a8f-3a53-7e1a-be89-39e1de45ccde";
const SO = "01a23a8f-3a56-79e1-9a12-b232f9391527";
const kinds = {
  items: [
    { id: KU, name: "Kundenbereich", active: true, version: 1, updatedAt: T },
    { id: SO, name: "Sonstiges", active: false, version: 2, updatedAt: T },
  ],
};
const history = {
  entries: [
    {
      id: "01a23a8f-0000-7000-8000-000000000001",
      entityId: SO,
      action: "deactivated",
      changes: { active: { from: true, to: false } },
      actorEmail: "anke@example.org",
      occurredAt: T,
    },
    {
      id: "01a23a8f-0000-7000-8000-000000000002",
      entityId: KU,
      action: "updated",
      changes: { name: { from: "Kunden", to: "Kundenbereich" } },
      actorEmail: null,
      occurredAt: T,
    },
  ],
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  session.reset();
});

const render = () =>
  renderRoutes("/standorte/arten", {
    "/standorte/arten": <LocationKindsPage />,
  });

describe("LocationKindsPage", () => {
  it("lists active kinds, hidden ones on demand, and the history", async () => {
    mockApi({
      "GET /location-kinds": json(200, kinds),
      "GET /location-kinds/history": json(200, history),
    });
    render();
    expect(await screen.findByText("Kundenbereich")).toBeTruthy();
    const list = await screen.findByRole("list", {
      name: "Verlauf der Standort-Arten",
    });
    expect(within(list).getByText("ausgeblendet: Sonstiges")).toBeTruthy();
    expect(
      within(list).getByText("umbenannt: Kunden → Kundenbereich"),
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Sonstiges einblenden" }),
    ).toBeNull();
    await userEvent.click(screen.getByLabelText("Deaktivierte anzeigen"));
    expect(
      screen.getByRole("button", { name: "Sonstiges einblenden" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Kundenbereich ausblenden" }),
    ).toBeTruthy();
  });

  it("explains that the last active kind cannot be hidden", async () => {
    mockApi({
      "GET /location-kinds": json(200, kinds),
      "GET /location-kinds/history": json(200, { entries: [] }),
      [`POST /location-kinds/${KU}/deactivate`]: json(409, {
        error: "last_active_kind",
      }),
    });
    render();
    await userEvent.click(
      await screen.findByRole("button", { name: "Kundenbereich ausblenden" }),
    );
    expect(
      await screen.findByText(/Die letzte aktive Art kann nicht ausgeblendet/),
    ).toBeTruthy();
  });

  it("reports a duplicate name at the field", async () => {
    mockApi({
      "GET /location-kinds": json(200, kinds),
      "GET /location-kinds/history": json(200, { entries: [] }),
      "POST /location-kinds": json(409, { error: "name_taken" }),
    });
    render();
    await userEvent.type(await screen.findByLabelText("Neue Art"), "sonstiges");
    await userEvent.click(screen.getByRole("button", { name: "Hinzufügen" }));
    expect(
      await screen.findByText("Diesen Namen gibt es in der Liste schon."),
    ).toBeTruthy();
  });

  it("without locations.manage: no list, only a hint", async () => {
    mockApi({}, ["schedule.read"]);
    render();
    expect(
      await screen.findByText(
        "Dir fehlt das Recht, Standort-Arten zu pflegen.",
      ),
    ).toBeTruthy();
  });
});
