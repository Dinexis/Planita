export type AttemptOutcome =
  | { ok: true }
  | { ok: false; retryable: boolean; status?: number };

export type RetryOptions = {
  attempts: number;
  delaysMs: readonly number[];
  sleep?: (ms: number) => Promise<void>;
};

export const DEFAULT_RETRY: RetryOptions = {
  attempts: 4,
  delaysMs: [2_000, 8_000, 30_000],
};

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Retryable: network error, timeout, 429, 5xx. Other 4xx are final. */
export const isRetryableStatus = (status: number) =>
  status === 429 || status >= 500;

/**
 * Runs `attempt` until it succeeds, fails for good or the attempts run out.
 * Returns the number of attempts made and whether it was delivered.
 */
export async function deliverWithRetry(
  attempt: (n: number) => Promise<AttemptOutcome>,
  options: RetryOptions = DEFAULT_RETRY,
): Promise<{ delivered: boolean; attempts: number }> {
  const sleep = options.sleep ?? defaultSleep;
  for (let n = 1; n <= options.attempts; n++) {
    const outcome = await attempt(n);
    if (outcome.ok) return { delivered: true, attempts: n };
    if (!outcome.retryable || n === options.attempts)
      return { delivered: false, attempts: n };
    await sleep(options.delaysMs[n - 1] ?? options.delaysMs.at(-1) ?? 0);
  }
  return { delivered: false, attempts: options.attempts };
}
