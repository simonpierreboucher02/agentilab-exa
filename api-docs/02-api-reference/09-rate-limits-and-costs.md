# Rate Limits and Costs

Exa uses a **usage-based** cost model. Every API response includes a `costDollars` object so you can measure exactly what each request cost. Rate limits and per-unit prices depend on your plan.

## Cost Model Overview

- You are billed per request based on what the request did: the search type used and which contents (text/highlights/summary) you retrieved.
- The billed amount for a request is `costDollars.total`.
- A small neural search typically costs roughly **$0.005–0.01** (varies with options and plan).

> Verification needed: exact per-search-type and per-content prices, and plan-specific rates. Confirm at https://exa.ai/pricing and https://docs.exa.ai

## The `costDollars` Field

Present on every response.

```jsonc
{
  "costDollars": {
    "total": 0.0065,                 // billed amount for this request
    "search": { "neural": 0.005 },   // or { "keyword": ... }
    "contents": 0.0015               // text/highlights/summary portion
  }
}
```

| Field | Meaning |
|---|---|
| `total` | Total billed for the request. Use this for accounting. |
| `search.neural` | Cost of the neural search portion. |
| `search.keyword` | Cost of the keyword search portion. |
| `contents` | Cost of content retrieval (text/highlights/summary). |

> The exact sub-field set can vary by endpoint and options. `/answer` and `/research/v1` also return `costDollars` (generation cost included). > Verification needed: full sub-field breakdown per endpoint. Confirm with https://docs.exa.ai

## Approximate Cost Drivers

| Factor | Effect on cost |
|---|---|
| Search type (`neural` vs `keyword` vs `fast`) | Different per-search rates. > Verification needed |
| `numResults` | More results can increase cost. |
| Requesting `text` | Adds a content charge. |
| Requesting `highlights` | Adds a (typically smaller) content charge. |
| Requesting `summary` | Adds an LLM-based content charge. |
| `livecrawl: "always"` | More live crawling work. > Verification needed |
| `/answer`, `/research/v1` | Include generation cost on top of retrieval. |

> Verification needed: confirm exact per-unit prices for each driver at https://exa.ai/pricing

## Monitoring Spend Programmatically

### Python — accumulate cost across calls

```python
import os, threading, requests

_lock = threading.Lock()
_total_spend = 0.0

def track_cost(response_json):
    global _total_spend
    cost = (response_json.get("costDollars") or {}).get("total", 0.0)
    with _lock:
        _total_spend += cost
    return cost

def exa_search(query, **kwargs):
    resp = requests.post(
        "https://api.exa.ai/search",
        headers={
            "x-api-key": os.environ["EXA_API_KEY"],
            "Content-Type": "application/json",
        },
        json={"query": query, **kwargs},
        timeout=30,
    )
    resp.raise_for_status()
    data = resp.json()
    cost = track_cost(data)
    print(f"request {data['requestId']} cost ${cost:.4f}; running total ${_total_spend:.4f}")
    return data

# Optional: enforce a budget
BUDGET = 5.00
def assert_budget():
    if _total_spend >= BUDGET:
        raise RuntimeError(f"Budget exceeded: ${_total_spend:.4f} >= ${BUDGET:.2f}")
```

### JavaScript — accumulate cost across calls

```javascript
let totalSpend = 0;

function trackCost(data) {
  const cost = data?.costDollars?.total ?? 0;
  totalSpend += cost;
  console.log(
    `request ${data.requestId} cost $${cost.toFixed(4)}; running total $${totalSpend.toFixed(4)}`
  );
  return cost;
}

async function exaSearch(query, opts = {}) {
  const res = await fetch("https://api.exa.ai/search", {
    method: "POST",
    headers: {
      "x-api-key": process.env.EXA_API_KEY,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ query, ...opts }),
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(`Exa ${res.status} (${err.tag}): ${err.error}`);
  }
  const data = await res.json();
  trackCost(data);
  return data;
}
```

For production, persist per-request cost (with `requestId`, endpoint, timestamp, user) to your metrics store and build dashboards/alerts on aggregate spend.

## Rate Limits (429)

When you exceed your plan's request rate, the API returns `429 Too Many Requests`.

> Verification needed: the exact rate-limit values per plan, the `tag` on `429`, and whether a `Retry-After` header is returned. Confirm with https://docs.exa.ai

### Handling 429 (backoff + jitter)

```python
import time, random, requests

def post_with_backoff(url, headers, json, max_attempts=5):
    for attempt in range(max_attempts):
        res = requests.post(url, headers=headers, json=json, timeout=30)
        if res.status_code != 429 and res.status_code < 500:
            res.raise_for_status()
            return res.json()
        # Respect Retry-After if provided, else exponential backoff + jitter
        retry_after = res.headers.get("Retry-After")
        delay = float(retry_after) if retry_after else min(2 ** attempt, 30) + random.uniform(0, 0.5)
        if attempt == max_attempts - 1:
            res.raise_for_status()
        time.sleep(delay)
```

```javascript
async function postWithBackoff(url, body, maxAttempts = 5) {
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "x-api-key": process.env.EXA_API_KEY,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
    if (res.status !== 429 && res.status < 500) {
      if (!res.ok) throw new Error(`Exa ${res.status}`);
      return res.json();
    }
    const retryAfter = res.headers.get("Retry-After");
    const delay = retryAfter
      ? Number(retryAfter) * 1000
      : Math.min(2 ** attempt * 1000, 30000) + Math.random() * 500;
    if (attempt === maxAttempts - 1) throw new Error(`Exa ${res.status} after retries`);
    await new Promise((r) => setTimeout(r, delay));
  }
}
```

## Plan Limits

| Limit type | Notes |
|---|---|
| Max `numResults` | ~100 cap, but plan-limited. > Verification needed |
| Request rate (RPS/RPM) | Plan-dependent; triggers `429`. > Verification needed |
| Monthly spend / credits | Plan-dependent; may trigger `402`. > Verification needed |
| Feature access (e.g. `exa-pro`, research beta) | May depend on plan. > Verification needed |

> Verification needed: confirm all plan limits at https://exa.ai/pricing and https://docs.exa.ai

## Best Practices

- Read and persist `costDollars.total` on every response.
- Set a client-side budget guard and stop/alert when exceeded.
- Request the minimum content (`highlights` over full `text`) to reduce cost.
- Cap `numResults` and `text.maxCharacters`.
- Use `livecrawl: "fallback"` instead of `always` unless freshness is critical.
- Apply exponential backoff with jitter for `429`/`5xx`; respect `Retry-After`.
- Use concurrency limits/queues to stay under rate limits.

## Production Notes

- Tag cost records by `requestId`, endpoint, and user for chargeback/quotas.
- Alert on cost spikes and sustained `429`/`402`.
- Cache repeated `/search` and `/contents` results where freshness allows to cut cost.
- For batch/offline workloads, throttle to a safe RPS well under your plan limit.

## Security Notes

- Enforce per-user spend quotas so a single client cannot exhaust your budget.
- Do not expose internal cost figures to untrusted end users unless intended.
- Keep `EXA_API_KEY` server-side; rotate periodically.
