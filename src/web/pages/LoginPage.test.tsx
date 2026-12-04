import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "@/auth/AuthProvider";
import { session } from "@/auth/session";
import { LoginPage, RESEND_SENT } from "./LoginPage";

function renderLogin() {
  // Session already resolved, so the provider doesn't try a refresh.
  session.clear();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AuthProvider>
        <MemoryRouter>
          <LoginPage />
        </MemoryRouter>
      </AuthProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  session.reset();
});

describe("LoginPage", () => {
  it("shows German client-side validation messages without calling the API", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    renderLogin();
    await userEvent.click(screen.getByRole("button", { name: "Anmelden" }));
    expect(
      await screen.findByText("Bitte gib eine gültige E-Mail-Adresse ein."),
    ).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("maps email_not_verified to a German message", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: "email_not_verified" }), {
            status: 403,
            headers: { "Content-Type": "application/json" },
          }),
      ),
    );
    renderLogin();
    await userEvent.type(screen.getByLabelText("E-Mail"), "ada@example.org");
    await userEvent.type(
      screen.getByLabelText("Passwort"),
      "irrelevant-password",
    );
    await userEvent.click(screen.getByRole("button", { name: "Anmelden" }));
    expect(
      await screen.findByText("Bitte bestätige zuerst deine E-Mail-Adresse."),
    ).toBeTruthy();
  });
});

// story 84826ba9 — „Link erneut senden“
describe("LoginPage resend verification", () => {
  const reply = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  function stubApi(resendStatus: number) {
    const calls: { url: string; body: unknown }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url, body: init?.body && JSON.parse(String(init.body)) });
        if (url.endsWith("/auth/login"))
          return reply(403, { error: "email_not_verified" });
        if (url.endsWith("/auth/resend-verification"))
          return resendStatus === 202
            ? reply(202, { status: "sent_if_applicable" })
            : reply(resendStatus, { error: "rate_limited" });
        return reply(404, { error: "not_found" });
      }),
    );
    return calls;
  }
  async function loginUnverified(
    user: Pick<typeof userEvent, "type" | "click"> = userEvent,
  ) {
    renderLogin();
    await user.type(screen.getByLabelText("E-Mail"), "Ada@Example.org");
    await user.type(screen.getByLabelText("Passwort"), "irrelevant-password");
    await user.click(screen.getByRole("button", { name: "Anmelden" }));
    return screen.findByRole("button", { name: "Link erneut senden" });
  }

  it("is only offered after email_not_verified", () => {
    stubApi(202);
    renderLogin();
    expect(
      screen.queryByRole("button", { name: "Link erneut senden" }),
    ).toBeNull();
  });

  it("sends the entered address, shows the neutral text and locks for 60 s", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const calls = stubApi(202);
    const button = await loginUnverified(user);
    await user.click(button);
    expect(await screen.findByText(RESEND_SENT)).toBeTruthy();
    expect(calls.at(-1)).toEqual({
      url: expect.stringMatching(/\/auth\/resend-verification$/),
      body: { email: "ada@example.org" },
    });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    await act(async () => {
      vi.advanceTimersByTime(60_000);
    });
    expect((button as HTMLButtonElement).disabled).toBe(false);
  });

  it("429: asks to try later", async () => {
    stubApi(429);
    await userEvent.click(await loginUnverified());
    expect(
      await screen.findByText("Zu viele Versuche, bitte später erneut."),
    ).toBeTruthy();
  });
});
