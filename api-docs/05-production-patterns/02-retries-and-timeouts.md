# Retries and Timeouts

How to make Exa API (`https://api.exa.ai`) calls resilient in production: correct timeouts for slow operations, exponential backoff with jitter, retrying only the right status codes, and a circuit breaker to fail fast during outages.

## Summary

Network calls fail. Exa returns `429` (rate limit) and may return `5xx` (transient server issues); both are **retryable**. It also returns `401` (`INVALID_API_KEY`) and `400` (`INVALID_REQUEST_BODY`); both are **permanent client errors that must never be retried** — retrying them only wastes time and may compound rate limiting. Neural search and `livecrawl` are slower than keyword search, so timeouts must be generous enough to avoid killing valid in-flight requests, yet bounded enough to keep your service responsive.

## Why it matters

- **Avoid cascading failures.** A too-short timeout abandons a request Exa would have answered, then a retry doubles load — making things worse during a slowdown.
- **Respect rate limits.** Blind, immediate retries on `429` amplify the overload. Backoff + jitter spreads load and recovers gracefully.
- **Don't burn money/time on permanent errors.** A `400`/`401` will fail identically on every attempt.
- **Fail fast when Exa is down.** A circuit breaker stops hammering a dead dependency and frees your worker threads.

## Timeouts

Different operations have very different latency profiles. Set timeouts per operation type.

| Operation | Typical latency | Suggested timeout |
|-----------|-----------------|-------------------|
| `/search` keyword/fast | Fast | 10–15 s |
| `/search` neural / auto | Moderate | 20–30 s |
| `/search` or `/contents` with `livecrawl` | Slower (live fetch) | 30–60 s |
| `/contents` (cached pages) | Moderate | 20–30 s |
| `/findSimilar` | Moderate | 20–30 s |
| `/answer` | Slower (synthesis) | 30–60 s |
| `/research/v1` | Long-running | Use async/polling, not a single blocking timeout |

> Exact latencies vary with query and load. Tune from observed `searchTime` in responses. `> Verification needed: confirm current behavior with https://docs.exa.ai`.

Always set **separate connect and read timeouts**. A slow read (Exa working) is normal; a slow connect (network problem) should fail fast.

## Retry policy

| Status | Meaning | Retry? |
|--------|---------|--------|
| `200` | Success | No |
| `400` `INVALID_REQUEST_BODY` | Malformed request | **No** — fix the request |
| `401` `INVALID_API_KEY` | Bad/missing key | **No** — fix credentials |
| `403` | Forbidden | No |
| `404` | Not found | No |
| `429` | Rate limited | **Yes** — backoff (honor `Retry-After` if present) |
| `5xx` | Server error | **Yes** — backoff |
| Network timeout / connection error | Transient | **Yes** — backoff |

Recommended limits: **3–5 max attempts**, base delay ~0.5–1 s, exponential factor 2, cap ~30 s, **full jitter**.

Backoff formula (full jitter):

```
delay = random_uniform(0, min(cap, base * 2 ** attempt))
```

For `429` with a `Retry-After` header, wait at least that long.

## Python implementation

```python
import random
import time
import httpx

EXA_BASE = "https://api.exa.ai"
RETRYABLE_STATUS = {429, 500, 502, 503, 504}
NON_RETRYABLE_STATUS = {400, 401, 403, 404}

TIMEOUTS = {
    "search":   httpx.Timeout(connect=5.0, read=30.0, write=10.0, pool=5.0),
    "contents": httpx.Timeout(connect=5.0, read=60.0, write=10.0, pool=5.0),
    "answer":   httpx.Timeout(connect=5.0, read=60.0, write=10.0, pool=5.0),
}
DEFAULT_TIMEOUT = httpx.Timeout(connect=5.0, read=30.0, write=10.0, pool=5.0)


class ExaPermanentError(Exception):
    pass


class ExaRetryError(Exception):
    pass


def exa_call(client: httpx.Client, api_key: str, endpoint: str, payload: dict,
             max_attempts: int = 5, base: float = 0.5, cap: float = 30.0) -> dict:
    headers = {"x-api-key": api_key, "Content-Type": "application/json"}
    timeout = TIMEOUTS.get(endpoint, DEFAULT_TIMEOUT)
    last_exc = None

    for attempt in range(max_attempts):
        try:
            resp = client.post(f"{EXA_BASE}/{endpoint}", json=payload,
                               headers=headers, timeout=timeout)

            if resp.status_code == 200:
                return resp.json()

            if resp.status_code in NON_RETRYABLE_STATUS:
                # Surface tag/error for logging; do NOT retry.
                detail = _safe_json(resp)
                raise ExaPermanentError(
                    f"{resp.status_code} {detail.get('tag', '')}: {detail.get('error', '')}"
                )

            if resp.status_code in RETRYABLE_STATUS:
                last_exc = ExaRetryError(f"HTTP {resp.status_code}")
                _sleep_backoff(attempt, base, cap, resp.headers.get("Retry-After"))
                continue

            # Unknown status: treat as permanent to be safe.
            raise ExaPermanentError(f"Unexpected HTTP {resp.status_code}")

        except (httpx.ConnectError, httpx.ReadTimeout, httpx.WriteTimeout,
                httpx.PoolTimeout, httpx.RemoteProtocolError) as e:
            last_exc = e
            _sleep_backoff(attempt, base, cap, None)

    raise ExaRetryError(f"Exhausted {max_attempts} attempts") from last_exc


def _sleep_backoff(attempt: int, base: float, cap: float, retry_after: str | None):
    if retry_after:
        try:
            time.sleep(max(float(retry_after), 0))
            return
        except ValueError:
            pass
    delay = random.uniform(0, min(cap, base * (2 ** attempt)))   # full jitter
    time.sleep(delay)


def _safe_json(resp) -> dict:
    try:
        return resp.json()
    except Exception:
        return {}
```

## JavaScript / TypeScript implementation

```ts
const EXA_BASE = "https://api.exa.ai";
const RETRYABLE = new Set([429, 500, 502, 503, 504]);
const NON_RETRYABLE = new Set([400, 401, 403, 404]);

const READ_TIMEOUTS: Record<string, number> = {
  search: 30_000,
  contents: 60_000,
  answer: 60_000,
};

export class ExaPermanentError extends Error {}
export class ExaRetryError extends Error {}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function exaCall(
  apiKey: string,
  endpoint: string,
  payload: Record<string, unknown>,
  { maxAttempts = 5, base = 500, cap = 30_000 } = {},
): Promise<any> {
  const timeoutMs = READ_TIMEOUTS[endpoint] ?? 30_000;
  let lastErr: unknown;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(`${EXA_BASE}/${endpoint}`, {
        method: "POST",
        headers: { "x-api-key": apiKey, "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: ctrl.signal,
      });

      if (res.ok) return await res.json();

      if (NON_RETRYABLE.has(res.status)) {
        const body = await res.json().catch(() => ({}));
        throw new ExaPermanentError(`${res.status} ${body.tag ?? ""}: ${body.error ?? ""}`);
      }

      if (RETRYABLE.has(res.status)) {
        lastErr = new ExaRetryError(`HTTP ${res.status}`);
        await backoff(attempt, base, cap, res.headers.get("retry-after"));
        continue;
      }
      throw new ExaPermanentError(`Unexpected HTTP ${res.status}`);
    } catch (e) {
      if (e instanceof ExaPermanentError) throw e;     // never retry permanent
      lastErr = e;                                      // abort / network -> retry
      await backoff(attempt, base, cap, null);
    } finally {
      clearTimeout(timer);
    }
  }
  throw new ExaRetryError(`Exhausted ${maxAttempts} attempts: ${String(lastErr)}`);
}

async function backoff(attempt: number, base: number, cap: number, retryAfter: string | null) {
  if (retryAfter) {
    const secs = Number(retryAfter);
    if (!Number.isNaN(secs)) return sleep(secs * 1000);
  }
  const delay = Math.random() * Math.min(cap, base * 2 ** attempt); // full jitter
  await sleep(delay);
}
```

## Circuit breaker

When Exa is genuinely down, retries waste resources and add latency to every request. A circuit breaker trips after repeated failures, short-circuits calls for a cooldown window, then probes for recovery.

```mermaid
stateDiagram-v2
    [*] --> Closed
    Closed --> Open: failures >= threshold
    Open --> HalfOpen: cooldown elapsed
    HalfOpen --> Closed: probe succeeds
    HalfOpen --> Open: probe fails
    Closed --> Closed: success
```

```python
import time

class CircuitBreaker:
    def __init__(self, fail_threshold=5, cooldown=30.0):
        self.fail_threshold = fail_threshold
        self.cooldown = cooldown
        self.failures = 0
        self.state = "closed"          # closed | open | half_open
        self.opened_at = 0.0

    def before(self):
        if self.state == "open":
            if time.time() - self.opened_at >= self.cooldown:
                self.state = "half_open"
            else:
                raise ExaRetryError("circuit open — Exa marked unhealthy")

    def on_success(self):
        self.failures = 0
        self.state = "closed"

    def on_failure(self):
        self.failures += 1
        if self.state == "half_open" or self.failures >= self.fail_threshold:
            self.state = "open"
            self.opened_at = time.time()


def call_with_breaker(breaker, client, api_key, endpoint, payload):
    breaker.before()
    try:
        result = exa_call(client, api_key, endpoint, payload)
        breaker.on_success()
        return result
    except ExaPermanentError:
        raise                          # 400/401 are NOT breaker failures
    except ExaRetryError:
        breaker.on_failure()
        raise
```

Note: count only **infrastructure failures** (429/5xx/network) toward the breaker. A `400`/`401` is your bug, not Exa being unhealthy — don't trip the breaker on it.

## Common mistakes

- **Retrying 400/401.** They will never succeed. Fix the body or the key.
- **No jitter.** Synchronized clients retry in lockstep, creating thundering-herd spikes that re-trigger 429.
- **Single global timeout too short for neural/livecrawl/answer.** You abandon requests Exa would have completed.
- **Single global timeout too long for fast keyword search.** A hung connection blocks a worker for a minute.
- **Ignoring `Retry-After` on 429.** Honor the server's hint when present.
- **Unbounded retries.** Always cap attempts and total time budget.
- **Tripping the circuit breaker on client errors.** Only transient/infra failures should open it.
- **Retrying non-idempotent side effects.** Exa search/contents are read-only and safe to retry; if you wrap them with your own writes, make those idempotent.

## Best-practice checklist

- [ ] Separate connect vs read timeouts; read timeout scaled to operation (neural/livecrawl/answer longer).
- [ ] Retry only `429` and `5xx` and network/timeout errors.
- [ ] Never retry `400`/`401`/`403`/`404`.
- [ ] Exponential backoff with **full jitter**, capped delay.
- [ ] Honor `Retry-After` on `429`.
- [ ] Bounded max attempts (3–5) and overall time budget.
- [ ] Circuit breaker around the call, counting only infra failures.
- [ ] Errors logged with status code and `tag` (see `04-observability-and-logging.md`).
- [ ] `/research/v1` handled via async polling, not a single blocking timeout.

## AI-agent notes

- Agents make many sequential calls; a single un-retried transient `429` can abort an entire multi-step task. Wrap every Exa tool call in the retry helper.
- Surface a **clean, typed error** (permanent vs transient) to the agent so it can decide whether to rephrase the query (on `400`) versus simply wait (on `429`).
- When the circuit is open, return a graceful tool response ("search temporarily unavailable") rather than a hard exception, so the agent can fall back to cached data or other tools.
- Keep agent-facing timeouts aligned with the overall task deadline — a 60 s `answer` call inside a 30 s budget will always lose.
