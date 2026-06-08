# Search Endpoint

## Name & Purpose

The **Search** endpoint is the primary entry point of the Exa API. It accepts a natural-language or keyword query and returns a ranked list of web results. Optionally, it can return page **contents** (full text, highlights, summaries) in the same request, so you do not need a separate call to `/contents`.

Use this endpoint when you want to:

- Find web pages relevant to a meaning-based query (neural search over embeddings).
- Perform traditional keyword matching.
- Retrieve page content alongside results in one round trip.
- Filter results by domain, publish date, crawl date, text inclusion/exclusion, category, or user location.

## HTTP Method & Path

```
POST https://api.exa.ai/search
```

## Authentication

Authenticate with your Exa API key in the `x-api-key` header. A `Bearer` token in the `Authorization` header is also accepted.

```
x-api-key: <EXA_API_KEY>
```

> Never hardcode your API key. Load it from an environment variable or a secret manager.

## Request Headers

| Header | Value | Required |
|---|---|---|
| `x-api-key` | `<EXA_API_KEY>` | Yes (or `Authorization: Bearer <EXA_API_KEY>`) |
| `Content-Type` | `application/json` | Yes |
| `Accept` | `application/json` | Recommended |

## Request Body Schema

```jsonc
{
  "query": "string",                       // REQUIRED
  "type": "auto",                          // "auto" | "neural" | "keyword" | "fast"
  "category": "research paper",            // optional content category
  "numResults": 10,                        // optional
  "includeDomains": ["arxiv.org"],         // optional
  "excludeDomains": ["pinterest.com"],     // optional
  "startPublishedDate": "2024-01-01T00:00:00.000Z",  // ISO 8601
  "endPublishedDate":   "2024-12-31T23:59:59.999Z",  // ISO 8601
  "startCrawlDate":     "2024-01-01T00:00:00.000Z",  // ISO 8601
  "endCrawlDate":       "2024-12-31T23:59:59.999Z",  // ISO 8601
  "includeText": ["large language model"], // must appear in page
  "excludeText": ["press release"],        // must not appear in page
  "userLocation": "US",                    // 2-letter country code

  "contents": {
    "text": { "maxCharacters": 3000, "includeHtmlTags": false },
    "highlights": { "numSentences": 3, "highlightsPerUrl": 2, "query": "key findings" },
    "summary": { "query": "What is the main contribution?" },
    "livecrawl": "fallback",               // "never" | "fallback" | "always" | "auto"
    "livecrawlTimeout": 10000,
    "subpages": 1,
    "subpageTarget": "about",
    "extras": { "links": 5, "imageLinks": 5 }
  }
}
```

## Parameter Table

| Name | Type | Required | Default | Description |
|---|---|---|---|---|
| `query` | string | **Yes** | — | The search query. Natural language works best for neural/auto. |
| `type` | string enum | No | `"auto"` | `neural` (embeddings/meaning), `keyword` (traditional), `fast` (lower latency), `auto` (Exa decides). |
| `category` | string | No | — | Focus on a content type, e.g. `company`, `research paper`, `news`, `pdf`, `github`, `tweet`, `personal site`, `linkedin profile`, `financial report`. |
| `numResults` | integer | No | `10` | Number of results. Max ~100 but plan-limited. |
| `includeDomains` | string[] | No | — | Only return results from these domains. |
| `excludeDomains` | string[] | No | — | Never return results from these domains. |
| `startPublishedDate` | string (ISO 8601) | No | — | Results published on/after this date. |
| `endPublishedDate` | string (ISO 8601) | No | — | Results published on/before this date. |
| `startCrawlDate` | string (ISO 8601) | No | — | Results crawled on/after this date. |
| `endCrawlDate` | string (ISO 8601) | No | — | Results crawled on/before this date. |
| `includeText` | string[] | No | — | Each result page must contain the given phrase. |
| `excludeText` | string[] | No | — | Result pages containing the given phrase are dropped. |
| `userLocation` | string | No | — | 2-letter country code to localize results. |
| `contents` | object | No | — | Inline content retrieval. See [contents object](./06-common-request-parameters.md). |

> Verification needed: exact list of valid `category` values, the maximum `numResults` per plan, the maximum length/number of `includeText`/`excludeText` phrases, and the accepted form of `userLocation`. Confirm with https://docs.exa.ai

### `category` valid values

> Verification needed: confirm the complete enumerated list with https://docs.exa.ai. Known values include: `company`, `research paper`, `news`, `pdf`, `github`, `tweet`, `personal site`, `linkedin profile`, `financial report`.

## Response Schema

```jsonc
{
  "requestId": "string",
  "resolvedSearchType": "neural",          // the type Exa actually used
  "results": [
    {
      "id": "https://example.com/page",    // equals the URL
      "title": "string | null",
      "url": "https://example.com/page",
      "publishedDate": "2024-05-10T00:00:00.000Z",
      "author": "string | null",
      "score": 0.187,                       // present for neural results
      "text": "string",                     // only if contents.text requested
      "highlights": ["string"],             // only if contents.highlights requested
      "highlightScores": [0.42],            // parallel to highlights
      "summary": "string",                  // only if contents.summary requested
      "image": "https://.../og.png",
      "favicon": "https://.../favicon.ico"
    }
  ],
  "searchTime": 412.5,                       // milliseconds
  "costDollars": {
    "total": 0.006,
    "search": { "neural": 0.005 },
    "contents": 0.001
  }
}
```

> Note: each result's `id` is identical to its `url`. You can pass either to `/contents`.

## Example Success Response

```json
{
  "requestId": "b1f9c2a47e3d4f0a9c8e1d2f3a4b5c6d",
  "resolvedSearchType": "neural",
  "results": [
    {
      "id": "https://arxiv.org/abs/2401.01234",
      "title": "Scaling Laws for Retrieval-Augmented Language Models",
      "url": "https://arxiv.org/abs/2401.01234",
      "publishedDate": "2024-01-08T00:00:00.000Z",
      "author": "J. Smith, A. Lee",
      "score": 0.2143,
      "text": "We study how retrieval augmentation changes the scaling behavior of...",
      "highlights": [
        "Retrieval reduces the parameter count needed to reach a fixed perplexity."
      ],
      "highlightScores": [0.51],
      "summary": "The paper shows retrieval augmentation shifts scaling curves favorably.",
      "image": "https://arxiv.org/static/og-image.png",
      "favicon": "https://arxiv.org/favicon.ico"
    }
  ],
  "searchTime": 387.42,
  "costDollars": {
    "total": 0.0065,
    "search": { "neural": 0.005 },
    "contents": 0.0015
  }
}
```

## Example Error Response

```json
{
  "requestId": "f0e1d2c3b4a5968778695a4b3c2d1e0f",
  "error": "Validation error: Required at \"query\"",
  "tag": "INVALID_REQUEST_BODY"
}
```

## curl

```bash
curl -X POST https://api.exa.ai/search \
  -H "x-api-key: $EXA_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "query": "latest research on retrieval augmented generation",
    "type": "neural",
    "category": "research paper",
    "numResults": 5,
    "startPublishedDate": "2024-01-01T00:00:00.000Z",
    "contents": {
      "text": { "maxCharacters": 2000 },
      "highlights": { "numSentences": 2, "highlightsPerUrl": 1 },
      "summary": true
    }
  }'
```

## JavaScript (fetch)

```javascript
const res = await fetch("https://api.exa.ai/search", {
  method: "POST",
  headers: {
    "x-api-key": process.env.EXA_API_KEY,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    query: "latest research on retrieval augmented generation",
    type: "neural",
    numResults: 5,
    contents: {
      text: { maxCharacters: 2000 },
      highlights: { numSentences: 2 },
      summary: true,
    },
  }),
});

if (!res.ok) {
  const err = await res.json();
  throw new Error(`Exa search failed (${res.status}): ${err.tag} - ${err.error}`);
}

const data = await res.json();
for (const r of data.results) {
  console.log(r.score?.toFixed(3), r.title, r.url);
}
console.log("Cost $", data.costDollars.total);
```

## Python (requests)

```python
import os
import requests

resp = requests.post(
    "https://api.exa.ai/search",
    headers={
        "x-api-key": os.environ["EXA_API_KEY"],
        "Content-Type": "application/json",
    },
    json={
        "query": "latest research on retrieval augmented generation",
        "type": "neural",
        "numResults": 5,
        "contents": {
            "text": {"maxCharacters": 2000},
            "highlights": {"numSentences": 2},
            "summary": True,
        },
    },
    timeout=30,
)
resp.raise_for_status()
data = resp.json()

for r in data["results"]:
    print(round(r.get("score", 0), 3), r["title"], r["url"])
print("Cost $", data["costDollars"]["total"])
```

### Python SDK (`exa-py`)

```python
from exa_py import Exa
exa = Exa(os.environ["EXA_API_KEY"])

# Search only
result = exa.search("retrieval augmented generation", type="neural", num_results=5)

# Search + contents in one call
result = exa.search_and_contents(
    "retrieval augmented generation",
    type="neural",
    num_results=5,
    text={"max_characters": 2000},
    highlights=True,
    summary=True,
)
```

## TypeScript Types

```typescript
type ExaSearchType = "auto" | "neural" | "keyword" | "fast";
type Livecrawl = "never" | "fallback" | "always" | "auto";

interface ContentsTextOptions {
  maxCharacters?: number;
  includeHtmlTags?: boolean;
}
interface ContentsHighlightsOptions {
  numSentences?: number;
  highlightsPerUrl?: number;
  query?: string;
}
interface ContentsSummaryOptions {
  query?: string;
  schema?: Record<string, unknown>;
}
interface ContentsExtras {
  links?: number;
  imageLinks?: number;
}
interface ContentsRequest {
  text?: boolean | ContentsTextOptions;
  highlights?: boolean | ContentsHighlightsOptions;
  summary?: boolean | ContentsSummaryOptions;
  livecrawl?: Livecrawl;
  livecrawlTimeout?: number;
  subpages?: number;
  subpageTarget?: string | string[];
  extras?: ContentsExtras;
}

interface SearchRequest {
  query: string;
  type?: ExaSearchType;
  category?: string;
  numResults?: number;
  includeDomains?: string[];
  excludeDomains?: string[];
  startPublishedDate?: string;
  endPublishedDate?: string;
  startCrawlDate?: string;
  endCrawlDate?: string;
  includeText?: string[];
  excludeText?: string[];
  userLocation?: string;
  contents?: ContentsRequest;
}

interface SearchResult {
  id: string;
  title: string | null;
  url: string;
  publishedDate?: string;
  author?: string | null;
  score?: number;
  text?: string;
  highlights?: string[];
  highlightScores?: number[];
  summary?: string;
  image?: string;
  favicon?: string;
}

interface CostDollars {
  total: number;
  search?: { neural?: number; keyword?: number };
  contents?: number;
}

interface SearchResponse {
  requestId: string;
  resolvedSearchType: ExaSearchType;
  results: SearchResult[];
  searchTime: number;
  costDollars: CostDollars;
}
```

## Common Mistakes

| Mistake | Fix |
|---|---|
| Omitting `query`. | `query` is the only required field; a `400 INVALID_REQUEST_BODY` is returned otherwise. |
| Expecting `text`/`highlights`/`summary` without requesting them. | Those fields only appear when `contents` requests them. |
| Sending dates as `YYYY-MM-DD` and expecting time precision. | Use full ISO 8601 with timezone, e.g. `2024-01-01T00:00:00.000Z`. |
| Putting domains with `https://` prefix in `includeDomains`. | Use bare domains, e.g. `"arxiv.org"`. |
| Relying on `score` for keyword searches. | `score` is primarily meaningful for neural results. |
| Setting `numResults` very high to "get everything". | Higher result counts cost more and are plan-limited. |

## Best Practices

- Start with `type: "auto"` and let Exa pick neural vs keyword; switch to `fast` for latency-sensitive paths.
- Request only the content you need (`text` OR `highlights` OR `summary`) to reduce cost and payload size.
- Cap `text.maxCharacters` to control payload size and token usage when feeding an LLM.
- Use `includeDomains`/`excludeDomains` and date filters to sharpen relevance instead of over-fetching.
- Read `resolvedSearchType` to understand what Exa actually ran, useful for debugging relevance.

## Production Notes

- Always check `res.ok` / `raise_for_status()` and parse the `tag` field to branch error handling.
- Set a client-side timeout (30s suggested); requesting `contents` with `livecrawl: "always"` increases latency.
- Log `requestId` for every call so Exa support can trace issues.
- Track `costDollars.total` per request to monitor spend (see [09-rate-limits-and-costs](./09-rate-limits-and-costs.md)).
- Implement retry with backoff for `429` and `5xx`; do not retry `400`/`401`.

## Security Notes

- Load `EXA_API_KEY` from environment variables or a secret manager; never commit it.
- Treat the key as a server-side secret. Do not call `/search` directly from untrusted browser code; proxy through your backend.
- Sanitize and validate any user-supplied `query`, `includeDomains`, and `includeText` before forwarding.
- Restrict and rotate keys; scope keys per environment (dev/staging/prod).
