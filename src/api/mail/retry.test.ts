import { afterEach, describe, expect, it, vi } from "vitest";
import { type AttemptOutcome, deliverWithRetry } from "./retry.js";

// story 84826ba9 — retries with backoff
afterEach(() => vi.useRealTimers());

const fail = (retryable: boolean, status?: number): AttemptOutcome => ({
  ok: false,
  retryable,
  status,
});

describe("deliverWithRetry", () => {
  it("retries retryable failures with 2 s, 8 s, 30 s and gives up after 4 attempts", async () => {
    vi.useFakeTimers();
    const attempt = vi.fn(async () => fail(true, 503));
    const done = deliverWithRetry(attempt);
    await vi.advanceTimersByTimeAsync(0);
    expect(attempt).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_999);
    expect(attempt).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(attempt).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(8_000);
    expect(attempt).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(attempt).toHaveBeenCalledTimes(4);
    expect(await done).toEqual({ delivered: false, attempts: 4 });
  });

  it("stops after the first success", async () => {
    const attempt = vi
      .fn<() => Promise<AttemptOutcome>>()
      .mockResolvedValueOnce(fail(true, 429))
      .mockResolvedValueOnce({ ok: true });
    const result = await deliverWithRetry(attempt, {
      attempts: 4,
      delaysMs: [0],
    });
    expect(result).toEqual({ delivered: true, attempts: 2 });
  });

  it("does not retry a final failure (other 4xx)", async () => {
    const attempt = vi.fn(async () => fail(false, 422));
    const result = await deliverWithRetry(attempt, {
      attempts: 4,
      delaysMs: [0],
    });
    expect(result).toEqual({ delivered: false, attempts: 1 });
  });
});
