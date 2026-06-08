# Test Strategy for an Exa API Integration

This document describes a layered testing strategy for code that integrates with the [Exa API](https://exa.ai) (base URL `https://api.exa.ai`). The goal is fast, deterministic feedback most of the time, with a small, cost-aware set of live checks that confirm the integration still works against the real service.

> Verification needed: confirm any pricing, rate-limit, and endpoint details against the official docs at https://docs.exa.ai.

---

## 1. The testing pyramid for an Exa integration

```
                 ┌───────────────────────────┐
                 │   Eval / search quality   │   slow, non-deterministic, run on demand
                 │  (relevance, faithfulness)│
                 └───────────────────────────┘
              ┌─────────────────────────────────┐
              │      Integration (live API)     │   real $, gated by EXA_API_KEY
              │  cheap: keyword, numResults=1   │
              └─────────────────────────────────┘
          ┌───────────────────────────────────────┐
          │          Contract tests               │   no network, validate response shape
          │  (schema of /search, /answer, ...)    │
          └───────────────────────────────────────┘
      ┌─────────────────────────────────────────────┐
      │                Unit tests                   │   no network, mock HTTP, fast & many
      │  parsing, error handling, retries, timeouts │
      └─────────────────────────────────────────────┘
```

| Layer | Network? | Cost | Determinism | How many | Run when |
|-------|----------|------|-------------|----------|----------|
| Unit | No (mocked) | $0 | High | Many (dozens+) | Every commit / pre-push / CI |
| Contract | No (fixtures) | $0 | High | A few per endpoint | Every commit / CI |
| Integration (live) | Yes | Real $ (`costDollars`) | Medium (live web) | Few smoke tests | Nightly / pre-release / manual |
| Eval (quality) | Yes | Real $ | Low | Curated query set | On demand / before model or param changes |

---

## 2. Unit tests (mock HTTP)

**Purpose:** verify your client wrapper logic in isolation — request building, header injection (`x-api-key`), response parsing, and error handling — without ever touching the network.

What to cover:

- [ ] Correct request: `POST https://api.exa.ai/search`, `x-api-key` header set from env, JSON body matches inputs.
- [ ] Success parsing: a `200` body with `results[]` maps to your domain objects (`id`, `title`, `url`, `score`, `text`, `highlights`, `summary`).
- [ ] `401` → raised as an "invalid API key" error (`tag: "INVALID_API_KEY"`).
- [ ] `400` → raised as a validation error (`tag: "INVALID_REQUEST_BODY"`).
- [ ] `429` → retried with backoff, then surfaced if it keeps failing.
- [ ] Timeout / connection error → retried or surfaced as a clear error.
- [ ] `costDollars` and `requestId` are captured for logging.

Use HTTP interception so no real call leaves the process:

- Python: [`responses`](https://github.com/getsentry/responses) (for `requests`) or [`respx`](https://github.com/lundberg/respx) (for `httpx`).
- JS/TS: [`nock`](https://github.com/nock/nock) (Node http) or [`msw`](https://mswjs.io/) (fetch/XHR).

See `03-unit-tests.md` for complete examples and `02-mock-api-responses.md` for fixtures.

---

## 3. Contract tests (response shape)

**Purpose:** assert that the JSON shape your code depends on is what you expect — independent of the live web's content. These guard against the API changing field names or your fixtures drifting from reality.

- Validate fixtures against a JSON Schema (or `pydantic` / `zod` model).
- Run the *same* schema assertions inside live integration tests so a real API change is caught.

Minimal contract for `/search`:

```jsonc
// every result must have these keys
["id", "title", "url"]   // required
// optional, present depending on flags
["publishedDate", "author", "score", "text", "highlights", "summary", "image", "favicon"]
// top-level
["requestId", "resolvedSearchType", "results", "searchTime", "costDollars"]
```

> Verification needed: optional vs required field nullability can change; confirm with https://docs.exa.ai.

---

## 4. Integration tests (live)

**Purpose:** prove the integration actually talks to Exa correctly — real auth, real endpoint, real response shape.

Rules of thumb:

- **Gate behind `EXA_API_KEY`.** If the env var is missing, *skip* (do not fail). This keeps CI green for forks/PRs without secrets.
- **Assert shape, not content.** The web changes; never assert an exact title or URL. Assert `results` is non-empty, fields exist, `score` is a number in range, etc.
- **Keep it cheap.** Use `type: "keyword"` (deterministic, typically cheapest), `numResults: 1`, and do **not** request `contents`/`text` unless the test specifically needs it — each adds cost.
- **One smoke test per endpoint** (`/search`, `/contents`, `/answer`, `/findSimilar`) is usually enough.

See `04-integration-tests.md` for runnable smoke tests.

---

## 5. Evaluation / search quality

**Purpose:** answer "is the search *good*?", not "does it return 200?". This is a different discipline — non-deterministic, judged against a labeled query set.

Covered in `05-evaluation-of-search-quality.md`: relevance@k via `score`, citation accuracy, answer faithfulness, freshness, and comparing `neural` vs `keyword` vs `auto`.

---

## 6. When to mock vs go live

| Question | Mock | Live |
|----------|------|------|
| Does my parsing handle field X? | ✅ | |
| Does a 429 trigger retry? | ✅ (inject 429) | hard to force reliably |
| Is my API key valid right now? | | ✅ |
| Did Exa change the response shape? | | ✅ (contract assert on live) |
| Is the search relevant? | | ✅ (eval) |
| Fast PR feedback loop | ✅ | |

Default to mocks. Reach for live only when the *value* of the test is the real service.

---

## 7. Cost-aware CI

Live tests cost **real money** — every call returns `costDollars`, and that is billed to your account. Treat the live suite as a budgeted resource.

- Do **not** run live/eval tests on every PR. Run them on a schedule (nightly) or before a release.
- Use a separate, cheap key/budget for CI if possible, and watch the dashboard at https://dashboard.exa.ai.
- Sum `costDollars` across the live run and log it; optionally fail the run if a budget threshold is exceeded.
- Prefer `type: "keyword"` + `numResults: 1` and avoid contents in smoke tests.

Example pytest budget guard:

```python
import pytest

_TOTAL = {"usd": 0.0}
BUDGET_USD = 0.10  # fail the live suite if it spends more than this

def record_cost(resp_json):
    cost = float(resp_json.get("costDollars", {}).get("total", 0) or 0)
    _TOTAL["usd"] += cost

@pytest.fixture(scope="session", autouse=True)
def _budget_guard():
    yield
    assert _TOTAL["usd"] <= BUDGET_USD, f"Live tests spent ${_TOTAL['usd']:.4f} > ${BUDGET_USD}"
```

> Verification needed: the exact shape of `costDollars` (e.g. `total` vs nested breakdown) — confirm with a live response and https://docs.exa.ai.

---

## 8. Flakiness from the live web

Live search results depend on the open web and on Exa's neural index, both of which change continuously. To stay sane:

- **Never** assert exact result content, ordering, or counts beyond `>= 1`.
- Assert *invariants*: HTTP 200, `results` is a list, required fields present, `score` ∈ a sane range, `url` is a valid URL, `publishedDate` parses when present.
- Use `type: "keyword"` for live tests when you need maximum determinism (it matches literal terms; neural is more variable).
- Quarantine quality assertions into the eval suite, which expects variance and uses thresholds + judges rather than equality.
- Add small retry tolerance for transient `429`/`5xx` in live tests, but keep retries bounded so a real outage still fails fast.

---

## 9. Recommended layout

```
tests/
  unit/            # mocked, runs everywhere, no key
    test_client_parse.py
    test_client_errors.py
  contract/        # schema validation against fixtures
    test_schemas.py
  fixtures/
    search_ok.json
    answer_ok.json
    contents_ok.json
    find_similar_ok.json
    error_401.json
    error_400.json
  integration/     # live, skipif no EXA_API_KEY
    test_smoke.py
  eval/            # quality, run on demand
    queries.jsonl
    test_relevance.py
```
