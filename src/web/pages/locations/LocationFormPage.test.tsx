import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "@/auth/AuthProvider";
import { session } from "@/auth/session";
import { LocationFormPage } from "./LocationFormPage";

const ID = "01a1b4ea-7b22-7679-af8a-a22acdbb9201";
const base = {
  id: ID,
  name: "Gebäude 21",
  kindId: "01a23a8f-3a53-7e1a-be89-39e1de45ccde",
  kindName: "Kundenbereich",
  kindActive: true,
  openingHours: [{ weekday: "mon", start: "07:30", end: "19:00" }],
  active: true,
  version: 1,
  updatedAt: "2026-11-08T08:00:00.000Z",
};
const KU = "01a23a8f-3a53-7e1a-be89-39e1de45ccde";
const EM = "01a23a8f-3a56-7db2-bbfe-c4b3c05edcb0";
const SO = "01a23a8f-3a56-79e1-9a12-b232f9391527";
const kind = (id: string, name: string, active = true) => ({
  id,
  name,
  active,
  version: 1,
  updatedAt: "2026-11-08T08:00:00.000Z",
});
let kinds = [
  kind(EM, "Empfang"),
  kind(KU, "Kundenbereich"),
  kind(SO, "Sonstiges", false),
];
const res = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

function mockApi(handlers: Record<string, () => Response>) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      const key = `${init.method ?? "GET"} ${url}`;
      if (key === "GET /me") {
        return res(200, {
          id: "01a1b4ea-7b22-7679-af8a-a22acdbb9001",
          email: "anke@example.org",
          permissions: ["locations.manage"],
        });
      }
      const handler =
        handlers[key] ??
        (key === "GET /location-kinds"
          ? () => res(200, { items: kinds })
          : undefined);
      if (!handler) throw new Error(`unexpected ${key}`);
      return handler();
    }),
  );
}

function renderAt(path: string) {
  session.setToken("token");
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <AuthProvider>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/standorte/neu" element={<LocationFormPage />} />
            <Route
              path="/standorte/:id/bearbeiten"
              element={<LocationFormPage />}
            />
            <Route path="/standorte/:id" element={<p>Detailseite</p>} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  kinds = [
    kind(EM, "Empfang"),
    kind(KU, "Kundenbereich"),
    kind(SO, "Sonstiges", false),
  ];
  cleanup();
  vi.unstubAllGlobals();
  session.reset();
});

describe("LocationFormPage", () => {
  it("shows a field error when the name is taken", async () => {
    mockApi({ "POST /locations": () => res(409, { error: "name_taken" }) });
    renderAt("/standorte/neu");
    await userEvent.type(await screen.findByLabelText("Name"), "Gebäude 21");
    await screen.findByRole("option", { name: "Empfang" });
    await userEvent.selectOptions(screen.getByLabelText("Art"), EM);
    await userEvent.click(screen.getByRole("button", { name: "Speichern" }));
    expect(await screen.findByText("Diesen Namen gibt es schon.")).toBeTruthy();
  });

  it("offers only active kinds, starts without a choice and requires one (05fb7b20)", async () => {
    mockApi({});
    renderAt("/standorte/neu");
    await screen.findByRole("option", { name: "Empfang" });
    const select = screen.getByLabelText("Art") as HTMLSelectElement;
    expect(select.value).toBe("");
    expect([...select.options].map((o) => o.textContent)).toEqual([
      "Bitte wählen",
      "Empfang",
      "Kundenbereich",
    ]);
    await userEvent.type(screen.getByLabelText("Name"), "Gebäude 9");
    await userEvent.click(screen.getByRole("button", { name: "Speichern" }));
    expect(await screen.findByText("Bitte eine Art auswählen.")).toBeTruthy();
  });

  it("keeps a hidden kind of the location selectable, marked (05fb7b20)", async () => {
    mockApi({
      [`GET /locations/${ID}`]: () =>
        res(200, {
          ...base,
          kindId: SO,
          kindName: "Sonstiges",
          kindActive: false,
        }),
    });
    renderAt(`/standorte/${ID}/bearbeiten`);
    await screen.findByDisplayValue("Gebäude 21");
    const select = screen.getByLabelText("Art") as HTMLSelectElement;
    expect(select.value).toBe(SO);
    expect(
      screen.getByRole("option", { name: "Sonstiges (deaktiviert)" }),
    ).toBeTruthy();
  });

  it("shows the server's kind error at the field (05fb7b20)", async () => {
    mockApi({
      "POST /locations": () =>
        res(400, {
          error: "validation_failed",
          issues: [
            { field: "kindId", message: "Diese Art gibt es nicht (mehr)." },
          ],
        }),
    });
    renderAt("/standorte/neu");
    await userEvent.type(await screen.findByLabelText("Name"), "Gebäude 9");
    await screen.findByRole("option", { name: "Empfang" });
    await userEvent.selectOptions(screen.getByLabelText("Art"), EM);
    await userEvent.click(screen.getByRole("button", { name: "Speichern" }));
    expect(
      await screen.findByText("Diese Art gibt es nicht (mehr)."),
    ).toBeTruthy();
  });

  it("on version conflict shows the alert and loads the current state on request", async () => {
    mockApi({
      [`GET /locations/${ID}`]: () => res(200, base),
      [`PUT /locations/${ID}`]: () =>
        res(409, {
          error: "version_conflict",
          current: { ...base, name: "Geb. 21 (neu)", version: 2 },
        }),
    });
    renderAt(`/standorte/${ID}/bearbeiten`);
    const name = (await screen.findByDisplayValue(
      "Gebäude 21",
    )) as HTMLInputElement;
    await userEvent.clear(name);
    await userEvent.type(name, "Meine Änderung");
    await userEvent.click(screen.getByRole("button", { name: "Speichern" }));
    expect(
      await screen.findByText(
        "Der Standort wurde inzwischen von jemand anderem geändert",
      ),
    ).toBeTruthy();
    // own input is kept until the user explicitly loads the current state
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe(
      "Meine Änderung",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Aktuellen Stand laden" }),
    );
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe(
      "Geb. 21 (neu)",
    );
  });
});
