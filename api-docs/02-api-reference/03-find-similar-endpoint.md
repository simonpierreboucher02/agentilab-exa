# Find Similar Endpoint

## Name & Purpose

The **Find Similar** endpoint takes a single URL and returns web pages that are semantically similar to it. Use it to:

- Discover competitors or comparable companies from one company URL.
- Find related articles, papers, or products.
- Expand a seed source into a cluster of related sources.
- Build "more like this" recommendations.

## HTTP Method & Path

```
POST https://api.exa.ai/findSimilar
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
  "url": "https://example.com",            // REQUIRED
  "numResults": 10,
  "includeDomains": ["techcrunch.com"],
  "excludeDomains": ["example.com"],
  "startPublishedDate": "2024-01-01T00:00:00.000Z",
  "endPublishedDate": "2024-12-31T23:59:59.999Z",
  "includeText": ["funding round"],
  "excludeText": ["job posting"],
  "excludeSourceDomain": true,             // drop results from the input URL's domain
  "contents": {
    "text": { "maxCharacters": 2000 },
    "highlights": true,
    "summary": true
  }
}
```

## Parameter Table

| Name | Type | Required | Default | Description |
|---|---|---|---|---|
| `url` | string | **Yes** | — | The seed URL to find similar pages for. |
| `numResults` | integer | No | `10` | Number of similar results to return. |
| `includeDomains` | string[] | No | — | Only return results from these domains. |
| `excludeDomains` | string[] | No | — | Never return results from these domains. |
| `startPublishedDate` | string (ISO 8601) | No | — | Results published on/after this date. |
| `endPublishedDate` | string (ISO 8601) | No | — | Results published on/before this date. |
| `includeText` | string[] | No | — | Result pages must contain the given phrase. |
| `excludeText` | string[] | No | — | Result pages containing the given phrase are dropped. |
| `excludeSourceDomain` | boolean | No | `false` | If `true`, exclude pages from the same domain as `url`. |
| `contents` | object | No | — | Inline content retrieval. See [contents object](./06-common-request-parameters.md). |

## Response Schema

```jsonc
{
  "requestId": "string",
  "results": [
    {
      "id": "https://similar.com/page",   // equals the URL
      "title": "string | null",
      "url": "https://similar.com/page",
      "publishedDate": "2024-05-10T00:00:00.000Z",
      "author": "string | null",
      "score": 0.83
      // plus text/highlights/summary/image/favicon if contents requested
    }
  ],
  "costDollars": { "total": 0.005, "search": { "neural": 0.005 } },
  "searchTime": 298.7
}
```

## Example Success Response

```json
{
  "requestId": "c4d5e6f70819a2b3c4d5e6f7081920a3",
  "results": [
    {
      "id": "https://www.anthropic.com",
      "title": "Anthropic",
      "url": "https://www.anthropic.com",
      "publishedDate": "2023-11-02T00:00:00.000Z",
      "author": null,
      "score": 0.8421
    },
    {
      "id": "https://www.cohere.com",
      "title": "Cohere",
      "url": "https://www.cohere.com",
      "publishedDate": "2023-09-15T00:00:00.000Z",
      "author": null,
      "score": 0.8013
    }
  ],
  "costDollars": { "total": 0.005, "search": { "neural": 0.005 } },
  "searchTime": 271.04
}
```

## Example Error Response

```json
{
  "requestId": "a1b2c3d4e5f60718293a4b5c6d7e8f90",
  "error": "Validation error: Required at \"url\"",
  "tag": "INVALID_REQUEST_BODY"
}
```

## curl

```bash
curl -X POST https://api.exa.ai/findSimilar \
  -H "x-api-key: $EXA_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "url": "https://openai.com",
    "numResults": 5,
    "excludeSourceDomain": true,
    "contents": { "summary": true }
  }'
```

## JavaScript (fetch)

```javascript
const res = await fetch("https://api.exa.ai/findSimilar", {
  method: "POST",
  headers: {
    "x-api-key": process.env.EXA_API_KEY,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    url: "https://openai.com",
    numResults: 5,
    excludeSourceDomain: true,
    contents: { summary: true },
  }),
});

if (!res.ok) {
  const err = await res.json();
  throw new Error(`Exa findSimilar failed (${res.status}): ${err.tag} - ${err.error}`);
}

const data = await res.json();
for (const r of data.results) {
  console.log(r.score.toFixed(3), r.title, r.url);
}
```

## Python (requests)

```python
import os
import requests

resp = requests.post(
    "https://api.exa.ai/findSimilar",
    headers={
        "x-api-key": os.environ["EXA_API_KEY"],
        "Content-Type": "application/json",
    },
    json={
        "url": "https://openai.com",
        "numResults": 5,
        "excludeSourceDomain": True,
        "contents": {"summary": True},
    },
    timeout=30,
)
resp.raise_for_status()
data = resp.json()
for r in data["results"]:
    print(round(r["score"], 3), r["title"], r["url"])
```

### Python SDK (`exa-py`)

```python
from exa_py import Exa
exa = Exa(os.environ["EXA_API_KEY"])

result = exa.find_similar(
    "https://openai.com",
    num_results=5,
    exclude_source_domain=True,
)
```

## TypeScript Types

```typescript
interface FindSimilarRequest {
  url: string;
  numResults?: number;
  includeDomains?: string[];
  excludeDomains?: string[];
  startPublishedDate?: string;
  endPublishedDate?: string;
  includeText?: string[];
  excludeText?: string[];
  excludeSourceDomain?: boolean;
  contents?: ContentsRequest; // see search endpoint types
}

interface FindSimilarResult {
  id: string;
  title: string | null;
  url: string;
  publishedDate?: string;
  author?: string | null;
  score: number;
  text?: string;
  highlights?: string[];
  summary?: string;
  image?: string;
  favicon?: string;
}

interface FindSimilarResponse {
  requestId: string;
  results: FindSimilarResult[];
  costDollars: { total: number; search?: { neural?: number; keyword?: number } };
  searchTime: number;
}
```

## Common Mistakes

| Mistake | Fix |
|---|---|
| Omitting `url`. | `url` is required; otherwise `400 INVALID_REQUEST_BODY`. |
| Getting results from the seed domain. | Set `excludeSourceDomain: true`. |
| Passing a search query instead of a URL. | This endpoint takes a URL; use `/search` for queries. |
| Expecting content fields by default. | Request them via `contents`. |

## Best Practices

- Set `excludeSourceDomain: true` for competitor/recommendation use cases.
- Combine with `includeDomains`/date filters to constrain the similarity space.
- Use `score` to threshold weak matches before displaying them.
- Pull `contents.summary` to give users context on why a result is similar.

## Production Notes

- The seed `url` must be crawlable/known to Exa; obscure or blocked URLs may return fewer results.
- Log `requestId` and `costDollars.total`.
- Retry `429`/`5xx` with backoff; do not retry `400`/`401`.

## Security Notes

- Validate user-supplied seed URLs (SSRF/abuse protection).
- Keep `EXA_API_KEY` server-side.
- Sanitize any rendered content.
