# Your First Request

This page walks you through making your first call to the Exa `/search` endpoint with curl, the Python SDK, and the JavaScript/TypeScript SDK. It then explains every field in the response so you know exactly what you received and what it cost.

## Summary

The core Exa endpoint is `POST https://api.exa.ai/search`. You send a JSON body with a `query` and options; you receive a JSON object with a `results` array plus metadata and a `costDollars` object. The SDKs (`exa-py` for Python, `exa-js` for JavaScript) wrap this for you and can fetch page contents in the same call.

## Core concept: search and contents

Exa can do two related things in one request:

1. **Search** — find relevant URLs for your `query` using neural, keyword, or `auto` search.
2. **Contents** — return the page `text`, `highlights`, and/or `summary` for each result.

When you include a `contents` object (or use the SDK's "search and contents" helper), Exa returns the page content alongside each result, saving you a second fetch.

## When it matters

This is the call you make most often. Getting comfortable with the request body and the response shape now will make every later page — content retrieval, filters, similarity search — easier to follow.

## The search type

The `type` field controls the search strategy:

| `type` | Behavior |
|---|---|
| `auto` | Exa picks the best strategy per query (recommended default) |
| `neural` | Embeddings-based semantic search |
| `keyword` | Traditional keyword search |

The response field `resolvedSearchType` tells you which strategy Exa actually used (useful when you send `auto`).

## Example 1 — curl

```bash
export EXA_API_KEY="your_api_key_here"

curl -s -X POST https://api.exa.ai/search \
  -H "x-api-key: $EXA_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "query": "latest research on LLMs",
    "numResults": 3,
    "type": "auto",
    "contents": { "text": true }
  }'
```

## Example 2 — Python SDK

Install the SDK:

```bash
pip install exa-py
```

Make the call. `search_and_contents` performs the search and retrieves page text in one round trip:

```python
import os
from exa_py import Exa

exa = Exa(os.environ["EXA_API_KEY"])

# Search and fetch text content together
result = exa.search_and_contents(
    "latest research on LLMs",
    num_results=3,
    type="auto",
    text=True,
)

for r in result.results:
    print(r.title)
    print(r.url)
    print((r.text or "")[:200], "...")
    print("-" * 40)
```

If you only want URLs and metadata without page content, use `search` instead:

```python
result = exa.search("latest research on LLMs", num_results=3, type="auto")
for r in result.results:
    print(r.title, "->", r.url)
```

## Example 3 — JavaScript / TypeScript SDK

Install the SDK:

```bash
npm i exa-js
```

Use `searchAndContents` to combine search with content retrieval:

```javascript
import Exa from "exa-js";

const exa = new Exa(process.env.EXA_API_KEY);

const result = await exa.searchAndContents("latest research on LLMs", {
  numResults: 3,
  type: "auto",
  text: true,
});

for (const r of result.results) {
  console.log(r.title);
  console.log(r.url);
  console.log((r.text ?? "").slice(0, 200), "...");
  console.log("-".repeat(40));
}
```

For search-only:

```javascript
const result = await exa.search("latest research on LLMs", { numResults: 3, type: "auto" });
result.results.forEach((r) => console.log(r.title, "->", r.url));
```

## Reading the response

A `/search` response looks like this:

```json
{
  "requestId": "f3c1...",
  "resolvedSearchType": "neural",
  "results": [
    {
      "id": "https://example.com/paper",
      "title": "A Survey of Large Language Models",
      "url": "https://example.com/paper",
      "publishedDate": "2024-09-01",
      "author": "Jane Doe",
      "text": "Full or partial page text when contents.text was requested...",
      "highlights": ["relevant snippet 1", "relevant snippet 2"],
      "summary": "An AI-generated summary when requested...",
      "image": "https://example.com/thumb.png",
      "favicon": "https://example.com/favicon.ico",
      "score": 0.42
    }
  ],
  "searchTime": 412.5,
  "costDollars": { "total": 0.005, "search": { "neural": 0.005 } }
}
```

### Top-level fields

| Field | Type | Meaning |
|---|---|---|
| `requestId` | string | Unique ID for this request; include it in support reports |
| `resolvedSearchType` | string | The strategy Exa actually used (`neural`/`keyword`) |
| `results` | array | The matched pages (see below) |
| `searchTime` | number | Server-side time in milliseconds |
| `costDollars` | object | Exact cost of this call |

### Result fields

| Field | Type | Meaning |
|---|---|---|
| `id` | string | Stable identifier for the result (often the URL) |
| `title` | string | Page title |
| `url` | string | Page URL |
| `publishedDate` | string \| null | Publication date when known |
| `author` | string \| null | Author when known |
| `text` | string? | Page text — present only when `contents.text` was requested |
| `highlights` | string[]? | Relevant snippets — present only when highlights were requested |
| `summary` | string? | AI summary — present only when a summary was requested |
| `image` | string | Representative image URL |
| `favicon` | string | Site favicon URL |
| `score` | number? | Relevance score (present for neural results) |

### Reading `costDollars`

```json
"costDollars": { "total": 0.005, "search": { "neural": 0.005 } }
```

- `total` — the full charge for this request. Log this on every call.
- `search.neural` — the portion attributed to neural search. Other line items appear when you request additional content features.

## Common mistakes

| Mistake | Symptom | Fix |
|---|---|---|
| Expecting `text` without requesting it | `text` is missing/undefined | Pass `contents: { text: true }` or use the SDK's "and contents" helper |
| Assuming `publishedDate`/`author` always exist | `null` values crash code | Treat them as nullable |
| Camel vs snake case confusion | Wrong field names | REST uses `numResults`; Python SDK uses `num_results` |
| Sending `type` Exa does not support | 400 `INVALID_REQUEST_BODY` | Use `auto`, `neural`, or `keyword` |
| Not checking HTTP status before parsing | Crash on error bodies | Check status, branch on `tag` |

## Best practices

- Start with `type: "auto"` and only switch to `neural`/`keyword` if you have a reason.
- Request the **minimum** content you need (`text`, `highlights`, or `summary`) — each adds cost.
- Always read `costDollars.total` and log it.
- Keep `requestId` in your logs for troubleshooting.
- Treat `text`, `summary`, `highlights`, `publishedDate`, and `author` as optional/nullable.

## Production notes

Wrap the call in a timeout and a small retry policy for transient network/5xx errors (see [05-local-development-setup.md](./05-local-development-setup.md) and [06-production-setup.md](./06-production-setup.md)). Never call Exa directly from a browser; route through your backend. Aggregate `costDollars.total` across requests to monitor spend, and alert if it spikes. See the [production patterns](../05-production-patterns/) section.

## Next steps

- [Environment variables](./04-environment-variables.md) — manage `EXA_API_KEY` across environments.
- [Local development setup](./05-local-development-setup.md) — runnable starter projects.
