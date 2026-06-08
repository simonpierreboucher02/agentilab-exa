# Scalable Architecture

A reference architecture for high-volume production use of the Exa API (`https://api.exa.ai`): API gateway, proxy service, job queue for `/contents` and `/research/v1`, worker pool, cache, vector store, rate limiter, cost tracking, and observability — with concurrency, backpressure, and async-research guidance.

## Summary

At scale, you don't call Exa directly from request handlers. You put a **proxy service** behind an API gateway that holds the key, validates and rate-limits requests, serves from cache, enforces budgets, and offloads slow/expensive operations (`/contents` batches, `/research/v1`) to a **queue + worker pool**. Fast `/search` runs inline (with caching); heavy work runs asynchronously with backpressure so an Exa slowdown or rate limit never collapses your front door. Every layer emits cost (`costDollars`) and trace data.

## Why it matters

- **Isolation.** A single proxy service centralizes the key, retries, caching, budgets, and observability — instead of scattering them across every caller.
- **Latency separation.** Fast keyword search shouldn't share a thread pool with 60 s `/research` jobs.
- **Backpressure.** Exa rate limits (429) and slowdowns must be absorbed by queues, not propagated as user-facing failures.
- **Cost & scale control.** A central limiter + budget layer caps spend and request rate globally, not per-instance.

## Reference architecture

```mermaid
flowchart TB
    subgraph Clients
      U[Browser / Mobile / Agents]
    end

    U -->|HTTPS + auth| GW[API Gateway<br/>authn, TLS, edge rate limit]
    GW --> PX[Exa Proxy Service<br/>validate, dedup, budget]

    PX -->|check| CA[(Cache<br/>Redis + process LRU)]
    PX -->|token bucket| RL[Global Rate Limiter<br/>respect Exa limits]
    PX -->|record costDollars| CT[(Cost Tracking<br/>per user/feature/day)]

    PX -->|fast /search inline<br/>with retries+breaker| EXA[Exa API<br/>api.exa.ai]

    PX -->|enqueue heavy jobs| Q[[Job Queue<br/>/contents batch, /research/v1]]
    Q --> WP[Worker Pool<br/>bounded concurrency]
    WP -->|retries+breaker| EXA
    WP --> CA
    WP -->|embeddings| VS[(Vector Store<br/>dedup / semantic cache)]
    WP -->|results / status| RES[(Results Store<br/>job status + payloads)]

    PX --> OBS[Observability<br/>logs, metrics, traces]
    WP --> OBS
    RL --> OBS
    CT --> OBS

    EXA -. 429 / 5xx .-> RL
```

### Component responsibilities

| Component | Responsibility |
|-----------|----------------|
| **API Gateway** | TLS termination, client authn, edge rate limiting, routing |
| **Exa Proxy Service** | Holds `x-api-key`; validates/clamps input; cache lookup; single-flight dedup; budget enforcement; routes fast vs heavy work |
| **Cache** | Two-tier (process LRU + Redis), freshness-aware TTL (see `01-caching.md`) |
| **Global Rate Limiter** | Token bucket sized to Exa's limits; shared across instances; backoff on 429 |
| **Job Queue** | Buffers `/contents` batches and `/research/v1`; provides backpressure |
| **Worker Pool** | Bounded-concurrency consumers calling Exa with retries + circuit breaker |
| **Vector Store** | Embeddings for semantic dedup / "similar query" cache / RAG storage |
| **Results Store** | Job status + payloads for async polling/callbacks |
| **Cost Tracking** | Aggregates `costDollars` per user/feature/day; budgets + alerts (see `03-cost-control.md`) |
| **Observability** | Structured logs, metrics, traces with `requestId`/`searchTime` (see `04-observability-and-logging.md`) |

## Fast path vs heavy path

| | Fast path (inline) | Heavy path (async) |
|---|--------------------|--------------------|
| Operations | `/search` (keyword/neural), small `/contents`, `/findSimilar` | Large `/contents` batches, `/answer` at scale, `/research/v1` |
| Latency | Sub-second to a few seconds | Seconds to minutes |
| Execution | In request handler (cached, retried) | Queue → worker → results store |
| Client model | Synchronous response | Submit job → poll / webhook |

Routing rule in the proxy:

```python
async def handle(req):
    payload = validate(req)
    if is_heavy(payload):                       # research, big contents batch
        job_id = await queue.enqueue("exa_job", payload, user=req.user)
        return {"job_id": job_id, "status": "queued"}
    return await fast_search(payload, req.user)  # cached + retried + budgeted

def is_heavy(p) -> bool:
    return (p.get("endpoint") == "research"
            or (p.get("endpoint") == "contents" and len(p.get("ids", [])) > 10))
```

## Global rate limiter (respect Exa limits)

A distributed token bucket keeps total outbound request rate under Exa's limits regardless of how many instances you run, preventing self-inflicted 429s.

```python
# Redis token bucket: refill `rate` tokens/sec, capacity `burst`.
import time, redis
r = redis.Redis.from_url("redis://localhost:6379/0")

ACQUIRE = r.register_script("""
local key, rate, burst, now = KEYS[1], tonumber(ARGV[1]), tonumber(ARGV[2]), tonumber(ARGV[3])
local t = redis.call('HMGET', key, 'tokens', 'ts')
local tokens = tonumber(t[1]) or burst
local ts = tonumber(t[2]) or now
tokens = math.min(burst, tokens + (now - ts) * rate)
local allowed = 0
if tokens >= 1 then tokens = tokens - 1; allowed = 1 end
redis.call('HMSET', key, 'tokens', tokens, 'ts', now)
redis.call('EXPIRE', key, 60)
return allowed
""")

def allow_exa_call(rate=10, burst=20) -> bool:
    return ACQUIRE(keys=["rl:exa:global"], args=[rate, burst, time.time()]) == 1
```

When `allow_exa_call()` returns false on the fast path, fall back to cache or return `429` quickly; on the heavy path, the job stays queued (natural backpressure).

> Set `rate`/`burst` to your account's actual Exa limits. `> Verification needed: confirm rate limits at https://docs.exa.ai`.

## Worker pool, concurrency, and backpressure

- **Bounded concurrency.** Cap simultaneous Exa calls per worker and globally so you never exceed the rate limiter or open too many connections.
- **Backpressure.** Use a bounded queue. When full, reject/slow new submissions rather than buffering unbounded (which causes memory blowups and stale work).
- **Per-call retries + circuit breaker** in the worker (see `02-retries-and-timeouts.md`).
- **Idempotent jobs.** Key jobs by request hash so a redelivered message reuses cached results instead of double-billing.
- **Priority/fairness.** Separate queues or weighting so one user's huge research batch doesn't starve others.

```python
import asyncio

class ExaWorkerPool:
    def __init__(self, concurrency=8):
        self.sem = asyncio.Semaphore(concurrency)   # bounded concurrency

    async def run(self, job):
        async with self.sem:                        # backpressure at the worker
            while not allow_exa_call():              # honor global limiter
                await asyncio.sleep(0.2)
            result = await exa_call_async(job.endpoint, job.payload)  # retried+breaker
            await cache.store(job.cache_key, result)
            await results.complete(job.id, result)
            cost_track(result, user=job.user)        # record costDollars
```

Queue depth and worker saturation are key scaling signals — autoscale workers on queue depth, and alert when depth grows faster than drain.

## Async research jobs (`/research/v1`)

`/research/v1` is long-running and the most expensive endpoint. Never call it inline from a request handler.

```mermaid
sequenceDiagram
    participant C as Client
    participant P as Proxy
    participant Q as Queue
    participant W as Worker
    participant E as Exa /research/v1
    participant R as Results Store
    C->>P: POST /research (submit)
    P->>Q: enqueue job (idempotency key)
    P-->>C: 202 {job_id, status: queued}
    W->>Q: dequeue
    W->>E: /research/v1 (retries, long timeout)
    E-->>W: result + costDollars
    W->>R: store result + status=done
    C->>P: GET /research/{job_id} (poll)
    P->>R: read status
    R-->>P: done + payload
    P-->>C: 200 result
```

- Return `202` with a `job_id`; client polls `GET /research/{job_id}` or receives a **webhook** callback on completion.
- Apply generous, long timeouts inside the worker; track elapsed time and surface progress where possible.
- Budget-gate research jobs explicitly — it's the costliest endpoint (see `03-cost-control.md`).
- Persist results so repeated polling/redelivery never re-runs the job.

## Vector store / semantic dedup

- Store embeddings of queries and fetched contents to power a **semantic cache** ("close enough" prior result) beyond exact-key caching.
- Deduplicate near-identical research/search requests before spending on Exa.
- Back RAG pipelines: persist `/contents` text + embeddings for reuse across requests.
- Combine with the exact-match cache (`01-caching.md`): exact hit first, semantic fallback second, Exa last.

## Common mistakes

- **Calling Exa directly from request handlers** — no central cache, retry, budget, or limiter; key scattered everywhere.
- **Running `/research/v1` inline** — ties up a handler for minutes; use async jobs.
- **Unbounded queues / unbounded worker concurrency** — memory blowups and self-inflicted 429s.
- **No global rate limiter** — each instance independently exceeds Exa limits under autoscaling.
- **Non-idempotent jobs** — redelivery double-bills.
- **Mixing fast and heavy work in one pool** — research jobs starve interactive search.
- **No backpressure** — Exa slowdown propagates straight to users instead of being absorbed.

## Best-practice checklist

- [ ] Single proxy service owns the Exa key, validation, cache, budget, retries, and limiter.
- [ ] API gateway handles authn, TLS, and edge rate limiting.
- [ ] Fast `/search` inline (cached + retried); heavy `/contents`/`/research` offloaded to a queue.
- [ ] Global distributed rate limiter sized to Exa's limits.
- [ ] Worker pool with bounded concurrency, bounded queue, and backpressure.
- [ ] Jobs idempotent (keyed by request hash) to prevent double-billing.
- [ ] `/research/v1` async (submit → poll/webhook) with budget gating.
- [ ] Two-tier cache + optional vector/semantic dedup.
- [ ] `costDollars` tracked and budgets enforced centrally.
- [ ] Logs/metrics/traces (`requestId`, `searchTime`, queue depth, error rate) feeding dashboards and alerts.
- [ ] Autoscale workers on queue depth; alert when depth outpaces drain.

## AI-agent notes

- Route all agent Exa traffic through the same proxy so agents inherit caching, budgets, rate limiting, retries, and the untrusted-content guard (see `05-security-best-practices.md`) for free.
- Cap Exa calls per agent task at the proxy/limiter layer; a runaway agent loop is contained globally rather than per-process.
- Use the async research pattern for agent deep-research steps so a long `/research/v1` call doesn't block the agent's event loop — submit, continue other reasoning, then poll/await the result.
- Share the cache and vector store across agents so repeated searches and fetched contents are reused, cutting both cost and latency across the whole fleet.
- Propagate the agent's task trace ID through the proxy and workers so all Exa spans for a task are correlated end to end.
