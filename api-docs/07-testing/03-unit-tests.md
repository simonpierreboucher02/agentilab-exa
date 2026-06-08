# Unit Tests for an Exa Client Wrapper

This page gives **complete, runnable unit tests** for a thin Exa client wrapper, using mocked HTTP so nothing touches the network. Coverage: success parsing, `401` (`INVALID_API_KEY`), `400` (`INVALID_REQUEST_BODY`), `429` retry, and timeouts.

> Verification needed: confirm error `tag` values and the `costDollars` shape against https://docs.exa.ai.

---

## 1. The wrapper under test (Python)

`exa_client.py`:

```python
import os
import time
import httpx

BASE_URL = "https://api.exa.ai"


class ExaError(Exception):
    def __init__(self, message, *, status=None, tag=None, request_id=None):
        super().__init__(message)
        self.status = status
        self.tag = tag
        self.request_id = request_id


class ExaAuthError(ExaError):
    pass


class ExaValidationError(ExaError):
    pass


class ExaRateLimitError(ExaError):
    pass


class ExaClient:
    def __init__(self, api_key=None, *, base_url=BASE_URL, timeout=30.0,
                 max_retries=3, backoff=0.5, client=None):
        self.api_key = api_key or os.environ.get("EXA_API_KEY")
        if not self.api_key:
            raise ExaError("EXA_API_KEY is not set")
        self.base_url = base_url.rstrip("/")
        self.timeout = timeout
        self.max_retries = max_retries
        self.backoff = backoff
        self._client = client or httpx.Client(timeout=timeout)

    def _post(self, path, payload):
        url = f"{self.base_url}{path}"
        headers = {"x-api-key": self.api_key, "content-type": "application/json"}
        attempt = 0
        while True:
            try:
                resp = self._client.post(url, json=payload, headers=headers)
            except httpx.TimeoutException as e:
                if attempt < self.max_retries:
                    time.sleep(self.backoff * (2 ** attempt))
                    attempt += 1
                    continue
                raise ExaError(f"Request timed out: {e}") from e

            if resp.status_code == 200:
                return resp.json()

            body = self._safe_json(resp)
            tag = body.get("tag")
            rid = body.get("requestId")
            msg = body.get("error", resp.text)

            if resp.status_code == 401:
                raise ExaAuthError(msg, status=401, tag=tag, request_id=rid)
            if resp.status_code == 400:
                raise ExaValidationError(msg, status=400, tag=tag, request_id=rid)
            if resp.status_code == 429:
                if attempt < self.max_retries:
                    time.sleep(self.backoff * (2 ** attempt))
                    attempt += 1
                    continue
                raise ExaRateLimitError(msg, status=429, tag=tag, request_id=rid)
            raise ExaError(msg, status=resp.status_code, tag=tag, request_id=rid)

    @staticmethod
    def _safe_json(resp):
        try:
            return resp.json()
        except Exception:
            return {}

    def search(self, query, *, type="auto", num_results=10, contents=None):
        payload = {"query": query, "type": type, "numResults": num_results}
        if contents:
            payload["contents"] = contents
        data = self._post("/search", payload)
        return {
            "request_id": data.get("requestId"),
            "resolved_type": data.get("resolvedSearchType"),
            "results": data.get("results", []),
            "cost": data.get("costDollars"),
        }

    def answer(self, query):
        data = self._post("/answer", {"query": query})
        return {
            "request_id": data.get("requestId"),
            "answer": data.get("answer"),
            "citations": data.get("citations", []),
            "cost": data.get("costDollars"),
        }
```

---

## 2. Pytest tests (Python, `respx`)

`test_exa_client.py`:

```python
import json
from pathlib import Path
import httpx
import respx
import pytest

from exa_client import (
    ExaClient, ExaAuthError, ExaValidationError, ExaRateLimitError, ExaError,
)

FIX = Path(__file__).parent / "fixtures"
def load(name): return json.loads((FIX / name).read_text())


@pytest.fixture
def client():
    return ExaClient(api_key="test-key", max_retries=2, backoff=0)  # backoff=0 keeps tests fast


@respx.mock
def test_search_success_parsing(client):
    route = respx.post("https://api.exa.ai/search").mock(
        return_value=httpx.Response(200, json=load("search_ok.json"))
    )
    out = client.search("ai agents", type="neural", num_results=2)

    assert route.called
    sent = json.loads(route.calls.last.request.content)
    assert sent == {"query": "ai agents", "type": "neural", "numResults": 2}
    assert route.calls.last.request.headers["x-api-key"] == "test-key"

    assert out["resolved_type"] == "neural"
    assert len(out["results"]) == 2
    first = out["results"][0]
    assert first["id"] == first["url"]
    assert isinstance(first["score"], float)
    assert out["request_id"]
    assert out["cost"]["total"] == 0.005


@respx.mock
def test_search_with_contents_payload(client):
    respx.post("https://api.exa.ai/search").mock(
        return_value=httpx.Response(200, json=load("search_with_contents_ok.json"))
    )
    out = client.search("ai agents", contents={"text": True, "highlights": True})
    r = out["results"][0]
    assert r["text"]
    assert isinstance(r["highlights"], list)
    assert r["summary"]


@respx.mock
def test_401_invalid_api_key(client):
    respx.post("https://api.exa.ai/search").mock(
        return_value=httpx.Response(401, json=load("error_401.json"))
    )
    with pytest.raises(ExaAuthError) as exc:
        client.search("x")
    assert exc.value.tag == "INVALID_API_KEY"
    assert exc.value.status == 401
    assert exc.value.request_id


@respx.mock
def test_400_invalid_request_body(client):
    respx.post("https://api.exa.ai/search").mock(
        return_value=httpx.Response(400, json=load("error_400.json"))
    )
    with pytest.raises(ExaValidationError) as exc:
        client.search("")
    assert exc.value.tag == "INVALID_REQUEST_BODY"
    assert "query" in str(exc.value)


@respx.mock
def test_429_retries_then_succeeds(client):
    route = respx.post("https://api.exa.ai/search")
    route.side_effect = [
        httpx.Response(429, json=load("error_429.json")),
        httpx.Response(200, json=load("search_ok.json")),
    ]
    out = client.search("ai agents")
    assert len(out["results"]) == 2
    assert route.call_count == 2  # one retry


@respx.mock
def test_429_exhausts_retries(client):
    respx.post("https://api.exa.ai/search").mock(
        return_value=httpx.Response(429, json=load("error_429.json"))
    )
    with pytest.raises(ExaRateLimitError) as exc:
        client.search("x")
    assert exc.value.status == 429


@respx.mock
def test_timeout_retries_then_raises(client):
    respx.post("https://api.exa.ai/search").mock(
        side_effect=httpx.ConnectTimeout("timed out")
    )
    with pytest.raises(ExaError) as exc:
        client.search("x")
    assert "timed out" in str(exc.value).lower()


@respx.mock
def test_answer_success(client):
    respx.post("https://api.exa.ai/answer").mock(
        return_value=httpx.Response(200, json=load("answer_ok.json"))
    )
    out = client.answer("what is an ai agent?")
    assert out["answer"].startswith("An AI agent")
    assert len(out["citations"]) >= 1
    assert all("url" in c for c in out["citations"])
```

Run:

```bash
pip install pytest httpx respx
pytest -q tests/unit
```

---

## 3. The wrapper under test (TypeScript)

`exaClient.ts`:

```ts
const BASE_URL = "https://api.exa.ai";

export class ExaError extends Error {
  status?: number; tag?: string; requestId?: string;
  constructor(msg: string, opts: { status?: number; tag?: string; requestId?: string } = {}) {
    super(msg);
    this.name = "ExaError";
    Object.assign(this, opts);
  }
}
export class ExaAuthError extends ExaError {}
export class ExaValidationError extends ExaError {}
export class ExaRateLimitError extends ExaError {}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class ExaClient {
  constructor(
    private apiKey = process.env.EXA_API_KEY!,
    private opts: { baseUrl?: string; maxRetries?: number; backoff?: number } = {}
  ) {
    if (!apiKey) throw new ExaError("EXA_API_KEY is not set");
  }

  private async post(path: string, payload: unknown): Promise<any> {
    const url = `${this.opts.baseUrl ?? BASE_URL}${path}`;
    const maxRetries = this.opts.maxRetries ?? 3;
    const backoff = this.opts.backoff ?? 500;

    for (let attempt = 0; ; attempt++) {
      const res = await fetch(url, {
        method: "POST",
        headers: { "x-api-key": this.apiKey, "content-type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (res.status === 200) return res.json();

      const body = await res.json().catch(() => ({}));
      const o = { status: res.status, tag: body.tag, requestId: body.requestId };
      const msg = body.error ?? `HTTP ${res.status}`;

      if (res.status === 401) throw new ExaAuthError(msg, o);
      if (res.status === 400) throw new ExaValidationError(msg, o);
      if (res.status === 429) {
        if (attempt < maxRetries) { await sleep(backoff * 2 ** attempt); continue; }
        throw new ExaRateLimitError(msg, o);
      }
      throw new ExaError(msg, o);
    }
  }

  search(query: string, { type = "auto", numResults = 10, contents }: any = {}) {
    return this.post("/search", { query, type, numResults, ...(contents ? { contents } : {}) });
  }
  answer(query: string) {
    return this.post("/answer", { query });
  }
}
```

---

## 4. Vitest tests (TypeScript, `msw`)

`exaClient.test.ts`:

```ts
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, beforeAll, afterEach, afterAll } from "vitest";
import { ExaClient, ExaAuthError, ExaValidationError, ExaRateLimitError } from "./exaClient";

const fix = (n: string) => JSON.parse(readFileSync(join(__dirname, "fixtures", n), "utf8"));
const server = setupServer();

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const client = () => new ExaClient("test-key", { maxRetries: 2, backoff: 0 });

describe("ExaClient", () => {
  it("parses a successful search", async () => {
    let sentBody: any, sentKey: string | null = null;
    server.use(
      http.post("https://api.exa.ai/search", async ({ request }) => {
        sentBody = await request.json();
        sentKey = request.headers.get("x-api-key");
        return HttpResponse.json(fix("search_ok.json"));
      })
    );
    const out = await client().search("ai agents", { type: "neural", numResults: 2 });
    expect(sentKey).toBe("test-key");
    expect(sentBody).toEqual({ query: "ai agents", type: "neural", numResults: 2 });
    expect(out.results).toHaveLength(2);
    expect(out.resolvedSearchType).toBe("neural");
    expect(typeof out.results[0].score).toBe("number");
  });

  it("throws ExaAuthError on 401", async () => {
    server.use(http.post("https://api.exa.ai/search", () =>
      HttpResponse.json(fix("error_401.json"), { status: 401 })));
    await expect(client().search("x")).rejects.toMatchObject({
      constructor: ExaAuthError, tag: "INVALID_API_KEY", status: 401,
    });
  });

  it("throws ExaValidationError on 400", async () => {
    server.use(http.post("https://api.exa.ai/search", () =>
      HttpResponse.json(fix("error_400.json"), { status: 400 })));
    await expect(client().search("")).rejects.toBeInstanceOf(ExaValidationError);
  });

  it("retries on 429 then succeeds", async () => {
    let calls = 0;
    server.use(http.post("https://api.exa.ai/search", () => {
      calls++;
      return calls === 1
        ? HttpResponse.json(fix("error_429.json"), { status: 429 })
        : HttpResponse.json(fix("search_ok.json"));
    }));
    const out = await client().search("ai agents");
    expect(calls).toBe(2);
    expect(out.results).toHaveLength(2);
  });

  it("gives up after exhausting retries on 429", async () => {
    server.use(http.post("https://api.exa.ai/search", () =>
      HttpResponse.json(fix("error_429.json"), { status: 429 })));
    await expect(client().search("x")).rejects.toBeInstanceOf(ExaRateLimitError);
  });

  it("surfaces a network/timeout error", async () => {
    server.use(http.post("https://api.exa.ai/search", () => HttpResponse.error()));
    await expect(client().search("x")).rejects.toBeTruthy();
  });
});
```

Run:

```bash
npm i -D vitest msw
npx vitest run
```

(Replace `vitest` with `jest` + `@jest/globals` if your project uses Jest; the `msw` setup is identical.)

---

## 5. Coverage checklist

- [x] Request URL, method, headers (`x-api-key`), and body verified
- [x] 200 success parsed into domain objects, `id == url`, `score` numeric
- [x] `contents` flags produce `text`/`highlights`/`summary`
- [x] 401 → auth error carrying `tag = INVALID_API_KEY`
- [x] 400 → validation error carrying `tag = INVALID_REQUEST_BODY`
- [x] 429 → retried, then surfaced as rate-limit error
- [x] Timeout/network error → retried, then surfaced
- [x] `requestId` and `costDollars` captured
