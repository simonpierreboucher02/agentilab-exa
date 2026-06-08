# Production Setup

This page is a checklist for running the Exa API safely in production: where the key lives, why you must call Exa from a backend, and how to add timeouts, retries, cost monitoring, and rate-limit handling.

## Summary

In production, load `EXA_API_KEY` from a secret manager, never from committed files. Call Exa only from your backend — never from a browser or mobile client. Add request timeouts, bounded retries with backoff for transient failures, monitoring of `costDollars`, and graceful handling of rate limits. Use a separate production key. For deeper patterns, see [../05-production-patterns/](../05-production-patterns/).

## Why production is different

In development you optimize for speed of iteration. In production you optimize for security, reliability, and cost control. A leaked key, an unbounded retry loop, or a missing timeout can cause real financial and availability damage. The items below are the minimum bar before shipping.

## Production checklist

- [ ] Key loaded from a **secret manager**, not from code or a committed `.env`.
- [ ] A **separate production key** (not the dev key).
- [ ] All Exa calls go through your **backend** (no client-side key exposure).
- [ ] Every request has a **timeout**.
- [ ] **Retries** with exponential backoff for transient errors only.
- [ ] **Rate-limit (429) handling** with backoff/respecting `Retry-After`.
- [ ] **Cost monitoring** by aggregating `costDollars.total`.
- [ ] **Alerting** on error spikes, cost spikes, and auth failures.
- [ ] Key **rotation** plan in place.

## 1. Secret management

Do not store the production key in source control or in a plain `.env` on disk. Load it from a secret manager and inject it as an environment variable at runtime:

- AWS Secrets Manager / SSM Parameter Store
- GCP Secret Manager
- HashiCorp Vault
- Your hosting provider's secret store (Vercel, Render, Fly.io, etc.)

Restrict read access to the secret, enable rotation, and never log the resolved value. Treat any key that appears in a log, a public repo, or client-side code as compromised — revoke and rotate it.

## 2. Use a backend proxy — never call from the frontend

If you call Exa from browser or mobile code, the key ships to every user and is trivially extracted. Always route through a backend endpoint you control:

```
Browser / app  →  Your backend (holds EXA_API_KEY)  →  https://api.exa.ai
```

Your backend should authenticate its own callers, validate/limit their queries, and only then call Exa. This also gives you a single place to enforce timeouts, retries, caching, and cost limits. See [../05-production-patterns/](../05-production-patterns/) for proxy patterns.

## 3. Timeouts

Never make an Exa call without a timeout — a hung request can exhaust your server's connection pool.

Python:

```python
import requests

resp = requests.post(
    "https://api.exa.ai/search",
    headers={"x-api-key": API_KEY, "Content-Type": "application/json"},
    json={"query": q, "numResults": 5},
    timeout=(5, 30),  # (connect timeout, read timeout) in seconds
)
```

Node (fetch with AbortController):

```javascript
const controller = new AbortController();
const timer = setTimeout(() => controller.abort(), 30_000);
try {
  const resp = await fetch("https://api.exa.ai/search", {
    method: "POST",
    headers: { "x-api-key": API_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({ query: q, numResults: 5 }),
    signal: controller.signal,
  });
  // handle resp
} finally {
  clearTimeout(timer);
}
```

## 4. Retries with backoff

Retry only **transient** failures — network errors, timeouts, HTTP `429`, and `5xx`. Do **not** retry `400` (`INVALID_REQUEST_BODY`) or `401` (`INVALID_API_KEY`); those are deterministic and will fail again.

```python
import time, requests

RETRYABLE_STATUS = {429, 500, 502, 503, 504}

def search_with_retries(body, max_attempts=4):
    delay = 0.5
    for attempt in range(1, max_attempts + 1):
        try:
            resp = requests.post(
                "https://api.exa.ai/search",
                headers={"x-api-key": API_KEY, "Content-Type": "application/json"},
                json=body,
                timeout=(5, 30),
            )
        except requests.RequestException:
            if attempt == max_attempts:
                raise
            time.sleep(delay); delay *= 2; continue

        if resp.status_code == 200:
            return resp.json()
        if resp.status_code in RETRYABLE_STATUS and attempt < max_attempts:
            retry_after = resp.headers.get("Retry-After")
            time.sleep(float(retry_after) if retry_after else delay)
            delay *= 2
            continue
        # Non-retryable (400/401) or out of attempts: surface the tag
        err = resp.json()
        raise RuntimeError(f"Exa {resp.status_code} {err.get('tag')}: {err.get('error')}")
```

Add jitter to the delay to avoid synchronized retries (a thundering herd) across instances.

## 5. Rate-limit handling

When you receive HTTP `429`, back off rather than hammering the API. If a `Retry-After` header is present, respect it; otherwise use exponential backoff with jitter as shown above.

> Verification needed: confirm the exact rate limits for your plan and whether a `Retry-After` header is returned at [https://docs.exa.ai](https://docs.exa.ai).

## 6. Cost monitoring via `costDollars`

Every response includes a `costDollars` object:

```json
"costDollars": { "total": 0.005, "search": { "neural": 0.005 } }
```

In production:

- Emit a metric for `costDollars.total` on every call (e.g., to your metrics/observability system).
- Tag the metric by feature, route, or customer so you can attribute spend.
- Set alerts on hourly/daily spend thresholds.
- Optionally enforce a per-request or per-tenant budget in your backend and reject requests that would exceed it.

> Verification needed: confirm per-request prices and any account-level spend caps at [https://docs.exa.ai](https://docs.exa.ai) and your dashboard.

## 7. Observability and alerting

- Log `requestId` from every response for support and debugging.
- Alert on a rise in `401 INVALID_API_KEY` (often a deploy/secret misconfiguration).
- Alert on `429` rates (you are hitting limits).
- Alert on `5xx`/timeout rates (upstream issues — let your retries and fallbacks absorb them).
- Alert on cost anomalies.

## 8. Separate production key and rotation

Use a dedicated production key, distinct from dev/staging/CI. Plan to rotate keys periodically and immediately on suspected exposure. Because the key lives in a secret manager and is injected at runtime, rotation is a secret update plus a restart/redeploy — no code change.

## Common mistakes

| Mistake | Consequence | Fix |
|---|---|---|
| Key in frontend code | Key stolen by users | Backend proxy only |
| No timeout | Hung requests exhaust resources | Always set a timeout |
| Retrying 400/401 | Wasted calls, same failure | Retry only 429/5xx/network |
| No jitter on retries | Thundering herd | Add randomized backoff |
| Ignoring `costDollars` | Surprise bills | Emit and alert on cost |
| Reusing dev key in prod | Hard to isolate/rotate | Dedicated prod key |
| Logging the key | Secret leak | Never log secrets |

## Best practices

- Secret manager + injected env var; never commit the key.
- Backend-only Exa access behind an authenticated endpoint.
- Timeouts on every request; bounded retries with jittered backoff for transient errors.
- Respect `429`/`Retry-After`.
- Emit and alert on `costDollars.total` and on auth/rate/5xx error rates.
- Separate, rotatable production key.

## Related

- [../05-production-patterns/](../05-production-patterns/) — in-depth proxy, caching, resilience, and cost-control patterns.
- [02-authentication.md](./02-authentication.md) — header and error details.
- [04-environment-variables.md](./04-environment-variables.md) — managing `EXA_API_KEY`.
