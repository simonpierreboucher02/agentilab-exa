/**
 * Generic retry helper with exponential backoff and full jitter.
 *
 * By default it retries on rate-limit errors (ExaRateLimitError) and on any
 * error carrying an HTTP `status >= 500`. Each retry attempt is logged to
 * stderr through the shared logger.
 */

import { ExaRateLimitError } from "../errors.js";
import { logger } from "../logger.js";

const BASE_DELAY_MS = 250;
const MAX_DELAY_MS = 10_000;

export interface RetryOptions {
  /** Maximum number of retries (in addition to the initial attempt). */
  maxRetries: number;
  /** Predicate deciding whether a given error should trigger a retry. */
  isRetryable?: (e: unknown) => boolean;
}

/**
 * Default retry predicate: rate-limit errors or 5xx HTTP responses.
 */
function defaultIsRetryable(e: unknown): boolean {
  if (e instanceof ExaRateLimitError) {
    return true;
  }
  if (
    typeof e === "object" &&
    e !== null &&
    "status" in e &&
    typeof (e as { status?: unknown }).status === "number"
  ) {
    return (e as { status: number }).status >= 500;
  }
  return false;
}

/**
 * Compute a backoff delay (ms) using exponential growth with full jitter.
 */
function computeDelay(attempt: number): number {
  const exponential = Math.min(MAX_DELAY_MS, BASE_DELAY_MS * 2 ** attempt);
  // Full jitter: random value in [0, exponential].
  return Math.floor(Math.random() * exponential);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Execute `fn`, retrying on retryable failures with backoff.
 */
export async function withRetry<T>(fn: () => Promise<T>, opts: RetryOptions): Promise<T> {
  const maxRetries = Math.max(0, opts.maxRetries);
  const isRetryable = opts.isRetryable ?? defaultIsRetryable;

  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;

      const canRetry = attempt < maxRetries && isRetryable(err);
      if (!canRetry) {
        throw err;
      }

      const delay = computeDelay(attempt);
      logger.warn("Retrying operation after error", {
        attempt: attempt + 1,
        maxRetries,
        delayMs: delay,
        error: err instanceof Error ? err.message : String(err),
      });
      await sleep(delay);
    }
  }

  // Unreachable in practice, but satisfies the type checker.
  throw lastError;
}
