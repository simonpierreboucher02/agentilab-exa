# Observability and Logging

Structured logging, tracing, and metrics for Exa API (`https://api.exa.ai`) in production. Capture `requestId`, `costDollars`, `searchTime`, and `resolvedSearchType` on every call so you can debug, trace agent steps, control cost, and alert on regressions — without ever leaking your API key.

## Summary

Exa gives you the building blocks for first-class observability for free: every response includes a `requestId` (correlate with Exa support and your logs), `costDollars` (cost tracking), `searchTime` (latency), and the `resolvedSearchType` (what `auto` actually resolved to — neural vs keyword). Wrap every call in a logging layer that emits structured events, propagates a trace ID across agent steps, and feeds metrics (latency, error rate, cache hit rate, $/day) to dashboards and alerts. The one hard rule: **never log the API key**.

## Why it matters

- **Debugging.** `requestId` lets you and Exa support pinpoint a single call.
- **Cost.** `costDollars` per call rolls up into $/day, $/user, $/feature (see `03-cost-control.md`).
- **Performance.** `searchTime` reveals slow queries; latency percentiles drive timeout tuning.
- **Behavior.** `resolvedSearchType` shows whether `auto` is silently choosing expensive neural search.
- **Reliability.** Error-rate and 429-rate metrics catch rate-limit and outage problems early.
- **Tracing.** Multi-step agents are opaque without a trace tying their Exa calls together.

## What to log on every call

| Field | Source | Use |
|-------|--------|-----|
| `request_id` | response `requestId` | Correlate with Exa support + your logs |
| `cost_dollars` | response `costDollars` | Cost metrics/budgets |
| `search_time` | response `searchTime` | Latency analysis |
| `resolved_search_type` | response `resolvedSearchType` | Detect neural vs keyword resolution |
| `endpoint` | your call | Per-endpoint breakdown |
| `query` (redacted/truncated) | request | Debugging (mind PII) |
| `num_results` | request/response | Cost & relevance |
| `requested_contents` | request flags | Cost attribution |
| `http_status` / `error_tag` | response | Error analysis (`INVALID_API_KEY`, etc.) |
| `cache` (hit/miss) | your cache layer | Cache effectiveness |
| `trace_id` / `span_id` | your context | Cross-step tracing |
| `latency_ms` | wall clock | End-to-end (incl. retries) |

> `searchTime` and `resolvedSearchType` field names/availability may vary by endpoint. `> Verification needed: confirm response fields with https://docs.exa.ai`.

## Logging wrapper (Python)

```python
import logging
import time
import uuid
import json

logger = logging.getLogger("exa")

REDACT_KEYS = {"x-api-key", "api_key", "apikey", "authorization"}

def _redact(d: dict) -> dict:
    return {k: ("***REDACTED***" if k.lower() in REDACT_KEYS else v) for k, v in d.items()}

def observed_call(client, api_key, endpoint, payload, *, trace_id=None, cache="miss"):
    trace_id = trace_id or str(uuid.uuid4())
    span_id = str(uuid.uuid4())
    started = time.monotonic()
    base = {
        "trace_id": trace_id,
        "span_id": span_id,
        "endpoint": endpoint,
        # Truncate the query; never log full user PII verbatim if avoidable.
        "query": (payload.get("query") or "")[:120],
        "search_type": payload.get("type", "auto"),
        "num_results": payload.get("numResults"),
        "requested_contents": bool(payload.get("text") or payload.get("summary")
                                   or payload.get("highlights")),
        "cache": cache,
    }
    try:
        data = exa_call(client, api_key, endpoint, payload)   # from 02-retries-and-timeouts.md
        latency_ms = int((time.monotonic() - started) * 1000)
        cost = data.get("costDollars")
        cost_val = cost.get("total") if isinstance(cost, dict) else cost
        logger.info("exa_call_ok", extra={**base,
            "status": "ok",
            "request_id": data.get("requestId"),
            "cost_dollars": cost_val,
            "search_time": data.get("searchTime"),
            "resolved_search_type": data.get("resolvedSearchType"),
            "result_count": len(data.get("results", [])),
            "latency_ms": latency_ms,
        })
        # Feed metrics sinks.
        metrics_observe(endpoint, latency_ms, cost_val, ok=True, cache=cache)
        return data
    except ExaPermanentError as e:
        _log_err(base, started, e, kind="permanent")
        raise
    except ExaRetryError as e:
        _log_err(base, started, e, kind="transient")
        raise

def _log_err(base, started, exc, kind):
    latency_ms = int((time.monotonic() - started) * 1000)
    logger.error("exa_call_err", extra={**base,
        "status": "error", "error_kind": kind,
        "error": str(exc), "latency_ms": latency_ms,
    })
    metrics_observe(base["endpoint"], latency_ms, 0.0, ok=False, cache=base["cache"])
```

Structured JSON output makes these queryable in any log platform (Datadog, CloudWatch, Loki, ELK). Example emitted line:

```json
{"event":"exa_call_ok","trace_id":"6f...","endpoint":"search","request_id":"abc123",
 "cost_dollars":0.005,"search_time":480,"resolved_search_type":"neural",
 "result_count":10,"latency_ms":520,"cache":"miss"}
```

## Logging wrapper (TypeScript)

```ts
import { randomUUID } from "node:crypto";

export async function observedCall(apiKey: string, endpoint: string,
    payload: Record<string, any>, opts: { traceId?: string; cache?: "hit" | "miss" } = {}) {
  const traceId = opts.traceId ?? randomUUID();
  const spanId = randomUUID();
  const t0 = performance.now();
  const base = {
    traceId, spanId, endpoint,
    query: String(payload.query ?? "").slice(0, 120),
    searchType: payload.type ?? "auto",
    cache: opts.cache ?? "miss",
  };
  try {
    const data = await exaCall(apiKey, endpoint, payload);   // from 02-retries-and-timeouts.md
    const latencyMs = Math.round(performance.now() - t0);
    const cost = typeof data.costDollars === "object" ? data.costDollars?.total : data.costDollars;
    log.info({ ...base, event: "exa_call_ok", requestId: data.requestId,
      costDollars: cost, searchTime: data.searchTime,
      resolvedSearchType: data.resolvedSearchType,
      resultCount: data.results?.length ?? 0, latencyMs });
    return data;
  } catch (e: any) {
    log.error({ ...base, event: "exa_call_err", error: e.message,
      latencyMs: Math.round(performance.now() - t0) });
    throw e;
  }
}
```

## Tracing across agent steps

In a multi-step agent, generate one `trace_id` per task and pass it into every Exa call so all spans group together.

```mermaid
sequenceDiagram
    participant A as Agent task (trace_id=T1)
    participant E as Exa API
    A->>E: /search (span s1, trace T1)
    E-->>A: requestId r1, cost c1, searchTime st1
    A->>E: /contents (span s2, trace T1)
    E-->>A: requestId r2, cost c2
    A->>E: /answer (span s3, trace T1)
    E-->>A: requestId r3, cost c3
    Note over A: Roll up: total cost c1+c2+c3, total latency, per-step searchTime
```

With OpenTelemetry, wrap each call in a span and set attributes:

```python
from opentelemetry import trace
tracer = trace.get_tracer("exa")

with tracer.start_as_current_span("exa.search") as span:
    data = observed_call(client, api_key, "search", payload, trace_id=ctx.trace_id)
    span.set_attribute("exa.request_id", data.get("requestId"))
    span.set_attribute("exa.cost_dollars", data.get("costDollars"))
    span.set_attribute("exa.resolved_search_type", data.get("resolvedSearchType", ""))
```

## Metrics

| Metric | Type | Why |
|--------|------|-----|
| `exa.requests.total{endpoint,status}` | counter | Volume + error rate |
| `exa.latency_ms{endpoint}` | histogram | p50/p95/p99 latency |
| `exa.search_time{endpoint}` | histogram | Exa-side latency vs your overhead |
| `exa.cost_dollars{endpoint,feature}` | counter | $/day, $/feature |
| `exa.errors{tag}` | counter | 401/400/429/5xx breakdown |
| `exa.rate_limited` (429s) | counter | Capacity / backoff health |
| `exa.cache.hit_ratio` | gauge | Cache effectiveness |
| `exa.resolved_type{type}` | counter | neural vs keyword mix (cost driver) |

```python
def metrics_observe(endpoint, latency_ms, cost, *, ok, cache):
    statsd.increment("exa.requests.total", tags=[f"endpoint:{endpoint}", f"ok:{ok}"])
    statsd.histogram("exa.latency_ms", latency_ms, tags=[f"endpoint:{endpoint}"])
    if cost:
        statsd.increment("exa.cost_dollars", cost, tags=[f"endpoint:{endpoint}"])
    statsd.increment(f"exa.cache.{cache}")
```

## Dashboards and alerts

Suggested dashboard panels:

- Requests/sec by endpoint and status.
- Latency p50/p95/p99 (your latency_ms and Exa `searchTime` side by side).
- Error rate, with a breakdown by `tag` (401/400/429/5xx).
- $/day and $/feature trend (from `costDollars`).
- Cache hit ratio.
- neural vs keyword `resolvedSearchType` mix.

Suggested alerts:

| Alert | Condition |
|-------|-----------|
| High error rate | error rate > 5% over 5 min |
| 429 surge | rate-limit count spikes vs baseline |
| Latency regression | p95 latency_ms above SLO |
| Cost spike | $/hour above threshold (see `03-cost-control.md`) |
| Cache regression | hit ratio drops sharply |
| Auth failure | any `INVALID_API_KEY` (should be ~0 in prod — likely rotation issue) |

## Redacting keys and secrets

- **Never** log the `x-api-key` header value. Redact request headers before logging (see `_redact`).
- Scrub any field whose name matches `api_key|apikey|authorization|x-api-key|token|secret`.
- Truncate or hash user queries if they may contain PII; don't dump full request bodies blindly.
- Configure your log framework's serializer to redact known secret keys globally as a backstop.
- `requestId` is safe to log (it's an opaque correlation ID, not a credential).

## Common mistakes

- **Logging the full request including headers** — leaks the API key. Redact first.
- **Dropping `requestId`** — makes Exa support tickets and cross-system correlation impossible.
- **Not capturing `resolvedSearchType`** — you can't tell why cost is high (silent neural resolution).
- **Unstructured string logs** — unqueryable; emit JSON/structured events.
- **No trace propagation in agents** — calls can't be grouped into a task.
- **Measuring only your latency, not `searchTime`** — can't distinguish Exa slowness from your overhead/retries.
- **Logging full page contents from `/contents`** — bloats logs and may store untrusted/PII data.

## Best-practice checklist

- [ ] Every call logged as a structured event with `request_id`, `cost_dollars`, `search_time`, `resolved_search_type`, status.
- [ ] API key and secret-named fields redacted everywhere.
- [ ] One `trace_id` per task/request propagated into all Exa calls.
- [ ] Metrics: request count, latency histogram, error rate by tag, cost, cache hit ratio, neural/keyword mix.
- [ ] Dashboards for latency, errors, cost, cache.
- [ ] Alerts on error rate, 429 surge, latency, cost spike, auth failures, cache regression.
- [ ] Queries truncated/scrubbed for PII; page contents not dumped to logs.

## AI-agent notes

- Attach the agent's task ID as the `trace_id` so every Exa call (search → contents → answer) rolls up into one trace with total cost and latency per task.
- Log `resolvedSearchType` per step — agents that default to `auto` may quietly run expensive neural searches.
- Emit a per-step cost so you can see which reasoning steps drive spend and latency, then optimize those prompts/tools.
- Keep agent logs free of raw fetched web content (it's untrusted and may contain injected text — see `05-security-best-practices.md`); log only metadata (URL, title, length).
