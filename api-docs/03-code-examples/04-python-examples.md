# Python Examples — Exa API

Two approaches: a `requests`-based client with retries, backoff, timeouts, and
`TypedDict` types; and the official `exa-py` SDK. The key is always read from the
`EXA_API_KEY` environment variable.

> **Requirements:** Python 3.9+. `pip install requests` for the raw client, or
> `pip install exa-py` for the SDK.

## 1. A robust `requests`-based client

Save as `exa_client.py`:

```python
# exa_client.py
"""A dependency-light Exa API client with retries, backoff, and timeouts."""

from __future__ import annotations

import os
import time
from typing import Any, List, Optional, TypedDict

import requests

EXA_BASE_URL = "https://api.exa.ai"


# --- Typed shapes (documentation + editor help; not runtime-enforced) ---------


class ContentsOptions(TypedDict, total=False):
    text: bool
    highlights: bool
    summary: bool


class ExaResult(TypedDict, total=False):
    id: str
    title: Optional[str]
    url: str
    publishedDate: Optional[str]
    author: Optional[str]
    text: str
    highlights: List[str]
    summary: str
    image: Optional[str]
    favicon: Optional[str]
    score: float


class SearchResponse(TypedDict, total=False):
    requestId: str
    resolvedSearchType: str
    results: List[ExaResult]
    searchTime: float
    costDollars: Any


class Citation(TypedDict, total=False):
    id: str
    title: Optional[str]
    url: str
    text: str


class AnswerResponse(TypedDict, total=False):
    requestId: str
    answer: str
    citations: List[Citation]
    costDollars: Any


# --- Error type ---------------------------------------------------------------


class ExaError(Exception):
    """Raised for Exa API errors. Carries HTTP status and the `tag`."""

    def __init__(
        self,
        message: str,
        status: int,
        tag: Optional[str] = None,
        body: Optional[dict] = None,
    ) -> None:
        super().__init__(message)
        self.status = status
        self.tag = tag
        self.body = body


# --- Client -------------------------------------------------------------------


class ExaClient:
    def __init__(
        self,
        api_key: Optional[str] = None,
        base_url: str = EXA_BASE_URL,
        timeout: float = 30.0,
        max_retries: int = 4,
    ) -> None:
        key = api_key or os.environ.get("EXA_API_KEY")
        if not key:
            raise ValueError(
                "Missing Exa API key. Pass api_key= or set EXA_API_KEY."
            )
        self._timeout = timeout
        self._max_retries = max_retries
        self._base_url = base_url
        # A Session reuses TCP connections across calls.
        self._session = requests.Session()
        self._session.headers.update(
            {"x-api-key": key, "Content-Type": "application/json"}
        )

    def _post(self, path: str, payload: dict) -> Any:
        url = f"{self._base_url}{path}"
        delay = 0.5
        last_exc: Optional[Exception] = None

        for attempt in range(1, self._max_retries + 2):  # initial + retries
            try:
                resp = self._session.post(url, json=payload, timeout=self._timeout)
            except requests.RequestException as exc:
                # Connection error / timeout: retry if attempts remain.
                last_exc = exc
                if attempt <= self._max_retries:
                    time.sleep(delay)
                    delay *= 2
                    continue
                raise ExaError(f"Network error: {exc}", status=0) from exc

            # Parse body (Exa returns JSON for success and error alike).
            try:
                body = resp.json()
            except ValueError:
                body = None

            if resp.ok:
                return body

            # Retryable: 429 + 5xx.
            if resp.status_code == 429 or resp.status_code >= 500:
                if attempt <= self._max_retries:
                    retry_after = resp.headers.get("retry-after")
                    wait = float(retry_after) if retry_after else delay
                    time.sleep(wait)
                    delay *= 2
                    continue

            # Non-retryable or exhausted: raise with Exa's fields.
            err = body or {}
            raise ExaError(
                err.get("error", f"Exa request failed (HTTP {resp.status_code})"),
                status=resp.status_code,
                tag=err.get("tag"),
                body=body,
            )

        # Should be unreachable.
        raise ExaError(f"Exhausted retries: {last_exc}", status=0)

    # --- High-level methods ---

    def search(
        self,
        query: str,
        type: str = "auto",
        num_results: int = 5,
        contents: Optional[ContentsOptions] = None,
        **kwargs: Any,
    ) -> SearchResponse:
        payload: dict = {"query": query, "type": type, "numResults": num_results}
        if contents is not None:
            payload["contents"] = contents
        payload.update(kwargs)
        return self._post("/search", payload)

    def get_contents(self, urls: List[str], text: bool = True, **kwargs: Any) -> Any:
        return self._post("/contents", {"urls": urls, "text": text, **kwargs})

    def find_similar(self, url: str, num_results: int = 5, **kwargs: Any) -> Any:
        return self._post("/findSimilar", {"url": url, "numResults": num_results, **kwargs})

    def answer(self, query: str, text: bool = True, **kwargs: Any) -> AnswerResponse:
        return self._post("/answer", {"query": query, "text": text, **kwargs})
```

## 2. Using the client

Save as `main.py`:

```python
# main.py
from exa_client import ExaClient, ExaError


def main() -> None:
    exa = ExaClient()  # reads EXA_API_KEY from env

    try:
        # Search with contents.
        res = exa.search(
            "renewable energy storage breakthroughs",
            type="auto",
            num_results=5,
            contents={"text": True, "highlights": True},
        )
        print(f"Resolved search type: {res.get('resolvedSearchType')}")
        for r in res["results"]:
            print(f"- {r.get('title')}\n  {r['url']}")

        # Answer with citations.
        ans = exa.answer("What is Exa and what is neural search?")
        print("\nANSWER:\n", ans["answer"])
        print("\nCITATIONS:")
        for c in ans.get("citations", []):
            print(f"- {c.get('title')}: {c['url']}")

        # Contents for known URLs.
        contents = exa.get_contents(["https://exa.ai"])
        first = contents["results"][0]
        print("\nFirst 200 chars:", (first.get("text") or "")[:200])

        # Find similar.
        similar = exa.find_similar("https://arxiv.org/abs/1706.03762", num_results=3)
        for r in similar["results"]:
            print(f"  {r.get('score'):.3f}  {r['url']}")

    except ExaError as err:
        if err.tag == "INVALID_API_KEY":
            print("Invalid EXA_API_KEY. Check your dashboard.")
        elif err.tag == "INVALID_REQUEST_BODY":
            print("Bad request:", err)
        else:
            print(f"Exa error (HTTP {err.status}):", err)
        raise SystemExit(1)


if __name__ == "__main__":
    main()
```

Run:

```bash
export EXA_API_KEY="your-key"
pip install requests
python main.py
```

## 3. Demonstrating error responses

```python
# errors.py
import os
import requests

BASE = "https://api.exa.ai"

# 401 — wrong key.
r401 = requests.post(
    f"{BASE}/search",
    headers={"x-api-key": "wrong-key", "Content-Type": "application/json"},
    json={"query": "x", "type": "auto", "numResults": 1},
    timeout=30,
)
print("401:", r401.status_code, r401.json())
# -> {"error": "Invalid API key", "tag": "INVALID_API_KEY"}

# 400 — missing query.
r400 = requests.post(
    f"{BASE}/search",
    headers={"x-api-key": os.environ.get("EXA_API_KEY", ""), "Content-Type": "application/json"},
    json={"type": "auto", "numResults": 1},
    timeout=30,
)
print("400:", r400.status_code, r400.json())
# -> {"error": "Validation error: ...", "tag": "INVALID_REQUEST_BODY"}
```

## 4. Official `exa-py` SDK (sync)

```bash
pip install exa-py
```

```python
# sdk.py
import os
from exa_py import Exa

exa = Exa(os.environ["EXA_API_KEY"])


def main() -> None:
    # Search + contents in one call.
    result = exa.search_and_contents(
        "large language model evaluation",
        type="auto",
        num_results=5,
        text=True,
        highlights=True,
    )
    for r in result.results:
        print(f"- {r.title}\n  {r.url}")

    # Answer with citations.
    answer = exa.answer("What is Exa?", text=True)
    print("\nAnswer:", answer.answer)
    for c in (answer.citations or []):
        print("cite:", c.url)

    # Find similar.
    similar = exa.find_similar("https://exa.ai", num_results=3)
    for r in similar.results:
        print("similar:", r.url)


if __name__ == "__main__":
    main()
```

Run:

```bash
export EXA_API_KEY="your-key"
python sdk.py
```

### Streaming the answer

The Exa `/answer` endpoint supports streaming so you can render tokens as they
arrive. With the SDK you request a stream and iterate over chunks:

```python
# stream.py
import os
from exa_py import Exa

exa = Exa(os.environ["EXA_API_KEY"])

stream = exa.stream_answer("Explain neural search in one paragraph", text=True)
for chunk in stream:
    # Each chunk carries an incremental `content` piece (and citations near the end).
    if getattr(chunk, "content", None):
        print(chunk.content, end="", flush=True)
print()
```

> Verification needed: exact streaming method name (`stream_answer`) and chunk
> attribute shape vary by `exa-py` version — confirm with https://docs.exa.ai
