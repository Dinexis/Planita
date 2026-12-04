import type { Logger } from "pino";
import { v7 as uuidv7 } from "uuid";
import type { Mail, Mailer } from "./mailer.js";
import {
  type AttemptOutcome,
  DEFAULT_RETRY,
  deliverWithRetry,
  isRetryableStatus,
  type RetryOptions,
} from "./retry.js";

export const RESEND_ENDPOINT = "https://api.resend.com/emails";
const TIMEOUT_MS = 10_000;

export type ProviderConfig = {
  provider: "resend";
  apiKey: string;
  from: string;
  fromName: string;
};

/**
 * Sends through the provider's HTTP API (story 84826ba9, Resend).
 * Logs only provider, attempt and status — never recipient, link or key (ADR-013).
 */
export class ProviderMailer implements Mailer {
  readonly kind = "provider" as const;
  private readonly pending = new Set<Promise<unknown>>();

  constructor(
    private readonly config: ProviderConfig,
    private readonly logger: Logger,
    private readonly fetchFn: typeof fetch = fetch,
    private readonly retry: RetryOptions = DEFAULT_RETRY,
  ) {}

  async send(mail: Mail): Promise<void> {
    const body = JSON.stringify({
      from: `${this.config.fromName} <${this.config.from}>`,
      to: [mail.to],
      subject: mail.subject,
      text: mail.text,
      ...(mail.html ? { html: mail.html } : {}),
    });
    // Same key on every retry: the provider drops duplicates.
    const idempotencyKey = uuidv7();
    const delivery = deliverWithRetry(
      (attempt) => this.attempt(body, idempotencyKey, attempt),
      this.retry,
    )
      .then(({ delivered, attempts }) => {
        if (!delivered)
          this.logger.error(
            { provider: this.config.provider, attempts },
            "mail delivery failed",
          );
      })
      .catch((error: unknown) =>
        this.logger.error(
          { provider: this.config.provider, err: String(error) },
          "mail delivery crashed",
        ),
      );
    this.pending.add(delivery);
    delivery.finally(() => this.pending.delete(delivery));
  }

  /** Test hook: waits until every queued mail is delivered or given up. */
  async idle(): Promise<void> {
    await Promise.all([...this.pending]);
  }

  private async attempt(
    body: string,
    idempotencyKey: string,
    attempt: number,
  ): Promise<AttemptOutcome> {
    const provider = this.config.provider;
    try {
      const res = await this.fetchFn(RESEND_ENDPOINT, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.config.apiKey}`,
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey,
        },
        body,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (res.ok) {
        this.logger.info(
          { provider, attempt, status: res.status },
          "mail sent",
        );
        return { ok: true };
      }
      this.logger.warn(
        { provider, attempt, status: res.status },
        "mail attempt rejected",
      );
      return {
        ok: false,
        retryable: isRetryableStatus(res.status),
        status: res.status,
      };
    } catch {
      // network error or timeout — the error text may contain request data
      this.logger.warn(
        { provider, attempt, status: null },
        "mail attempt failed",
      );
      return { ok: false, retryable: true };
    }
  }
}
