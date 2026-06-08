# Common Request Parameters

This page documents parameters and request conventions shared across multiple Exa API endpoints (`/search`, `/contents`, `/findSimilar`, `/answer`, `/research/v1`). See each endpoint page for the full, endpoint-specific list.

## Base URL & Method

- Base URL: `https://api.exa.ai`
- All endpoints use **POST** (except polling a research job, which uses **GET**).
- All request bodies are JSON.

## Authentication Header (`x-api-key`)

Every request must authenticate with your Exa API key.

| Header | Value | Notes |
|---|---|---|
| `x-api-key` | `<EXA_API_KEY>` | Primary auth header. |
| `Authorization` | `Bearer <EXA_API_KEY>` | Also accepted as an alternative. |
| `Content-Type` | `application/json` | Required for POST bodies. |

```bash
# Preferred
-H "x-api-key: $EXA_API_KEY"

# Also accepted
-H "Authorization: Bearer $EXA_API_KEY"
```

> Never hardcode keys. Load from `EXA_API_KEY` env var or a secret manager.

## `numResults`

| Name | Type | Default | Endpoints | Description |
|---|---|---|---|---|
| `numResults` | integer | `10` | `/search`, `/findSimilar` | Number of results to return. Max ~100 but plan-limited. |

> Verification needed: exact maximum `numResults` per plan. Confirm with https://docs.exa.ai

Guidance: request only what you will use. Higher counts increase latency and cost.

## Domain Filters

| Name | Type | Endpoints | Description |
|---|---|---|---|
| `includeDomains` | string[] | `/search`, `/findSimilar` | Only return results from these domains. |
| `excludeDomains` | string[] | `/search`, `/findSimilar` | Never return results from these domains. |
| `excludeSourceDomain` | boolean | `/findSimilar` | Exclude results from the seed URL's own domain. |

Guidance:

- Use **bare** domains: `"arxiv.org"`, not `"https://arxiv.org/"`.
- `includeDomains` and `excludeDomains` are mutually reinforcing filters; do not list the same domain in both.

```jsonc
{ "includeDomains": ["arxiv.org", "nature.com"], "excludeDomains": ["pinterest.com"] }
```

## Date Filters

| Name | Type | Endpoints | Description |
|---|---|---|---|
| `startPublishedDate` | string (ISO 8601) | `/search`, `/findSimilar` | Published on/after. |
| `endPublishedDate` | string (ISO 8601) | `/search`, `/findSimilar` | Published on/before. |
| `startCrawlDate` | string (ISO 8601) | `/search` | Crawled on/after. |
| `endCrawlDate` | string (ISO 8601) | `/search` | Crawled on/before. |

Guidance:

- Always use full ISO 8601 with timezone: `2024-01-01T00:00:00.000Z`.
- **Published** date = when the page was published; **Crawl** date = when Exa indexed it. Use crawl dates to find newly indexed content regardless of publish date.

## Text Filters

| Name | Type | Endpoints | Description |
|---|---|---|---|
| `includeText` | string[] | `/search`, `/findSimilar` | Result page must contain the phrase. |
| `excludeText` | string[] | `/search`, `/findSimilar` | Result page must NOT contain the phrase. |

> Verification needed: maximum phrase length and how many phrases are allowed. Confirm with https://docs.exa.ai

Guidance: keep phrases short and specific; these are hard filters that can drop many results.

## `userLocation`

| Name | Type | Endpoints | Description |
|---|---|---|---|
| `userLocation` | string | `/search` | 2-letter country code to localize results (e.g. `US`, `FR`). |

> Verification needed: accepted format/values. Confirm with https://docs.exa.ai

## `type` (search type)

| Name | Type | Endpoints | Description |
|---|---|---|---|
| `type` | enum | `/search` | `auto` (default), `neural`, `keyword`, `fast`. |

- `neural` — embeddings/meaning-based search.
- `keyword` — traditional keyword matching.
- `fast` — lower latency.
- `auto` — Exa decides; check `resolvedSearchType` in the response.

## The `contents` Object

The `contents` object controls inline content retrieval. It is accepted by `/search` and `/findSimilar` as a nested `contents` field, and the same sub-fields appear at the **top level** of `/contents` requests.

```jsonc
{
  "contents": {
    "text": true | { "maxCharacters": 3000, "includeHtmlTags": false },
    "highlights": true | { "numSentences": 3, "highlightsPerUrl": 2, "query": "key finding" },
    "summary": true | { "query": "Summarize the methodology", "schema": { /* JSON schema */ } },
    "livecrawl": "never" | "fallback" | "always" | "auto",
    "livecrawlTimeout": 10000,
    "subpages": 1,
    "subpageTarget": "about" | ["about", "pricing"],
    "extras": { "links": 5, "imageLinks": 5 }
  }
}
```

### `contents` sub-field table

| Field | Type | Description |
|---|---|---|
| `text` | bool \| object | Full text. Object: `maxCharacters` (cap length), `includeHtmlTags` (keep markup). |
| `highlights` | bool \| object | Relevant snippets. Object: `numSentences`, `highlightsPerUrl`, `query` (what to highlight for). |
| `summary` | bool \| object | AI summary. Object: `query` (focus), `schema` (JSON schema for structured summary). |
| `livecrawl` | enum | `never`, `fallback` (use cache, crawl if stale), `always`, `auto`. |
| `livecrawlTimeout` | integer (ms) | Max wait for a live crawl. |
| `subpages` | integer | Number of subpages to also fetch. |
| `subpageTarget` | string \| string[] | Hint(s) for which subpages to fetch. |
| `extras.links` | integer | Number of outbound links to extract per page. |
| `extras.imageLinks` | integer | Number of image links to extract per page. |

> Verification needed: defaults for `livecrawl`, units/limits for `livecrawlTimeout`, `subpages`, and `extras`. Confirm with https://docs.exa.ai

### Guidance for `contents`

- Choose the **minimum** content type you need: `text`, `highlights`, or `summary`. Each adds cost and payload.
- For LLM input, prefer `highlights` or a capped `text.maxCharacters` to control tokens.
- Use `summary.query` to focus the summary on what matters for your use case.
- Use `summary.schema` to get structured JSON instead of prose.
- `livecrawl: "fallback"` is a good default: cache speed with a live fallback when stale. Reserve `always` for freshness-critical paths (higher latency/cost).

## Structured Output Parameters

| Name | Type | Endpoints | Description |
|---|---|---|---|
| `summary.schema` | JSON schema | `/search`, `/contents`, `/findSimilar` | Structure the per-result summary. |
| `outputSchema` | JSON schema | `/answer`, `/research/v1` | Structure the answer/research result. |

> Verification needed: exact JSON-schema dialect/limits accepted. Confirm with https://docs.exa.ai

## Master Cross-Endpoint Parameter Matrix

| Parameter | /search | /contents | /findSimilar | /answer | /research/v1 |
|---|:--:|:--:|:--:|:--:|:--:|
| `x-api-key` (header) | Yes | Yes | Yes | Yes | Yes |
| `query` | Yes (req) | — | — | Yes (req) | — |
| `url` | — | — | Yes (req) | — | — |
| `urls` / `ids` | — | Yes (req) | — | — | — |
| `instructions` | — | — | — | — | Yes (req) |
| `type` | Yes | — | — | — | — |
| `category` | Yes | — | — | — | — |
| `numResults` | Yes | — | Yes | — | — |
| `includeDomains` / `excludeDomains` | Yes | — | Yes | — | — |
| `excludeSourceDomain` | — | — | Yes | — | — |
| published/crawl date filters | Yes | — | Yes (published only) | — | — |
| `includeText` / `excludeText` | Yes | — | Yes | — | — |
| `userLocation` | Yes | — | — | — | — |
| `contents` (object) | Yes | top-level | Yes | — | — |
| `text` (bool) | via contents | Yes | via contents | Yes | — |
| `stream` | — | — | — | Yes | — |
| `model` | — | — | — | Yes | Yes |
| `systemPrompt` | — | — | — | Yes | — |
| `outputSchema` | — | — | — | Yes | Yes |

## Best Practices Summary

- Send full ISO 8601 dates with timezone.
- Use bare domains in domain filters.
- Request the minimum content needed; cap `text.maxCharacters`.
- Default `livecrawl` to `fallback` unless freshness is critical.
- Read `resolvedSearchType` to confirm what neural/keyword path ran.
- Always handle the `costDollars` field for spend tracking.
