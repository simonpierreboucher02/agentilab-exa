# Cost Control

Exa is usage-based: **every response includes `costDollars`**. This guide shows how to read, track, predict, and cap spend on `https://api.exa.ai` — choosing cheaper search types, limiting results, requesting contents only when needed, caching, enforcing per-user budgets, and alerting.

## Summary

You only control cost if you measure it. The `costDollars` field on every Exa response is the source of truth — read it on **every** call, attribute it to a user/feature/request, and enforce budgets before the bill surprises you. The biggest levers are: search **type** (keyword/fast cheaper than neural), **numResults**, whether you request **contents** (text/highlights/summary add cost), and **caching** (cache hits cost $0).

## Why it matters

- **Spend scales with traffic.** A leaky agent loop or an uncached hot query can multiply cost without anyone noticing until billing.
- **`costDollars` is per-call ground truth.** No need to guess — log it and aggregate.
- **Different requests cost very differently.** Neural + contents + high `numResults` can be many times the cost of a small keyword search.
- **Budgets prevent runaway spend** from bugs, abuse, or a single expensive user.

## Read `costDollars` on every response

Every Exa response includes `costDollars` (and `requestId`). Never discard them.

```python
def search_and_track(client, api_key, payload, *, user_id, feature):
    data = exa_call(client, api_key, "search", payload)   # from 02-retries-and-timeouts.md
    cost = float(data.get("costDollars", {}).get("total", 0)
                 if isinstance(data.get("costDollars"), dict)
                 else data.get("costDollars", 0))
    record_cost(
        request_id=data.get("requestId"),
        user_id=user_id,
        feature=feature,
        endpoint="search",
        cost=cost,
        num_results=len(data.get("results", [])),
        search_type=payload.get("type", "auto"),
    )
    return data
```

> The shape of `costDollars` (scalar vs object with a breakdown) may vary by endpoint. Read defensively and confirm: `> Verification needed: confirm costDollars schema with https://docs.exa.ai`.

## Cost levers

| Lever | Cheaper choice | More expensive choice | Notes |
|-------|----------------|-----------------------|-------|
| **Search type** | `keyword` / `fast` | `neural` / `auto` (may resolve neural) | Use keyword when exact terms suffice |
| **numResults** | Request only what you use (e.g., 5) | Large result counts | Don't fetch 50 and use 5 |
| **Contents** | Omit `text`/`highlights`/`summary` | Request full contents | Request contents only after you've chosen which results matter |
| **livecrawl** | Off (use index) | `"always"` | Forces a live fetch — costlier and slower |
| **Caching** | Cache hit = $0 | Repeated identical calls | See `01-caching.md` |
| **Two-phase fetch** | Search cheaply, then `/contents` only on chosen URLs | Search with full contents inline for all results | Big saver for ranked lists |

### Two-phase pattern (search cheap, then contents on winners)

```python
# Phase 1: cheap search, no contents.
results = search_and_track(
    client, api_key,
    {"query": q, "type": "keyword", "numResults": 10},
    user_id=uid, feature="lookup",
)

# Phase 2: only fetch contents for the few results you'll actually use.
chosen = [r["url"] for r in results["results"][:3]]
contents = exa_call(client, api_key, "contents",
                    {"ids": chosen, "text": True})
```

## Cost-tracking snippet

Aggregate cost per user/feature/day so budgets and alerts have data to act on.

```python
import time
import redis

r = redis.Redis.from_url("redis://localhost:6379/0", decode_responses=True)

def record_cost(*, request_id, user_id, feature, endpoint, cost, **extra):
    day = time.strftime("%Y-%m-%d")
    pipe = r.pipeline()
    pipe.incrbyfloat(f"cost:total:{day}", cost)
    pipe.incrbyfloat(f"cost:user:{user_id}:{day}", cost)
    pipe.incrbyfloat(f"cost:feature:{feature}:{day}", cost)
    pipe.incrbyfloat(f"cost:endpoint:{endpoint}:{day}", cost)
    pipe.expire(f"cost:user:{user_id}:{day}", 60 * 60 * 24 * 35)
    pipe.execute()
    # Also emit a structured log line for your observability pipeline.
    log.info("exa_cost", extra={
        "request_id": request_id, "user_id": user_id, "feature": feature,
        "endpoint": endpoint, "cost_dollars": cost, **extra,
    })
```

## Per-user budgets

Enforce a daily (or monthly) cap **before** making the call, using the running total.

```python
class BudgetExceeded(Exception):
    pass

def check_budget(user_id: str, daily_cap: float):
    day = time.strftime("%Y-%m-%d")
    spent = float(r.get(f"cost:user:{user_id}:{day}") or 0.0)
    if spent >= daily_cap:
        raise BudgetExceeded(f"user {user_id} hit daily cap ${daily_cap:.2f}")
    return spent

def guarded_search(user_id, daily_cap, **kwargs):
    check_budget(user_id, daily_cap)             # pre-flight gate
    return search_and_track(user_id=user_id, **kwargs)
```

For hard guarantees, also reserve an estimated cost before the call and reconcile with the real `costDollars` after — this prevents a single oversized call from blowing through the cap.

## Alerts

| Trigger | Action |
|---------|--------|
| Daily total > soft threshold (e.g., 80% of budget) | Warn (Slack/email/PagerDuty) |
| Daily total > hard threshold | Page on-call; consider throttling |
| Single user > N× median spend | Investigate abuse / bug |
| Cost-per-request spikes vs baseline | Check for accidental neural+contents+livecrawl |
| Cache hit rate drops | Investigate cache regression (cost will climb) |

```python
SOFT, HARD = 80.0, 100.0   # dollars/day — set to your actual budget

def check_global_alerts():
    day = time.strftime("%Y-%m-%d")
    total = float(r.get(f"cost:total:{day}") or 0.0)
    if total >= HARD:
        page_oncall(f"Exa daily spend ${total:.2f} >= hard cap ${HARD}")
    elif total >= SOFT:
        notify_slack(f"Exa daily spend ${total:.2f} >= soft cap ${SOFT}")
```

## Cost estimation table

Use this to reason about *relative* cost when designing features. Replace the dollar column with values observed from `costDollars` in your own traffic and the official pricing page.

| Configuration | Relative cost | Estimated $ |
|---------------|---------------|-------------|
| Keyword search, no contents, numResults=5 | $ (lowest) | `> Verification needed: https://exa.ai/pricing` |
| Fast search, no contents | $ | `> Verification needed: https://exa.ai/pricing` |
| Neural search, no contents | $$ | `> Verification needed: https://exa.ai/pricing` |
| Neural search + text contents | $$$ | `> Verification needed: https://exa.ai/pricing` |
| Neural search + highlights + summary | $$$ | `> Verification needed: https://exa.ai/pricing` |
| Any search + `livecrawl: "always"` | +$ surcharge | `> Verification needed: https://exa.ai/pricing` |
| `/contents` per URL | $ per page | `> Verification needed: https://exa.ai/pricing` |
| `/answer` (search + synthesis) | $$$ | `> Verification needed: https://exa.ai/pricing` |
| `/research/v1` (multi-step) | $$$$ (highest) | `> Verification needed: https://exa.ai/pricing` |

The relative ordering (keyword < neural; no-contents < with-contents; more results = more cost) is reliable; the absolute dollars must be read from `costDollars` / the pricing page.

## Common mistakes

- **Discarding `costDollars`.** You can't control what you don't measure.
- **Always using neural when keyword would do.** Many lookups are exact-term and far cheaper with `keyword`/`fast`.
- **Requesting contents for every result then using a few.** Use the two-phase pattern.
- **Over-fetching `numResults`.** Request what you'll display/process.
- **No cache.** Repeated identical queries bill every time.
- **No per-user budget.** One abusive user or buggy loop can dominate the bill.
- **`livecrawl: "always"` by default.** Reserve it for genuinely time-sensitive queries.
- **Estimating cost from assumptions instead of measured `costDollars`.**

## Best-practice checklist

- [ ] `costDollars` read and recorded on every response, attributed to user + feature + endpoint.
- [ ] Cheapest sufficient search `type` chosen (keyword/fast before neural).
- [ ] `numResults` minimized to what's used.
- [ ] Contents requested only when needed (two-phase pattern).
- [ ] `livecrawl` used only for time-sensitive queries.
- [ ] Caching enabled (see `01-caching.md`).
- [ ] Per-user daily/monthly budget enforced pre-flight.
- [ ] Soft + hard alert thresholds wired to on-call/Slack.
- [ ] Cost dashboard: $/day, $/user, $/feature, cost-per-request, cache hit rate.

## AI-agent notes

- Agent loops are the #1 cost risk: a tool-calling agent can issue dozens of `/search` and `/contents` calls per task. **Cap the number of Exa calls per agent task** and per session.
- Give the agent a **cost budget per task**; refuse or downgrade (keyword instead of neural, fewer results) when nearing it.
- Prefer **two-phase retrieval** in agents: cheap search to rank, then `/contents` only on the URLs the agent commits to reading.
- Log `costDollars` per agent step and roll it up per task so you can see which reasoning patterns are expensive.
- `/research/v1` is the most expensive endpoint — gate it behind explicit, budgeted intent rather than letting an agent invoke it freely.
