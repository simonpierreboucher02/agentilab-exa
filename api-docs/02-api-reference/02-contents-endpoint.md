# Contents Endpoint

## Name & Purpose

The **Contents** endpoint retrieves the contents of specific web pages you already have URLs (or Exa result IDs) for. It returns full text, highlights, and/or AI summaries without performing a search. Use it to:

- Re-fetch or refresh content for results you previously retrieved.
- Extract text/summaries from a known list of URLs.
- Get subpage content, page links, and image links.
- Perform a live crawl when cached content is stale.

## HTTP Method & Path

```
POST https://api.exa.ai/contents
```

## Authentication

```
x-api-key: <EXA_API_KEY>
```

A `Bearer` token in `Authorization` is also accepted. Never hardcode the key.

## Request Headers

| Header | Value | Required |
|---|---|---|
| `x-api-key` | `<EXA_API_KEY>` | Yes (or `Authorization: Bearer <EXA_API_KEY>`) |
| `Content-Type` | `application/json` | Yes |
| `Accept` | `application/json` | Recommended |

## Request Body Schema

```jsonc
{
  "urls": ["https://example.com/a", "https://example.com/b"], // REQUIRED (or "ids")
  "text": { "maxCharacters": 5000, "includeHtmlTags": false },
  "highlights": { "numSentences": 3, "highlightsPerUrl": 2, "query": "key claim" },
  "summary": { "query": "Summarize the methodology", "schema": { /* JSON schema */ } },
  "livecrawl": "fallback",          // "never" | "fallback" | "always" | "auto"
  "livecrawlTimeout": 10000,
  "subpages": 2,
  "subpageTarget": ["about", "pricing"],
  "extras": { "links": 10, "imageLinks": 5 }
}
```

## Parameter Table

| Name | Type | Required | Default | Description |
|---|---|---|---|---|
| `urls` | string[] | **Yes** (or `ids`) | — | URLs to fetch contents for. Accepts Exa result IDs (which equal URLs). |
| `ids` | string[] | Alternative to `urls` | — | Exa result IDs. Equivalent to `urls`. |
| `text` | bool \| object | No | — | `true` for default text, or `{ maxCharacters, includeHtmlTags }`. |
| `highlights` | bool \| object | No | — | `true` for defaults, or `{ numSentences, highlightsPerUrl, query }`. |
| `summary` | bool \| object | No | — | `true` for defaults, or `{ query, schema }` for structured output. |
| `livecrawl` | string enum | No | `"fallback"` (typical) | `never`, `fallback`, `always`, `auto`. Controls live crawling. |
| `livecrawlTimeout` | integer (ms) | No | — | Max time to wait for a live crawl. |
| `subpages` | integer | No | — | Number of subpages to also fetch. |
| `subpageTarget` | string \| string[] | No | — | Hint(s) for which subpages to target (e.g. `"about"`). |
| `extras` | object | No | — | `{ links, imageLinks }` counts of extra links/images to extract. |

> Verification needed: the default value of `livecrawl` and the exact units/limits of `livecrawlTimeout`, `subpages`, and `extras`. Confirm with https://docs.exa.ai

## Response Schema

```jsonc
{
  "requestId": "string",
  "results": [
    {
      "id": "https://example.com/a",   // equals the URL
      "title": "string | null",
      "url": "https://example.com/a",
      "author": "string | null",
      "text": "string",                 // if text requested
      "highlights": ["string"],         // if highlights requested
      "summary": "string",              // if summary requested
      "image": "https://.../og.png",
      "favicon": "https://.../favicon.ico"
    }
  ],
  "costDollars": { "total": 0.001, "contents": 0.001 },
  "statuses": [                          // per-URL fetch status (when present)
    { "id": "https://example.com/a", "status": "success" }
  ]
}
```

> Verification needed: exact shape and possible values of `statuses[]` (e.g. `success`/`error` and any error sub-fields). Confirm with https://docs.exa.ai

## Example Success Response

```json
{
  "requestId": "3a7d9e1f2b4c5d6e7f8091a2b3c4d5e6",
  "results": [
    {
      "id": "https://exa.ai/blog/launch",
      "title": "Introducing Exa",
      "url": "https://exa.ai/blog/launch",
      "author": "Exa Team",
      "text": "Today we are launching Exa, a search engine built for AI...",
      "highlights": ["Exa is a search engine built for AI applications."],
      "summary": "Announcement post describing Exa as an AI-native search engine.",
      "image": "https://exa.ai/og/launch.png",
      "favicon": "https://exa.ai/favicon.ico"
    }
  ],
  "costDollars": { "total": 0.001, "contents": 0.001 },
  "statuses": [
    { "id": "https://exa.ai/blog/launch", "status": "success" }
  ]
}
```

## Example Error Response

```json
{
  "requestId": "9f8e7d6c5b4a39281706f5e4d3c2b1a0",
  "error": "Validation error: Required at \"urls\"",
  "tag": "INVALID_REQUEST_BODY"
}
```

## curl

```bash
curl -X POST https://api.exa.ai/contents \
  -H "x-api-key: $EXA_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "urls": ["https://exa.ai/blog/launch", "https://arxiv.org/abs/2401.01234"],
    "text": { "maxCharacters": 5000 },
    "summary": { "query": "What is the main point?" },
    "livecrawl": "fallback"
  }'
```

## JavaScript (fetch)

```javascript
const res = await fetch("https://api.exa.ai/contents", {
  method: "POST",
  headers: {
    "x-api-key": process.env.EXA_API_KEY,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    urls: ["https://exa.ai/blog/launch"],
    text: { maxCharacters: 5000 },
    summary: true,
    livecrawl: "fallback",
  }),
});

if (!res.ok) {
  const err = await res.json();
  throw new Error(`Exa contents failed (${res.status}): ${err.tag} - ${err.error}`);
}

const data = await res.json();
for (const r of data.results) {
  console.log(r.url, "->", r.summary);
}
```

## Python (requests)

```python
import os
import requests

resp = requests.post(
    "https://api.exa.ai/contents",
    headers={
        "x-api-key": os.environ["EXA_API_KEY"],
        "Content-Type": "application/json",
    },
    json={
        "urls": ["https://exa.ai/blog/launch"],
        "text": {"maxCharacters": 5000},
        "summary": True,
        "livecrawl": "fallback",
    },
    timeout=30,
)
resp.raise_for_status()
data = resp.json()
for r in data["results"]:
    print(r["url"], "->", r.get("summary"))
```

### Python SDK (`exa-py`)

```python
from exa_py import Exa
exa = Exa(os.environ["EXA_API_KEY"])

result = exa.get_contents(
    ["https://exa.ai/blog/launch"],
    text={"max_characters": 5000},
    summary=True,
    livecrawl="fallback",
)
```

## TypeScript Types

```typescript
interface ContentsRequest {
  urls?: string[];
  ids?: string[];
  text?: boolean | { maxCharacters?: number; includeHtmlTags?: boolean };
  highlights?: boolean | { numSentences?: number; highlightsPerUrl?: number; query?: string };
  summary?: boolean | { query?: string; schema?: Record<string, unknown> };
  livecrawl?: "never" | "fallback" | "always" | "auto";
  livecrawlTimeout?: number;
  subpages?: number;
  subpageTarget?: string | string[];
  extras?: { links?: number; imageLinks?: number };
}

interface ContentsResult {
  id: string;
  title: string | null;
  url: string;
  author?: string | null;
  text?: string;
  highlights?: string[];
  summary?: string;
  image?: string;
  favicon?: string;
}

interface ContentStatus {
  id: string;
  status: string; // e.g. "success" | "error"  (Verification needed)
}

interface ContentsResponse {
  requestId: string;
  results: ContentsResult[];
  costDollars: { total: number; contents?: number };
  statuses?: ContentStatus[];
}
```

## Common Mistakes

| Mistake | Fix |
|---|---|
| Providing neither `urls` nor `ids`. | One of them is required; otherwise `400 INVALID_REQUEST_BODY`. |
| Expecting content fields without requesting them. | Set `text`, `highlights`, or `summary` explicitly. |
| Assuming all URLs always succeed. | Inspect `statuses[]`; some URLs may fail to crawl. |
| Forcing `livecrawl: "always"` on every call. | Increases latency and cost; prefer `fallback` unless freshness is critical. |
| Passing a single string instead of an array. | `urls`/`ids` must be arrays. |

## Best Practices

- Reuse the result `id` (= URL) from `/search` directly as `urls` input.
- Batch multiple URLs in one request to amortize overhead.
- Use `livecrawl: "fallback"` to get cached speed with a live fallback when stale.
- Use `summary.schema` to coerce summaries into structured JSON for downstream parsing.
- Limit `text.maxCharacters` when feeding LLMs to control token usage.

## Production Notes

- Handle partial failures: iterate `statuses[]` and retry only the failed URLs.
- Set `livecrawlTimeout` to bound latency in user-facing paths.
- Log `requestId` and `costDollars.total` per request.
- For large URL lists, chunk requests to stay within plan limits and keep payloads manageable.

## Security Notes

- Validate that user-supplied URLs are permitted (SSRF/abuse protection) before forwarding to Exa.
- Keep `EXA_API_KEY` server-side; never expose it to clients.
- Strip or sanitize fetched HTML if you render it; `includeHtmlTags: true` returns markup.
