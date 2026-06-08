# Mock API Responses & HTTP Interception

This page provides **realistic mock fixtures** for the Exa endpoints and shows how to intercept HTTP so your tests never hit the live API. Use these fixtures in unit and contract tests.

> Verification needed: field presence/nullability can change; reconcile fixtures with a real response and https://docs.exa.ai.

---

## 1. Fixtures

Save each block as a file under `tests/fixtures/`. The values are synthetic but shape-accurate.

### `search_ok.json` — `POST /search` success

```json
{
  "requestId": "f1c2a3b4d5e6f7081920a1b2c3d4e5f6",
  "resolvedSearchType": "neural",
  "results": [
    {
      "id": "https://example.com/ai-agents-overview",
      "title": "A Practical Overview of AI Agents",
      "url": "https://example.com/ai-agents-overview",
      "publishedDate": "2024-11-02T00:00:00.000Z",
      "author": "Jane Doe",
      "score": 0.8123,
      "image": "https://example.com/img/agents.png",
      "favicon": "https://example.com/favicon.ico"
    },
    {
      "id": "https://blog.example.org/llm-tooling",
      "title": "LLM Tooling in 2024",
      "url": "https://blog.example.org/llm-tooling",
      "publishedDate": "2024-09-15T00:00:00.000Z",
      "author": null,
      "score": 0.7641,
      "image": null,
      "favicon": "https://blog.example.org/favicon.ico"
    }
  ],
  "searchTime": 312.45,
  "costDollars": {
    "total": 0.005,
    "search": { "neural": 0.005 }
  }
}
```

### `search_with_contents_ok.json` — `/search` with `contents` requested

```json
{
  "requestId": "aa11bb22cc33dd44ee55ff6677889900",
  "resolvedSearchType": "neural",
  "results": [
    {
      "id": "https://example.com/ai-agents-overview",
      "title": "A Practical Overview of AI Agents",
      "url": "https://example.com/ai-agents-overview",
      "publishedDate": "2024-11-02T00:00:00.000Z",
      "author": "Jane Doe",
      "score": 0.8123,
      "text": "AI agents combine a language model with tools and a control loop. This article walks through planning, tool use, and evaluation...",
      "highlights": [
        "AI agents combine a language model with tools and a control loop.",
        "Evaluation of agents requires task-level success metrics."
      ],
      "summary": "An introduction to how AI agents are built from LLMs, tools, and a control loop, plus how to evaluate them.",
      "image": "https://example.com/img/agents.png",
      "favicon": "https://example.com/favicon.ico"
    }
  ],
  "searchTime": 540.10,
  "costDollars": {
    "total": 0.011,
    "search": { "neural": 0.005 },
    "contents": { "text": 0.006 }
  }
}
```

### `answer_ok.json` — `POST /answer` success

```json
{
  "requestId": "9988776655443322110011223344556677",
  "answer": "An AI agent is a system that pairs a large language model with external tools and a control loop, letting it plan, call tools, observe results, and iterate toward a goal.",
  "citations": [
    {
      "id": "https://example.com/ai-agents-overview",
      "title": "A Practical Overview of AI Agents",
      "url": "https://example.com/ai-agents-overview",
      "text": "AI agents combine a language model with tools and a control loop."
    },
    {
      "id": "https://blog.example.org/llm-tooling",
      "title": "LLM Tooling in 2024",
      "url": "https://blog.example.org/llm-tooling",
      "text": "Tool use lets a model take actions beyond text generation."
    }
  ],
  "costDollars": {
    "total": 0.009
  }
}
```

### `contents_ok.json` — `POST /contents` success

```json
{
  "requestId": "0a1b2c3d4e5f60718293a4b5c6d7e8f9",
  "results": [
    {
      "id": "https://example.com/ai-agents-overview",
      "title": "A Practical Overview of AI Agents",
      "url": "https://example.com/ai-agents-overview",
      "text": "AI agents combine a language model with tools and a control loop. This article walks through planning, tool use, and evaluation of agentic systems in production."
    }
  ],
  "costDollars": {
    "total": 0.006,
    "contents": { "text": 0.006 }
  }
}
```

### `find_similar_ok.json` — `POST /findSimilar` success

```json
{
  "requestId": "cafebabe0000111122223333444455556",
  "results": [
    {
      "id": "https://other.example.com/agent-frameworks",
      "title": "Comparing Agent Frameworks",
      "url": "https://other.example.com/agent-frameworks",
      "score": 0.7912
    },
    {
      "id": "https://news.example.net/autonomous-llms",
      "title": "Autonomous LLM Systems Explained",
      "url": "https://news.example.net/autonomous-llms",
      "score": 0.7488
    }
  ],
  "searchTime": 220.7,
  "costDollars": {
    "total": 0.005
  }
}
```

### `error_401.json` — invalid API key

```json
{
  "requestId": "deadbeef0000000000000000000000000",
  "error": "Invalid API key",
  "tag": "INVALID_API_KEY"
}
```

### `error_400.json` — invalid request body

```json
{
  "requestId": "0badc0de0000000000000000000000000",
  "error": "Invalid request body: Validation error: Required at \"query\"",
  "tag": "INVALID_REQUEST_BODY"
}
```

### `error_429.json` — rate limited

```json
{
  "requestId": "ratelimited00000000000000000000000",
  "error": "Rate limit exceeded",
  "tag": "RATE_LIMIT_EXCEEDED"
}
```

> Verification needed: the exact `tag`/`error` string for 429 — confirm against a real rate-limited response and https://docs.exa.ai.

---

## 2. HTTP interception in Python

### `respx` (for `httpx`)

```python
import json
from pathlib import Path
import httpx
import respx

FIX = Path(__file__).parent / "fixtures"

def load(name):
    return json.loads((FIX / name).read_text())

@respx.mock
def test_search_intercepted():
    respx.post("https://api.exa.ai/search").mock(
        return_value=httpx.Response(200, json=load("search_ok.json"))
    )
    r = httpx.post(
        "https://api.exa.ai/search",
        headers={"x-api-key": "test"},
        json={"query": "ai agents", "type": "neural", "numResults": 2},
    )
    assert r.status_code == 200
    body = r.json()
    assert body["resolvedSearchType"] == "neural"
    assert len(body["results"]) == 2
```

### `responses` (for `requests`)

```python
import json
from pathlib import Path
import requests
import responses

FIX = Path(__file__).parent / "fixtures"

@responses.activate
def test_answer_intercepted():
    body = json.loads((FIX / "answer_ok.json").read_text())
    responses.add(responses.POST, "https://api.exa.ai/answer", json=body, status=200)

    r = requests.post(
        "https://api.exa.ai/answer",
        headers={"x-api-key": "test"},
        json={"query": "what is an ai agent?"},
    )
    assert r.json()["answer"].startswith("An AI agent")
    assert len(r.json()["citations"]) >= 1

@responses.activate
def test_search_401():
    body = json.loads((FIX / "error_401.json").read_text())
    responses.add(responses.POST, "https://api.exa.ai/search", json=body, status=401)
    r = requests.post("https://api.exa.ai/search", json={"query": "x"})
    assert r.status_code == 401
    assert r.json()["tag"] == "INVALID_API_KEY"
```

---

## 3. HTTP interception in JS/TS

### `nock` (Node http)

```js
import nock from "nock";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const fix = (n) => JSON.parse(readFileSync(join(__dirname, "fixtures", n), "utf8"));

test("search intercepted with nock", async () => {
  nock("https://api.exa.ai")
    .post("/search")
    .reply(200, fix("search_ok.json"));

  const res = await fetch("https://api.exa.ai/search", {
    method: "POST",
    headers: { "x-api-key": "test", "content-type": "application/json" },
    body: JSON.stringify({ query: "ai agents", type: "neural", numResults: 2 }),
  });
  const body = await res.json();
  expect(body.results).toHaveLength(2);
  expect(body.resolvedSearchType).toBe("neural");
});
```

### `msw` (fetch)

```js
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const fix = (n) => JSON.parse(readFileSync(join(__dirname, "fixtures", n), "utf8"));

const server = setupServer(
  http.post("https://api.exa.ai/search", () => HttpResponse.json(fix("search_ok.json"))),
  http.post("https://api.exa.ai/answer", () => HttpResponse.json(fix("answer_ok.json"))),
  http.post("https://api.exa.ai/contents", () => HttpResponse.json(fix("contents_ok.json"))),
  http.post("https://api.exa.ai/findSimilar", () => HttpResponse.json(fix("find_similar_ok.json"))),
);

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

test("answer via msw", async () => {
  const res = await fetch("https://api.exa.ai/answer", {
    method: "POST",
    headers: { "x-api-key": "test", "content-type": "application/json" },
    body: JSON.stringify({ query: "what is an ai agent?" }),
  });
  const body = await res.json();
  expect(body.citations.length).toBeGreaterThan(0);
});

// Override per-test to simulate an error:
test("401 via msw", async () => {
  server.use(
    http.post("https://api.exa.ai/search", () =>
      HttpResponse.json(fix("error_401.json"), { status: 401 })
    )
  );
  const res = await fetch("https://api.exa.ai/search", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query: "x" }),
  });
  expect(res.status).toBe(401);
  expect((await res.json()).tag).toBe("INVALID_API_KEY");
});
```

---

## 4. Tips

- Keep fixtures in sync with reality: periodically capture a real response (redact nothing sensitive — Exa responses are URLs/titles) and diff against fixtures.
- Use `onUnhandledRequest: "error"` (msw) or `nock.disableNetConnect()` so an accidental real call fails loudly in unit tests.
- Reuse the *same* fixtures in contract tests (`03`/schema validation) so the shape is asserted once and trusted everywhere.
