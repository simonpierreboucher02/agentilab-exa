# Common Response Fields

This page explains the response fields shared across Exa API endpoints (`/search`, `/contents`, `/findSimilar`, `/answer`, `/research/v1`). For per-endpoint full schemas, see each endpoint page.

## Field Overview

| Field | Type | Endpoints | Meaning |
|---|---|---|---|
| `requestId` | string | all | Unique ID for the request. Log it for debugging/support. |
| `resolvedSearchType` | enum | `/search` | The search type Exa actually ran (`neural`/`keyword`/etc.). |
| `results` | array | `/search`, `/contents`, `/findSimilar` | The result objects. |
| `results[].id` | string | search/contents/similar | Result identifier — **equals the URL**. |
| `results[].url` | string | search/contents/similar | Canonical URL. |
| `results[].title` | string \| null | search/contents/similar | Page title (may be null). |
| `results[].author` | string \| null | search/contents/similar | Author (may be null). |
| `results[].publishedDate` | string (ISO 8601) | search/similar | Publish date when known. |
| `results[].score` | number | search (neural)/similar | Relevance/similarity score. |
| `results[].text` | string | when requested | Full page text. |
| `results[].highlights` | string[] | when requested | Relevant snippets. |
| `results[].highlightScores` | number[] | when requested | Scores parallel to `highlights`. |
| `results[].summary` | string | when requested | AI summary. |
| `results[].image` | string | search/contents/similar | Representative/OG image URL. |
| `results[].favicon` | string | search/contents/similar | Favicon URL. |
| `answer` | string | `/answer` | Generated answer with `[n]` citation markers. |
| `citations` | array | `/answer` | Cited sources (same shape as results plus optional `text`). |
| `costDollars` | object | all | Cost breakdown for the request. |
| `searchTime` | number (ms) | `/search`, `/findSimilar` | Server-side search time. |
| `statuses` | array | `/contents` | Per-URL fetch status. |

## `requestId`

A unique identifier for each API call, present in success and error responses. Always log it; Exa support uses it to trace requests.

## `resolvedSearchType` (search only)

When you send `type: "auto"`, Exa decides whether to run neural or keyword search. `resolvedSearchType` reports what was actually used, which is useful for relevance debugging.

## `results[].id` equals the URL

The result `id` is identical to the result `url`. You can pass either back to `/contents` or `/findSimilar`. There is no separate opaque document ID to manage.

```jsonc
{ "id": "https://arxiv.org/abs/2401.01234", "url": "https://arxiv.org/abs/2401.01234" }
```

## `score`

A numeric relevance (search) or similarity (findSimilar) score. Higher means more relevant/similar. It is most meaningful for **neural** results; keyword searches may not produce a comparable score. Use it for thresholding/ranking within a single response, not as an absolute cross-query metric.

## `text` vs `highlights` vs `summary`

These three are different ways to get page content, and they only appear when requested via `contents`.

| Field | What it is | Best for | Cost/size |
|---|---|---|---|
| `text` | Full (optionally capped) page text. | Full-context RAG, archiving. | Largest. |
| `highlights` | Top relevant sentences/snippets, with `highlightScores`. | Quick relevance preview, low-token LLM input. | Small. |
| `summary` | AI-generated summary (optionally structured via schema). | Human-readable gist, structured extraction. | Medium (LLM cost). |

Pick the minimum you need. You can request more than one, but each adds cost and payload.

## `publishedDate`, `image`, `favicon`

- `publishedDate`: ISO 8601 publish date when Exa can determine it; may be absent.
- `image`: a representative image (often the Open Graph image); useful for cards/UI.
- `favicon`: site favicon URL; useful for source badges in UI.

## `answer` and `citations` (Answer endpoint)

- `answer` is the generated text containing **1-based** citation markers like `[1]`, `[2]`.
- `citations[]` is the ordered list of sources. Map `[n]` to `citations[n-1]`.
- Each citation has the usual result fields plus optional `text` (only when the request set `text: true`).

```javascript
// Render answer with linked citations
const linked = data.answer.replace(/\[(\d+)\]/g, (m, n) => {
  const c = data.citations[Number(n) - 1];
  return c ? `<a href="${c.url}">[${n}]</a>` : m;
});
```

## `costDollars`

Every response includes a `costDollars` object so you can track spend per request.

```jsonc
{
  "costDollars": {
    "total": 0.0065,
    "search": { "neural": 0.005 },   // or "keyword"
    "contents": 0.0015
  }
}
```

- `total` is the billed amount for the request.
- `search.neural` / `search.keyword` break out the search portion.
- `contents` breaks out the content-retrieval portion (text/highlights/summary).

See [09-rate-limits-and-costs](./09-rate-limits-and-costs.md) for monitoring spend programmatically.

## `searchTime`

Server-side time (milliseconds) spent on the search. Diagnostic only; not your network round-trip time.

## `statuses` (Contents endpoint)

Per-URL fetch outcome, letting you detect partial failures and retry only the URLs that failed.

```jsonc
{ "statuses": [ { "id": "https://a.com", "status": "success" } ] }
```

> Verification needed: exact `status` values and any error sub-fields. Confirm with https://docs.exa.ai

## TypeScript Union Type for Responses

```typescript
type ExaSearchType = "auto" | "neural" | "keyword" | "fast";

interface CostDollars {
  total: number;
  search?: { neural?: number; keyword?: number };
  contents?: number;
}

interface BaseResult {
  id: string;            // equals url
  url: string;
  title: string | null;
  author?: string | null;
  publishedDate?: string;
  score?: number;
  text?: string;
  highlights?: string[];
  highlightScores?: number[];
  summary?: string;
  image?: string;
  favicon?: string;
}

interface SearchResponse {
  requestId: string;
  resolvedSearchType: ExaSearchType;
  results: BaseResult[];
  searchTime: number;
  costDollars: CostDollars;
}

interface ContentStatus { id: string; status: string }
interface ContentsResponse {
  requestId: string;
  results: BaseResult[];
  costDollars: CostDollars;
  statuses?: ContentStatus[];
}

interface FindSimilarResponse {
  requestId: string;
  results: BaseResult[];
  searchTime: number;
  costDollars: CostDollars;
}

interface AnswerResponse {
  requestId: string;
  answer: string;
  citations: (BaseResult & { text?: string })[];
  costDollars: CostDollars;
}

interface ErrorResponse {
  requestId: string;
  error: string;
  tag: string;           // e.g. "INVALID_API_KEY" | "INVALID_REQUEST_BODY"
}

// Discriminated by the presence of `error`.
type ExaResponse =
  | SearchResponse
  | ContentsResponse
  | FindSimilarResponse
  | AnswerResponse
  | ErrorResponse;

function isError(r: ExaResponse): r is ErrorResponse {
  return (r as ErrorResponse).error !== undefined;
}
```

## Best Practices

- Always log `requestId`.
- Read `costDollars.total` on every response to track spend.
- Use optional chaining: many fields (`title`, `author`, `score`, content fields) can be absent/null.
- For Answer, map citation markers `[n]` to `citations[n-1]` (1-based).
- Treat `score` as a within-response signal, not an absolute metric.

## Security Notes

- Result `text`/`summary`/`image` come from third-party pages — treat as untrusted and sanitize before rendering.
- Do not expose raw `requestId`/internal cost data to end users unless intended.
