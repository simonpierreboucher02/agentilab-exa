/**
 * Timeout helper built on top of AbortController.
 *
 * Wraps an async operation that accepts an AbortSignal and rejects with an
 * ExaTimeoutError if it does not settle within the given number of
 * milliseconds. When `ms <= 0` the operation runs without any timeout (the
 * provided signal will never be aborted by this helper).
 */

import { ExaTimeoutError } from "../errors.js";

/**
 * Run `fn` with a deadline.
 *
 * @param label Human-readable label for the operation (used in the error message).
 * @param ms    Timeout in milliseconds. Values <= 0 disable the timeout.
 * @param fn    Function receiving an AbortSignal that fires when the deadline elapses.
 */
export async function withTimeout<T>(
  label: string,
  ms: number,
  fn: (signal: AbortSignal) => Promise<T>
): Promise<T> {
  const controller = new AbortController();

  // No timeout requested: run with a fresh (never-aborted) signal.
  if (!Number.isFinite(ms) || ms <= 0) {
    return fn(controller.signal);
  }

  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, ms);

  try {
    return await fn(controller.signal);
  } catch (err) {
    // If the deadline fired, surface a typed timeout error instead of the
    // underlying AbortError. This also avoids an unhandled rejection from the
    // aborted operation racing a separate timeout promise.
    if (timedOut) {
      throw new ExaTimeoutError(`Operation "${label}" timed out after ${ms}ms.`, {
        details: { label, timeoutMs: ms },
      });
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
