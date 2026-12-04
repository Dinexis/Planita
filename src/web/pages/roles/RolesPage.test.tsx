import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { session } from "@/auth/session";
import { HomePage } from "@/pages/HomePage";
import { json, mockApi, renderRoutes } from "@/test-support/api";
import { RolesPage } from "./RolesPage";

// story 4656b5b9 — Planerin vergibt Rollen selbst in der App
const T = "2026-12-04T08:00:00.000Z";
const PLANNER = "01a1ba61-3987-7335-b191-45b842820e6d";
const ASSIST = "01a23a57-3173-76c0-bc0c-3ef5534f3014";
const ANKE = "01a1b4ea-7b22-7679-af8a-a22acdbb9001";
const BEN = "01a1b4ea-7b22-7679-af8a-a22acdbb9002";
const GONE = "01a1b4ea-7b22-7679-af8a-a22acdbb9009";
const MANAGE = ["roles.manage"];

const list = (benRoles: string[] = [], benVersion = 1) => ({
  roles: [
    { id: PLANNER, key: "planner", name: "Planerin", managesRoles: true },
    {
      id: ASSIST,
      key: "planning_assistant",
      name: "Planungsassistenz",
      managesRoles: false,
    },
  ],
  users: [
    { id: ANKE, email: "anke@example.org", roleIds: [PLANNER], version: 1 },
    {
      id: BEN,
      email: "ben@example.org",
      roleIds: benRoles,
      version: benVersion,
    },
  ],
});
const history = {
  entries: [
    {
      id: "01a2402c-0000-7000-8000-000000000001",
      entityId: BEN,
      action: "role_granted",
      changes: { role: { from: null, to: "Planungsassistenz" } },
      actorEmail: "anke@example.org",
      occurredAt: T,
    },
    {
      id: "01a2402c-0000-7000-8000-000000000002",
      entityId: GONE,
      action: "role_revoked",
      changes: { role: { from: "Planerin", to: null } },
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

const render = () => renderRoutes("/rollen", { "/rollen": <RolesPage /> });

describe("RolesPage", () => {
  it("shows email and one box per assignable role — no „Mitglied“", async () => {
    mockApi(
      {
        "GET /roles/users": json(200, list()),
        "GET /roles/history": json(200, history),
      },
      MANAGE,
    );
    render();
    expect(await screen.findByText("ben@example.org")).toBeTruthy();
    expect(
      screen.getAllByRole("columnheader").map((h) => h.textContent),
    ).toEqual(["E-Mail", "Planerin", "Planungsassistenz"]);
    expect(screen.queryByText(/Mitglied/)).toBeNull();
    const box = screen.getByLabelText(
      "Planerin für anke@example.org",
    ) as HTMLInputElement;
    expect(box.checked).toBe(true);
  });

  it("ticking a box sends the full set and the row's version", async () => {
    let body: unknown;
    const fetch = mockApi(
      {
        "GET /roles/users": json(200, list([PLANNER], 4)),
        "GET /roles/history": json(200, { entries: [] }),
        [`PUT /roles/users/${BEN}`]: (init) => {
          body = JSON.parse(String(init.body));
          return json(200, {
            id: BEN,
            email: "ben@example.org",
            roleIds: [PLANNER, ASSIST],
            version: 5,
          });
        },
      },
      MANAGE,
    );
    render();
    await userEvent.click(
      await screen.findByLabelText("Planungsassistenz für ben@example.org"),
    );
    expect(body).toEqual({ roleIds: [PLANNER, ASSIST], version: 4 });
    expect(
      await screen.findByText(
        "Rollen von ben@example.org gespeichert. Wirkt spätestens in 15 Minuten.",
      ),
    ).toBeTruthy();
    expect(fetch).toHaveBeenCalled();
  });

  it("a conflict shows a hint and the current state, nothing overwritten", async () => {
    mockApi(
      {
        "GET /roles/users": json(200, list()),
        "GET /roles/history": json(200, { entries: [] }),
        [`PUT /roles/users/${BEN}`]: json(409, {
          error: "version_conflict",
          current: {
            id: BEN,
            email: "ben@example.org",
            roleIds: [PLANNER],
            version: 2,
          },
        }),
      },
      MANAGE,
    );
    render();
    await userEvent.click(
      await screen.findByLabelText("Planungsassistenz für ben@example.org"),
    );
    expect(
      await screen.findByText(/Jemand anderes hat die Rollen dieser Person/),
    ).toBeTruthy();
    expect(
      (
        screen.getByLabelText(
          "Planerin für ben@example.org",
        ) as HTMLInputElement
      ).checked,
    ).toBe(true);
    expect(
      (
        screen.getByLabelText(
          "Planungsassistenz für ben@example.org",
        ) as HTMLInputElement
      ).checked,
    ).toBe(false);
  });

  it("the only holder's planner box is locked; the API's refusal is explained", async () => {
    mockApi(
      {
        "GET /roles/users": json(200, list([PLANNER])),
        "GET /roles/history": json(200, { entries: [] }),
        [`PUT /roles/users/${BEN}`]: json(409, {
          error: "last_role_manager",
          current: {
            id: BEN,
            email: "ben@example.org",
            roleIds: [PLANNER],
            version: 1,
          },
        }),
      },
      MANAGE,
    );
    render();
    // two holders: nothing locked
    const ben = (await screen.findByLabelText(
      "Planerin für ben@example.org",
    )) as HTMLInputElement;
    expect(ben.disabled).toBe(false);
    await userEvent.click(ben);
    expect(
      await screen.findByText(/Mindestens eine Person muss Rollen vergeben/),
    ).toBeTruthy();
    expect(ben.checked).toBe(true);
  });

  it("locks the box of the only holder", async () => {
    mockApi(
      {
        "GET /roles/users": json(200, list()),
        "GET /roles/history": json(200, { entries: [] }),
      },
      MANAGE,
    );
    render();
    const anke = (await screen.findByLabelText(
      "Planerin für anke@example.org",
    )) as HTMLInputElement;
    expect(anke.disabled).toBe(true);
    expect(
      screen.getByText(/anke@example.org ist die einzige Person/),
    ).toBeTruthy();
    expect(
      (
        screen.getByLabelText(
          "Planerin für ben@example.org",
        ) as HTMLInputElement
      ).disabled,
    ).toBe(false);
  });

  it("history lines name the person, the role and who changed it", async () => {
    mockApi(
      {
        "GET /roles/users": json(200, list([ASSIST])),
        "GET /roles/history": json(200, history),
      },
      MANAGE,
    );
    render();
    await userEvent.click(await screen.findByText("Änderungsverlauf"));
    const lines = await screen.findByRole("list", {
      name: "Verlauf der Rollen",
    });
    expect(
      within(lines).getByText(
        "ben@example.org: Rolle gegeben: Planungsassistenz",
      ),
    ).toBeTruthy();
    expect(
      within(lines).getByText("gelöschtes Konto: Rolle entzogen: Planerin"),
    ).toBeTruthy();
    expect(within(lines).getByText(/anke@example.org$/)).toBeTruthy();
    expect(within(lines).getByText(/Betrieb$/)).toBeTruthy();
  });

  it("without roles.manage: a hint, no list", async () => {
    mockApi({}, ["locations.manage"]);
    render();
    expect(
      await screen.findByText("Dir fehlt das Recht, Rollen zu vergeben."),
    ).toBeTruthy();
  });
});

describe("HomePage link „Rollen verwalten“", () => {
  const health = json(200, {
    status: "ok",
    version: "1",
    commit: "abc",
    database: "ok",
  });
  const renderHome = () => renderRoutes("/", { "/": <HomePage /> });

  it("is shown with roles.manage", async () => {
    mockApi({ "GET /health": health }, MANAGE);
    renderHome();
    const link = await screen.findByRole("link", { name: "Rollen verwalten" });
    expect(link.getAttribute("href")).toBe("/rollen");
  });

  it("is hidden without it", async () => {
    mockApi({ "GET /health": health }, ["locations.manage"]);
    renderHome();
    expect(await screen.findByText("anke@example.org")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Rollen verwalten" })).toBeNull();
  });
});
