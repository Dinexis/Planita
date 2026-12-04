import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "@/auth/AuthProvider";
import { session } from "@/auth/session";
import { VerifyEmailPage } from "./VerifyEmailPage";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  session.reset();
});

// story 84826ba9 — an invalid link points to the login, where a new one can be requested
describe("VerifyEmailPage", () => {
  it("invalid link: hint with a link to the login", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: "invalid_token" }), {
            status: 400,
            headers: { "Content-Type": "application/json" },
          }),
      ),
    );
    session.clear();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <AuthProvider>
          <MemoryRouter initialEntries={["/verify-email?token=old"]}>
            <VerifyEmailPage />
          </MemoryRouter>
        </AuthProvider>
      </QueryClientProvider>,
    );
    expect(
      await screen.findByText("Link ungültig oder abgelaufen"),
    ).toBeTruthy();
    expect(
      screen.getByText(/dort kannst du einen neuen Link anfordern/),
    ).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Melde dich an" }).getAttribute("href"),
    ).toBe("/login");
  });
});
