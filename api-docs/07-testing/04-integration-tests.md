# Integration Tests (Live API)

These tests call the **real** Exa API. They are gated behind the `EXA_API_KEY` environment variable, skipped automatically when no key is present (so CI without secrets stays green), and kept deliberately cheap.

> ⚠️ **Live tests cost real money.** Every call to Exa returns `costDollars` and is billed to your account. Keep the live suite small, use `type: "keyword"` and `numResults: 1`, avoid requesting `contents` unless necessary, and do not run it on every PR. Monitor spend at https://dashboard.exa.ai.

> Verification needed: confirm response shapes and the cheapest search type against https://docs.exa.ai.

---

## 1. Principles

- **Gate on the key.** No `EXA_API_KEY` → `skip`, not fail.
- **Assert shape, not content.** The live web changes; never assert exact titles/URLs.
- **Stay cheap.** `type: "keyword"`, `numResults: 1`, no `contents` unless the test is specifically about contents.
- **One smoke test per endpoint.** `/search`, `/contents`, `/answer`, `/findSimilar`.
- **Tolerate transient errors.** A bounded retry on `429`/`5xx`, but a real outage should still fail.

---

## 2. Python (pytest)

`tests/integration/test_smoke.py`:

```python
import os
import re
import httpx
import pytest

EXA_API_KEY = os.environ.get("EXA_API_KEY")
BASE = "https://api.exa.ai"

pytestmark = pytest.mark.skipif(
    not EXA_API_KEY, reason="EXA_API_KEY not set; skipping live integration tests"
)

URL_RE = re.compile(r"^https?://", re.I)


@pytest.fixture(scope="module")
def client():
    headers = {"x-api-key": EXA_API_KEY, "content-type": "application/json"}
    with httpx.Client(base_url=BASE, headers=headers, timeout=30.0) as c:
        yield c


def _assert_cost(body):
    # costDollars should always be present and non-negative
    cost = body.get("costDollars")
    assert cost is not None
    total = float(cost.get("total", 0))
    assert total >= 0
    print(f"[cost] {body.get('requestId')} -> ${total:.5f}")


def test_search_smoke(client):
    r = client.post("/search", json={
        "query": "open source large language models",
        "type": "keyword",   # cheapest & most deterministic
        "numResults": 1,
    })
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["requestId"]
    assert body["resolvedSearchType"]
    assert isinstance(body["results"], list)
    assert len(body["results"]) >= 1
    res = body["results"][0]
    assert URL_RE.match(res["url"])
    assert res["id"] == res["url"]
    assert res.get("title") is not None
    _assert_cost(body)
    return res["url"]  # reused below via fixture if desired


def test_contents_smoke(client):
    # First get a real URL cheaply, then fetch its contents.
    s = client.post("/search", json={"query": "python programming language", "type": "keyword", "numResults": 1})
    url = s.json()["results"][0]["url"]

    r = client.post("/contents", json={"ids": [url], "text": True})
    assert r.status_code == 200, r.text
    body = r.json()
    assert isinstance(body["results"], list)
    assert len(body["results"]) >= 1
    assert "text" in body["results"][0]
    _assert_cost(body)


def test_answer_smoke(client):
    r = client.post("/answer", json={"query": "What is the capital of France?"})
    assert r.status_code == 200, r.text
    body = r.json()
    assert isinstance(body["answer"], str) and body["answer"].strip()
    assert isinstance(body["citations"], list)
    if body["citations"]:
        assert URL_RE.match(body["citations"][0]["url"])
    _assert_cost(body)


def test_find_similar_smoke(client):
    r = client.post("/findSimilar", json={
        "url": "https://en.wikipedia.org/wiki/Artificial_intelligence",
        "numResults": 1,
    })
    assert r.status_code == 200, r.text
    body = r.json()
    assert isinstance(body["results"], list)
    assert len(body["results"]) >= 1
    res = body["results"][0]
    assert URL_RE.match(res["url"])
    assert isinstance(res["score"], (int, float))
    _assert_cost(body)
```

Run locally:

```bash
export EXA_API_KEY="sk-..."        # never commit this
pytest -q -s tests/integration     # -s to see the printed costs
```

Without the key, pytest reports the tests as **skipped**.

---

## 3. TypeScript (vitest)

`tests/integration/smoke.test.ts`:

```ts
import { describe, it, expect } from "vitest";

const KEY = process.env.EXA_API_KEY;
const BASE = "https://api.exa.ai";
const URL_RE = /^https?:\/\//i;

// describe.skipIf keeps CI green when no key is present.
describe.skipIf(!KEY)("Exa live smoke", () => {
  const post = async (path: string, body: unknown) => {
    const res = await fetch(`${BASE}${path}`, {
      method: "POST",
      headers: { "x-api-key": KEY!, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    expect(res.status, await res.clone().text()).toBe(200);
    const json = await res.json();
    const total = Number(json?.costDollars?.total ?? 0);
    expect(total).toBeGreaterThanOrEqual(0);
    console.log(`[cost] ${json.requestId} -> $${total.toFixed(5)}`);
    return json;
  };

  it("search", async () => {
    const body = await post("/search", {
      query: "open source large language models",
      type: "keyword",
      numResults: 1,
    });
    expect(body.results.length).toBeGreaterThanOrEqual(1);
    const r = body.results[0];
    expect(r.url).toMatch(URL_RE);
    expect(r.id).toBe(r.url);
  });

  it("contents", async () => {
    const s = await post("/search", { query: "python programming language", type: "keyword", numResults: 1 });
    const url = s.results[0].url;
    const body = await post("/contents", { ids: [url], text: true });
    expect(body.results[0]).toHaveProperty("text");
  });

  it("answer", async () => {
    const body = await post("/answer", { query: "What is the capital of France?" });
    expect(typeof body.answer).toBe("string");
    expect(body.answer.trim().length).toBeGreaterThan(0);
    expect(Array.isArray(body.citations)).toBe(true);
  });

  it("findSimilar", async () => {
    const body = await post("/findSimilar", {
      url: "https://en.wikipedia.org/wiki/Artificial_intelligence",
      numResults: 1,
    });
    expect(body.results[0].url).toMatch(URL_RE);
    expect(typeof body.results[0].score).toBe("number");
  });
});
```

Run:

```bash
EXA_API_KEY="sk-..." npx vitest run tests/integration
```

---

## 4. CI configuration

Run live tests only where a secret is available, and only on a schedule — not on every PR.

`.github/workflows/live.yml`:

```yaml
name: live-integration
on:
  schedule:
    - cron: "0 6 * * *"   # nightly
  workflow_dispatch: {}     # manual trigger

jobs:
  live:
    runs-on: ubuntu-latest
    # Skip on forked PRs that cannot read secrets.
    if: github.repository == 'your-org/your-repo'
    env:
      EXA_API_KEY: ${{ secrets.EXA_API_KEY }}
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-python@v5
        with: { python-version: "3.12" }
      - run: pip install pytest httpx
      - run: pytest -q -s tests/integration
```

For regular PR CI, run only `tests/unit` and `tests/contract` (no key, $0).

---

## 5. Checklist

- [ ] Tests `skip` (not fail) when `EXA_API_KEY` is absent
- [ ] Only shape assertions — no exact content
- [ ] `type: "keyword"`, `numResults: 1`, contents only where needed
- [ ] One smoke test per endpoint
- [ ] `costDollars` logged per call
- [ ] Live suite runs nightly/manual, never on every PR
- [ ] Spend reviewed at https://dashboard.exa.ai
