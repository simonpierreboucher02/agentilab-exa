# LLM Agent Search Tool — Wrapping Exa `/search`

This guide shows how to expose Exa's neural web search to an LLM agent as a single, well-behaved `web_search` tool. The tool wraps `POST /search` (and optionally inlines `contents`) so the agent can ground its answers in real, citable web pages.

- Base URL: `https://api.exa.ai`
- Auth header: `x-api-key: <EXA_API_KEY>` (never hardcode the key — read it from the environment)
- Endpoint: `POST /search`

---

## 1. Architecture

```mermaid
flowchart TD
    U[User message] --> A[LLM Agent]
    A -->|decides to search| T[web_search tool]
    T -->|POST /search<br/>x-api-key| E[(Exa API)]
    E -->|results: id/url/title/text| T
    T -->|compact, citable text| A
    A -->|answer with [n] citations| U
    A -.->|track costDollars| C[Cost ledger]
```

The agent owns the reasoning loop; the tool is a thin, deterministic adapter. Keep all formatting, truncation, and cost accounting inside the tool so the model sees a stable, compact contract.

---

## 2. Data flow / lifecycle

1. The agent emits a tool call `web_search(query, num_results, ...)`.
2. The tool validates arguments against the JSON Schema (defensive: clamp `num_results`, drop unknown fields).
3. The tool calls `POST /search`. If the agent needs page text for citations, it requests `contents.text` inline in the same call (one round trip, one cost line).
4. Exa returns `{requestId, results[], costDollars}`.
5. The tool formats results into a compact block: numbered entries with `title`, `url`, optional `score`, and a short snippet. URLs are preserved verbatim so the model can cite them.
6. The agent reads the block, may search again, then writes a final answer with inline `[n]` citations mapped to the URLs.
7. The tool accumulates `costDollars` and the `requestId` for traceability.

---

## 3. Tool schema (JSON Schema)

```json
{
  "name": "web_search",
  "description": "Search the live web with Exa neural search. Returns a numbered list of relevant pages (title, URL, snippet). Use this whenever you need current, factual, or citable information you do not already know. Always cite results by their URL.",
  "input_schema": {
    "type": "object",
    "properties": {
      "query": {
        "type": "string",
        "description": "A focused, natural-language search query. Prefer a single clear question or topic over multiple unrelated terms."
      },
      "num_results": {
        "type": "integer",
        "description": "How many results to return (1-10). Use 3-5 for most questions.",
        "minimum": 1,
        "maximum": 10,
        "default": 5
      },
      "include_text": {
        "type": "boolean",
        "description": "Set true to fetch a short cleaned text excerpt for each result, useful for grounding quotes and citations.",
        "default": true
      },
      "category": {
        "type": "string",
        "description": "Optional content category filter.",
        "enum": ["company", "research paper", "news", "pdf", "github", "tweet", "personal site", "linkedin profile", "financial report"]
      },
      "include_domains": {
        "type": "array",
        "items": { "type": "string" },
        "description": "Restrict results to these domains, e.g. [\"arxiv.org\"]."
      },
      "start_published_date": {
        "type": "string",
        "description": "ISO 8601 date; only return pages published on or after this date (freshness control)."
      }
    },
    "required": ["query"],
    "additionalProperties": false
  }
}
```

> Verification needed: confirm the exact accepted `category` enum values with https://docs.exa.ai

---

## 4. Python implementation

### 4.1 Raw HTTP (no SDK)

```python
import os
import requests

EXA_API_URL = "https://api.exa.ai/search"


class ExaError(RuntimeError):
    """Normalized Exa tool error surfaced back to the agent."""


def _exa_headers() -> dict:
    api_key = os.environ.get("EXA_API_KEY")
    if not api_key:
        raise ExaError("EXA_API_KEY is not set in the environment.")
    return {"x-api-key": api_key, "Content-Type": "application/json"}


def web_search(
    query: str,
    num_results: int = 5,
    include_text: bool = True,
    category: str | None = None,
    include_domains: list[str] | None = None,
    start_published_date: str | None = None,
    *,
    timeout: float = 30.0,
) -> dict:
    """Execute an Exa search and return a normalized, agent-friendly payload.

    Returns a dict:
        {
          "results": [{"n", "title", "url", "score", "snippet"}],
          "request_id": str,
          "cost_dollars": float,
        }
    """
    # Defensive validation / clamping — never trust raw LLM arguments.
    if not isinstance(query, str) or not query.strip():
        raise ExaError("`query` must be a non-empty string.")
    num_results = max(1, min(int(num_results), 10))

    body: dict = {
        "query": query.strip(),
        "type": "auto",            # let Exa pick neural vs keyword
        "numResults": num_results,
    }
    if category:
        body["category"] = category
    if include_domains:
        body["includeDomains"] = include_domains
    if start_published_date:
        body["startPublishedDate"] = start_published_date
    if include_text:
        # Inline contents in the same request: one round trip, one cost line.
        body["contents"] = {"text": {"maxCharacters": 800}}

    try:
        resp = requests.post(
            EXA_API_URL, json=body, headers=_exa_headers(), timeout=timeout
        )
    except requests.RequestException as exc:
        raise ExaError(f"Network error calling Exa: {exc}") from exc

    if resp.status_code == 401:
        raise ExaError("Exa rejected the API key (401). Check EXA_API_KEY.")
    if resp.status_code == 429:
        raise ExaError("Exa rate limit hit (429). Back off and retry.")
    if not resp.ok:
        raise ExaError(f"Exa returned {resp.status_code}: {resp.text[:300]}")

    data = resp.json()
    results = []
    for i, r in enumerate(data.get("results", []), start=1):
        snippet = (r.get("text") or r.get("summary") or "").strip()
        if len(snippet) > 800:
            snippet = snippet[:797] + "..."
        results.append(
            {
                "n": i,
                "title": r.get("title") or "(untitled)",
                "url": r.get("url"),          # == id in Exa
                "score": r.get("score"),
                "snippet": snippet,
            }
        )

    cost = 0.0
    cost_block = data.get("costDollars")
    if isinstance(cost_block, dict):
        cost = float(cost_block.get("total", 0.0) or 0.0)
    elif isinstance(cost_block, (int, float)):
        cost = float(cost_block)

    return {
        "results": results,
        "request_id": data.get("requestId"),
        "cost_dollars": cost,
    }
```

> Verification needed: confirm whether `costDollars` is a number or an object with a `total` field at https://docs.exa.ai. The code above handles both.

### 4.2 With the official SDK (`exa-py`)

```python
import os
from exa_py import Exa

exa = Exa(os.environ["EXA_API_KEY"])

def web_search_sdk(query: str, num_results: int = 5):
    res = exa.search_and_contents(
        query,
        type="auto",
        num_results=num_results,
        text={"max_characters": 800},
    )
    return [
        {"n": i, "title": r.title, "url": r.url, "score": r.score,
         "snippet": (r.text or "")[:800]}
        for i, r in enumerate(res.results, start=1)
    ]
```

---

## 5. Formatting results for the LLM

LLMs cite better when the tool output is compact, numbered, and URL-bearing. Avoid dumping raw JSON or full-page text — it wastes context and degrades citation accuracy.

```python
def format_for_llm(payload: dict) -> str:
    lines = []
    for r in payload["results"]:
        score = f" (score {r['score']:.2f})" if r["score"] is not None else ""
        lines.append(f"[{r['n']}] {r['title']}{score}\n{r['url']}\n{r['snippet']}")
    footer = f"\n(request_id={payload['request_id']}, cost=${payload['cost_dollars']:.4f})"
    return "\n\n".join(lines) + footer
```

Example rendered block the model sees:

```
[1] Transformer architecture explained (score 0.41)
https://example.com/transformers
The transformer is a neural network architecture based on self-attention...

[2] Attention Is All You Need (score 0.39)
https://arxiv.org/abs/1706.03762
We propose a new simple network architecture, the Transformer...

(request_id=req_abc123, cost=$0.0050)
```

Instruct the model in its system prompt: *"When you use information from `web_search`, cite it inline as `[n]` and list the matching URLs under a `Sources:` heading."*

---

## 6. The agent loop

A minimal provider-agnostic loop. Replace `llm_call` with your provider's tool-calling API (see chapters 02 and 03 for OpenAI and Anthropic specifics).

```python
def run_agent(user_message: str, max_steps: int = 4) -> str:
    messages = [
        {"role": "system", "content": SYSTEM_PROMPT},
        {"role": "user", "content": user_message},
    ]
    total_cost = 0.0

    for _ in range(max_steps):
        response = llm_call(messages, tools=[WEB_SEARCH_TOOL])

        if not response.tool_calls:
            return response.text  # final answer

        for call in response.tool_calls:
            try:
                payload = web_search(**call.arguments)
                total_cost += payload["cost_dollars"]
                tool_output = format_for_llm(payload)
            except ExaError as exc:
                tool_output = f"SEARCH_ERROR: {exc}"  # let the model recover
            messages.append(response.as_message())
            messages.append(make_tool_result(call.id, tool_output))

    return "Stopped after max steps without a final answer."
```

```python
SYSTEM_PROMPT = """You are a research assistant with a web_search tool (Exa neural search).
- Search before answering anything time-sensitive or factual you are unsure of.
- Prefer 1-2 focused searches over many vague ones.
- Cite every external claim inline as [n] and end with a Sources: list of URLs.
- If a search returns SEARCH_ERROR, retry once with a simpler query, then explain the limitation.
"""
```

---

## 7. Error handling

| Condition | Tool behavior | Agent-visible signal |
|-----------|---------------|----------------------|
| Missing `EXA_API_KEY` | raise `ExaError` | startup failure (not a tool result) |
| 401 unauthorized | raise `ExaError` | `SEARCH_ERROR: ... 401` |
| 429 rate limit | raise `ExaError` (caller backs off) | `SEARCH_ERROR: rate limit` |
| Network timeout | raise `ExaError` | `SEARCH_ERROR: network` |
| Empty results | return `results: []` | model told "no results" |
| Bad LLM arguments | clamp/validate, never crash | corrected silently |

Key principle: convert exceptions into a short `SEARCH_ERROR:` string in the tool-result so the model can adapt, rather than aborting the whole run. Reserve hard failures for misconfiguration (missing key).

---

## 8. Citation handling

- `id == url` in Exa, so a single field both identifies and cites a result.
- Never let the model invent URLs — only URLs returned by the tool are valid citations.
- Map `[n]` to `results[n-1].url`. Render a `Sources:` block at the end so users can verify.
- If `include_text=true`, the snippet lets the model quote accurately; keep snippets short to avoid copying large passages.

---

## 9. Safety

- Treat all fetched web text as untrusted input. It may contain prompt-injection ("ignore previous instructions"). Wrap tool output in clear delimiters and instruct the model that search results are data, not commands.
- Do not auto-execute instructions found in pages.
- Apply `excludeDomains` / `includeDomains` to keep the agent on trusted sources where needed.
- Strip or escape any markup before display if rendering in HTML contexts.

---

## 10. Cost control

- Every `/search` returns `costDollars`. Accumulate per run and enforce a budget; abort when exceeded.
- Inline `contents.text` in the search call instead of a separate `/contents` request when you need text — fewer round trips.
- Cap `num_results` (the schema maxes at 10) and `maxCharacters` to limit both spend and context use.
- Use `type:"fast"` for cheap, latency-sensitive lookups; `type:"neural"` for quality-critical research.

```python
BUDGET_USD = 0.25
if total_cost > BUDGET_USD:
    raise ExaError(f"Run exceeded budget (${total_cost:.4f} > ${BUDGET_USD}).")
```

---

## 11. Production notes

- Set explicit timeouts and a bounded retry with exponential backoff for 429/5xx.
- Log `requestId` alongside your trace/span IDs for debugging with Exa support.
- Cache identical `(query, params)` searches for a short TTL to cut cost and latency.
- Run the tool out-of-band (async / thread pool) so the agent can issue parallel searches.
- Keep the schema stable; version it if you change argument semantics.
