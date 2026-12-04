import { pino } from "pino";
import { describe, expect, it, vi } from "vitest";
import { createMailer, missingMailVariables } from "./create-mailer.js";
import { ProviderMailer, RESEND_ENDPOINT } from "./provider-mailer.js";

// story 84826ba9 — provider request shape, logging, mailer choice
const CONFIG = {
  provider: "resend" as const,
  apiKey: "re_test_key",
  from: "noreply@mail.test",
  fromName: "Schichtplaner",
};
const MAIL = {
  to: "ada@example.org",
  subject: "Bitte bestätige deine E-Mail-Adresse",
  text: "Link: https://app.test/verify-email?token=secret-token",
  html: "<p>html</p>",
  link: "https://app.test/verify-email?token=secret-token",
};

function capture() {
  const lines: string[] = [];
  const logger = pino(
    { level: "debug" },
    { write: (l: string) => lines.push(l) },
  );
  return { logger, lines };
}
const NO_WAIT = { attempts: 4, delaysMs: [0, 0, 0] };

describe("ProviderMailer", () => {
  it("posts the Resend request and resolves before delivery is done", async () => {
    const { logger } = capture();
    let release: (r: Response) => void = () => {};
    const fetchFn = vi.fn(() => new Promise<Response>((r) => (release = r)));
    const mailer = new ProviderMailer(CONFIG, logger, fetchFn, NO_WAIT);
    await mailer.send(MAIL); // queued, the request still hangs
    expect(fetchFn).toHaveBeenCalledOnce();
    const [url, init] = fetchFn.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe(RESEND_ENDPOINT);
    expect(init.method).toBe("POST");
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer re_test_key");
    expect(headers["Idempotency-Key"]).toMatch(/^[0-9a-f-]{36}$/);
    expect(JSON.parse(String(init.body))).toEqual({
      from: "Schichtplaner <noreply@mail.test>",
      to: ["ada@example.org"],
      subject: MAIL.subject,
      text: MAIL.text,
      html: MAIL.html,
    });
    release(new Response("{}", { status: 200 }));
    await mailer.idle();
  });

  it("retries 5xx, 429 and network errors with the same idempotency key", async () => {
    const { logger } = capture();
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("", { status: 503 }))
      .mockRejectedValueOnce(new Error("socket hang up"))
      .mockResolvedValueOnce(new Response("", { status: 429 }))
      .mockResolvedValueOnce(new Response("{}", { status: 200 }));
    const mailer = new ProviderMailer(CONFIG, logger, fetchFn, NO_WAIT);
    await mailer.send(MAIL);
    await mailer.idle();
    expect(fetchFn).toHaveBeenCalledTimes(4);
    const keys = fetchFn.mock.calls.map(
      ([, init]) =>
        (init?.headers as Record<string, string> | undefined)?.[
          "Idempotency-Key"
        ],
    );
    expect(new Set(keys).size).toBe(1);
  });

  it("does not retry other 4xx and logs the final failure without personal data", async () => {
    const { logger, lines } = capture();
    const fetchFn = vi.fn(async () => new Response("", { status: 422 }));
    const mailer = new ProviderMailer(CONFIG, logger, fetchFn, NO_WAIT);
    await mailer.send(MAIL);
    await mailer.idle();
    expect(fetchFn).toHaveBeenCalledOnce();
    const failed = lines
      .map((l) => JSON.parse(l))
      .find((l) => l.msg === "mail delivery failed");
    expect(failed).toMatchObject({
      provider: "resend",
      attempts: 1,
      level: 50,
    });
    const all = lines.join("\n");
    expect(all).not.toContain("ada@example.org");
    expect(all).not.toContain("secret-token");
    expect(all).not.toContain("re_test_key");
  });

  it("gives up after 4 attempts", async () => {
    const { logger, lines } = capture();
    const fetchFn = vi.fn(async () => new Response("", { status: 500 }));
    const mailer = new ProviderMailer(CONFIG, logger, fetchFn, NO_WAIT);
    await mailer.send(MAIL);
    await mailer.idle();
    expect(fetchFn).toHaveBeenCalledTimes(4);
    expect(lines.some((l) => l.includes('"attempts":4'))).toBe(true);
  });
});

describe("createMailer", () => {
  const { logger } = capture();
  const full = {
    MAIL_PROVIDER: "resend" as const,
    MAIL_API_KEY: "re_test_key",
    MAIL_FROM: "noreply@mail.test",
    MAIL_FROM_NAME: "Schichtplaner",
  };

  it("uses the provider when everything is set", () => {
    const { mailer, missing } = createMailer(full, logger);
    expect(mailer.kind).toBe("provider");
    expect(missing).toEqual([]);
  });

  it("falls back to the console mailer and names what is missing", () => {
    const { mailer, missing } = createMailer(
      { ...full, MAIL_API_KEY: undefined, MAIL_FROM: undefined },
      logger,
    );
    expect(mailer.kind).toBe("console");
    expect(missing).toEqual(["MAIL_API_KEY", "MAIL_FROM"]);
    expect(missingMailVariables({ MAIL_FROM_NAME: "Schichtplaner" })).toEqual([
      "MAIL_PROVIDER",
      "MAIL_API_KEY",
      "MAIL_FROM",
    ]);
  });
});
