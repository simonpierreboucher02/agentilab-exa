# Caching Exa API Responses

A practical guide to caching `POST /search`, `/contents`, `/findSimilar`, and `/answer` results from the Exa API (`https://api.exa.ai`) to cut cost, reduce latency, and deduplicate redundant work in production.

## Summary

Exa is a usage-based API: **every response includes a `costDollars` field**, and every billable call costs real money. Caching is the single highest-leverage production pattern because identical or near-identical requests are common (popular queries, retries, multi-step agents revisiting the same URLs). A well-designed cache layer turns repeated requests into near-zero-cost, sub-millisecond lookups.

## Why it matters

| Dimension | Without cache | With cache |
|-----------|---------------|------------|
| **Cost** | Every call bills `costDollars` | Cache hits cost $0 |
| **Latency** | Neural search + livecrawl can take seconds | Cache hit in <5 ms (memory) / <10 ms (Redis) |
| **Deduplication** | Concurrent identical queries each bill | Single-flight collapses to one upstream call |
| **Rate limits** | Burst traffic hits 429 | Cache absorbs bursts |
| **Resilience** | Exa outage = total failure | Stale-while-revalidate keeps serving |

> Exact per-call dollar amounts are usage-based. Read `costDollars` from the live response rather than assuming. Pricing reference: `> Verification needed: https://exa.ai/pricing`.

## Cache key design

A cache key must capture **everything that changes the response**. Two requests that differ in any billable parameter must map to different keys.

Recommended key formula:

```
exa:<endpoint>:<sha256(normalized_payload)>
```

Where `normalized_payload` is the request body after:

1. **Query normalization** — trim, collapse internal whitespace, lowercase (only if your use case is case-insensitive).
2. **Stable parameter ordering** — serialize JSON with sorted keys so `{a,b}` and `{b,a}` hash identically.
3. **Including all billable params** — `type` (neural/keyword/fast/auto), `numResults`, `contents` options (`text`, `highlights`, `summary`), `livecrawl`, `category`, `includeDomains`/`excludeDomains`, date filters.
4. **Excluding non-billable noise** — your internal request IDs, telemetry flags.

### Python key builder

```python
import hashlib
import json

def normalize_query(q: str) -> str:
    return " ".join(q.strip().split()).lower()

def cache_key(endpoint: str, payload: dict) -> str:
    body = dict(payload)
    if "query" in body:
        body["query"] = normalize_query(body["query"])
    # Drop fields that do not affect the upstream result.
    for noise in ("client_request_id", "_trace"):
        body.pop(noise, None)
    canonical = json.dumps(body, sort_keys=True, separators=(",", ":"))
    digest = hashlib.sha256(canonical.encode()).hexdigest()
    return f"exa:{endpoint}:{digest}"
```

### TypeScript key builder

```ts
import { createHash } from "node:crypto";

const normalizeQuery = (q: string) => q.trim().replace(/\s+/g, " ").toLowerCase();

export function cacheKey(endpoint: string, payload: Record<string, unknown>): string {
  const body: Record<string, unknown> = { ...payload };
  if (typeof body.query === "string") body.query = normalizeQuery(body.query);
  delete body.client_request_id;
  delete body._trace;
  const sorted = Object.fromEntries(Object.entries(body).sort(([a], [b]) => a.localeCompare(b)));
  const canonical = JSON.stringify(sorted);
  const digest = createHash("sha256").update(canonical).digest("hex");
  return `exa:${endpoint}:${digest}`;
}
```

## TTL by freshness need

Choose TTL based on how quickly the underlying data goes stale, not a single global value.

| Use case | Endpoint / params | Suggested TTL | Rationale |
|----------|-------------------|---------------|-----------|
| Breaking news / live monitoring | `/search` + `livecrawl: "always"` | 1–5 min | Content changes constantly |
| General web search | `/search` neural, `category` general | 1–6 hours | Results stable within a session |
| Reference/research lookups | `/search` keyword on stable corpora | 12–24 hours | Rarely changes |
| Page contents by URL | `/contents` (no livecrawl) | 24 h – 7 days | Pages change slowly |
| Similar-document discovery | `/findSimilar` | 6–24 hours | Index updates gradually |
| Synthesized answers | `/answer` | 15 min – 1 hour | Depends on source freshness |

Implementation tip: derive TTL from the request itself.

```python
def ttl_for(endpoint: str, payload: dict) -> int:
    if payload.get("livecrawl") == "always":
        return 300                  # 5 min
    if endpoint == "contents":
        return 86_400               # 24 h
    if endpoint == "findSimilar":
        return 21_600               # 6 h
    if endpoint == "answer":
        return 1_800                # 30 min
    return 3_600                    # default 1 h
```

## In-memory vs Redis

| | In-memory (LRU/TTL dict) | Redis / shared cache |
|---|--------------------------|----------------------|
| **Scope** | Single process | Shared across all instances |
| **Latency** | ~microseconds | ~1–10 ms (network) |
| **Survives restart** | No | Yes |
| **Memory bound** | Process heap | Dedicated, evictable |
| **Best for** | Hot, tiny key set; tests | Production, multi-instance, autoscaling |

Use a **two-tier** strategy in production: a small process-local LRU in front of Redis. The LRU absorbs the hottest keys without a network hop; Redis provides shared, durable caching.

## Redis example — Python

```python
import json
import redis
import httpx

EXA_BASE = "https://api.exa.ai"

class ExaCachedClient:
    def __init__(self, api_key: str, redis_url: str = "redis://localhost:6379/0"):
        self._headers = {"x-api-key": api_key, "Content-Type": "application/json"}
        self._redis = redis.Redis.from_url(redis_url, decode_responses=True)
        self._http = httpx.Client(timeout=30.0)

    def search(self, payload: dict) -> dict:
        return self._call("search", payload)

    def contents(self, payload: dict) -> dict:
        return self._call("contents", payload)

    def _call(self, endpoint: str, payload: dict) -> dict:
        key = cache_key(endpoint, payload)

        cached = self._redis.get(key)
        if cached is not None:
            result = json.loads(cached)
            result["_cache"] = "hit"
            return result

        # Single-flight lock to dedup concurrent identical requests.
        lock = self._redis.lock(f"{key}:lock", timeout=60, blocking_timeout=30)
        with lock:
            cached = self._redis.get(key)          # double-check after acquiring lock
            if cached is not None:
                result = json.loads(cached)
                result["_cache"] = "hit"
                return result

            resp = self._http.post(f"{EXA_BASE}/{endpoint}", json=payload, headers=self._headers)
            resp.raise_for_status()
            data = resp.json()

            # Persist with freshness-aware TTL.
            self._redis.setex(key, ttl_for(endpoint, payload), json.dumps(data))
            data["_cache"] = "miss"
            return data
```

## Redis example — Node / TypeScript

```ts
import Redis from "ioredis";

const EXA_BASE = "https://api.exa.ai";

export class ExaCachedClient {
  private redis: Redis;
  constructor(private apiKey: string, redisUrl = "redis://localhost:6379") {
    this.redis = new Redis(redisUrl);
  }

  search(payload: Record<string, unknown>) { return this.call("search", payload); }
  contents(payload: Record<string, unknown>) { return this.call("contents", payload); }

  private async call(endpoint: string, payload: Record<string, unknown>) {
    const key = cacheKey(endpoint, payload);

    const cached = await this.redis.get(key);
    if (cached) return { ...JSON.parse(cached), _cache: "hit" };

    const res = await fetch(`${EXA_BASE}/${endpoint}`, {
      method: "POST",
      headers: { "x-api-key": this.apiKey, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error(`Exa ${endpoint} failed: ${res.status}`);
    const data = await res.json();

    await this.redis.set(key, JSON.stringify(data), "EX", ttlFor(endpoint, payload));
    return { ...data, _cache: "miss" };
  }
}
```

## Caching contents by URL / id

`/contents` is the strongest caching candidate because page text is stable and keyed by a clean identifier. Cache **per URL/id**, not per batch request, so a batch of 10 URLs reuses any individually cached pages.

```python
def get_contents_cached(self, ids: list[str], opts: dict) -> dict:
    results, misses = {}, []
    for url in ids:
        ck = cache_key("contents", {"id": url, **opts})
        hit = self._redis.get(ck)
        if hit:
            results[url] = json.loads(hit)
        else:
            misses.append(url)

    if misses:
        resp = self._http.post(
            f"{EXA_BASE}/contents",
            json={"ids": misses, **opts},
            headers=self._headers,
        )
        resp.raise_for_status()
        for item in resp.json().get("results", []):
            url = item.get("url") or item.get("id")
            self._redis.setex(cache_key("contents", {"id": url, **opts}),
                              86_400, json.dumps(item))
            results[url] = item

    # Preserve original request order.
    return {"results": [results[u] for u in ids if u in results]}
```

This per-URL pattern means if a `livecrawl` later refreshes one page, only that key is invalidated.

## Invalidation

| Strategy | When to use |
|----------|-------------|
| **TTL expiry** | Default for everything; simplest |
| **Explicit bust** | After you know content changed (e.g., re-crawl) — `DEL exa:contents:<hash>` |
| **Version prefix** | Roll the whole cache by bumping a prefix: `exa:v2:...` (use after changing key formula or contents options) |
| **Stale-while-revalidate** | Serve stale value, refresh in background — best latency, hides Exa latency/outages |
| **Force-refresh flag** | Let callers bypass the cache (`force=True`) for must-be-fresh paths |

Stale-while-revalidate sketch:

```python
def get_swr(self, endpoint, payload, hard_ttl, soft_ttl):
    key = cache_key(endpoint, payload)
    raw = self._redis.get(key)
    if raw:
        entry = json.loads(raw)
        if time.time() - entry["ts"] > soft_ttl:
            self._enqueue_refresh(endpoint, payload)   # async, non-blocking
        return entry["data"]
    return self._fetch_and_store(endpoint, payload, hard_ttl)
```

## Common mistakes

- **Omitting billable params from the key.** Caching by query alone returns neural results for a keyword request, or text-less results when contents were requested. Hash the *entire* normalized body.
- **One global TTL.** Live news cached for 24 h serves stale data; reference data cached for 5 min wastes money. Tie TTL to freshness.
- **Caching errors.** Never cache 401/400/429/5xx responses — only cache successful 2xx bodies. A cached 429 poisons the path.
- **No single-flight.** A cold-cache popularity spike fires N identical upstream calls (thundering herd). Use a lock or in-flight promise map.
- **Caching keys/secrets in the value.** Cache only response bodies, never request headers.
- **Ignoring `costDollars` after caching.** Track which hits saved money — see `03-cost-control.md`.
- **Caching `livecrawl: "always"` long-term.** That defeats the purpose of forcing a fresh crawl.

## Best-practice checklist

- [ ] Cache key hashes the full normalized request body (query + type + all billable params).
- [ ] JSON serialized with sorted keys for stable hashing.
- [ ] TTL derived per-endpoint / per-freshness need, not a single global value.
- [ ] Two-tier cache (process LRU + Redis) for multi-instance deployments.
- [ ] `/contents` cached per-URL/id, not per-batch.
- [ ] Single-flight lock / in-flight dedup to prevent thundering herd.
- [ ] Only 2xx responses cached; errors never cached.
- [ ] Cache hit/miss tagged on every response for observability.
- [ ] Invalidation strategy chosen (TTL + optional version prefix + force-refresh).
- [ ] Cost savings from cache hits tracked.

## AI-agent notes

- Multi-step agents frequently re-issue the **same `/search` and re-fetch the same `/contents`** as they loop. A shared cache across agent steps (and across agents) is often the largest cost saver — keyed by normalized query and URL.
- Give agents a **`force_fresh` escape hatch** for steps that explicitly need current data (live prices, breaking news) so they can bypass the cache deliberately.
- Cache `/findSimilar` aggressively: agents often call it repeatedly on the same seed URL while exploring.
- Tag cached vs live results in the agent's tool output so the agent (and your logs) know data provenance and approximate freshness.
