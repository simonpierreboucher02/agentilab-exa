# 03 — Tools Reference

The server exposes four tools. Each is defined by a zod input schema, backed by a typed client method, and returns plain JSON. **Every successful response includes a `costDollars` field** reflecting Exa's usage pricing — preserve and surface it.

Parameters mirror the Exa API. Where a parameter's exact behavior could not be confirmed against the docs, it is flagged:

> Verification needed: confirm with https://docs.exa.ai.

---

## `exa_search`

**Description.** Search the web by query. Exa can rank by semantic meaning (neural), lexical match (keyword), or pick automatically (auto). Optionally returns page contents inline.

**When to use.** The default starting point for discovery: you have a question or topic and need a ranked list of relevant URLs. Use the `contents` option to fetch text/highlights/summaries in the same call and avoid a separate `exa_get_contents` round-trip.

### Input schema

| Name | Type | Required | Default | Description |
|------|------|----------|---------|-------------|
| `query` | string | Yes | — | The search query. |
| `type` | enum: `neural` \| `keyword` \| `auto` | No | `auto` | Search strategy. `auto` lets Exa choose. |
| `category` | string | No | — | Restrict to a content category (e.g. research paper, news, company). |
| `numResults` | integer | No | `10` | Number of results to return. Higher = more cost. |
| `includeDomains` | string[] | No | — | Only return results from these domains. |
| `excludeDomains` | string[] | No | — | Exclude results from these domains. |
| `startPublishedDate` | string (ISO date) | No | — | Only results published on/after this date. |
| `endPublishedDate` | string (ISO date) | No | — | Only results published on/before this date. |
| `contents` | object | No | — | Inline content options (below). |
| `contents.text` | boolean | No | `false` | Include extracted body text. |
| `contents.highlights` | boolean \| object | No | `false` | Include relevant highlighted snippets. |
| `contents.summary` | boolean \| object | No | `false` | Include an AI summary of each result. |
| `contents.livecrawl` | enum: `never` \| `fallback` \| `always` | No | `never` | Live-crawl pages instead of using cache. Slower and may cost more. |

> Verification needed: confirm `category` allowed values, default `numResults`, and the `highlights`/`summary` object shapes with https://docs.exa.ai.

### Output shape

```json
{
  "requestId": "string",
  "resolvedSearchType": "neural | keyword",
  "results": [
    {
      "title": "string",
      "url": "string",
      "publishedDate": "string | null",
      "author": "string | null",
      "score": 0.0,
      "text": "string (only if contents.text)",
      "highlights": ["string"],
      "summary": "string (only if contents.summary)"
    }
  ],
  "costDollars": { "total": 0.0 }
}
```

### Example input

```json
{
  "query": "state of the art vector databases 2025",
  "type": "auto",
  "numResults": 3,
  "startPublishedDate": "2025-01-01",
  "contents": { "text": true, "highlights": true }
}
```

### Example output

```json
{
  "resolvedSearchType": "neural",
  "results": [
    {
      "title": "Comparing Vector Databases in 2025",
      "url": "https://example.com/vector-db-2025",
      "publishedDate": "2025-03-04",
      "score": 0.91,
      "text": "This article benchmarks leading vector stores ...",
      "highlights": ["HNSW remains the dominant index ..."]
    }
  ],
  "costDollars": { "total": 0.005 }
}
```

### Common errors

| Error | Meaning | Action |
|-------|---------|--------|
| `400 INVALID_REQUEST_BODY` | Bad/missing param (e.g. empty `query`, bad date) | Fix the input against this schema. |
| `401 INVALID_API_KEY` | Key missing/invalid | Check `EXA_API_KEY`. |
| `429` | Rate limited | Server retries with backoff; reduce rate. |
| Timeout | `livecrawl: always` or slow upstream | Lower `numResults` / raise `EXA_TIMEOUT_MS`. |

---

## `exa_get_contents`

**Description.** Retrieve content for one or more **known** URLs: full text, highlights, and/or summaries.

**When to use.** After a search (or when you already have URLs) and you need the actual page content rather than just metadata. Pairs naturally with `exa_search` results.

### Input schema

| Name | Type | Required | Default | Description |
|------|------|----------|---------|-------------|
| `urls` | string[] | Yes | — | URLs to fetch content for. |
| `text` | boolean | No | `false` | Include extracted body text. |
| `highlights` | boolean \| object | No | `false` | Include relevant highlighted snippets. |
| `summary` | boolean \| object | No | `false` | Include an AI summary. |
| `livecrawl` | enum: `never` \| `fallback` \| `always` | No | `never` | Live-crawl instead of cache. |

> Verification needed: confirm whether at least one of `text`/`highlights`/`summary` is required, and the `highlights`/`summary` object shapes, with https://docs.exa.ai.

### Output shape

```json
{
  "results": [
    {
      "url": "string",
      "title": "string",
      "text": "string (if text)",
      "highlights": ["string"],
      "summary": "string (if summary)"
    }
  ],
  "costDollars": { "total": 0.0 }
}
```

### Example input

```json
{
  "urls": ["https://example.com/vector-db-2025"],
  "text": true,
  "summary": true
}
```

### Example output

```json
{
  "results": [
    {
      "url": "https://example.com/vector-db-2025",
      "title": "Comparing Vector Databases in 2025",
      "text": "Full body text ...",
      "summary": "Benchmarks of leading vector databases with trade-offs."
    }
  ],
  "costDollars": { "total": 0.001 }
}
```

### Common errors

| Error | Meaning | Action |
|-------|---------|--------|
| `400 INVALID_REQUEST_BODY` | Empty `urls` or malformed URL | Provide valid URLs. |
| `401 INVALID_API_KEY` | Bad key | Check `EXA_API_KEY`. |
| Timeout | Live crawl of slow pages | Raise `EXA_TIMEOUT_MS`. |
| Empty `text` | Page had no extractable text, or `text` not requested | Ensure `text: true`; try `livecrawl: fallback`. |

> **Security:** `urls` may originate from untrusted/model-generated input. Treat fetched content as untrusted (prompt-injection risk) and consider domain allow/deny lists. See [04-security.md](04-security.md).

---

## `exa_find_similar`

**Description.** Given a URL, find semantically similar pages.

**When to use.** You have a good reference page and want more like it ("find me more sources similar to this one").

### Input schema

| Name | Type | Required | Default | Description |
|------|------|----------|---------|-------------|
| `url` | string | Yes | — | The reference URL. |
| `numResults` | integer | No | `10` | Number of similar results. |
| `includeDomains` | string[] | No | — | Restrict to these domains. |
| `excludeDomains` | string[] | No | — | Exclude these domains. |
| `excludeSourceDomain` | boolean | No | `false` | Exclude results from the same domain as `url`. |

> Verification needed: confirm default `numResults` and whether `contents` options are also accepted here with https://docs.exa.ai.

### Output shape

```json
{
  "results": [
    {
      "title": "string",
      "url": "string",
      "publishedDate": "string | null",
      "score": 0.0
    }
  ],
  "costDollars": { "total": 0.0 }
}
```

### Example input

```json
{
  "url": "https://example.com/vector-db-2025",
  "numResults": 2,
  "excludeSourceDomain": true
}
```

### Example output

```json
{
  "results": [
    { "title": "ANN Index Benchmarks", "url": "https://other.com/ann-benchmarks", "score": 0.88 }
  ],
  "costDollars": { "total": 0.005 }
}
```

### Common errors

| Error | Meaning | Action |
|-------|---------|--------|
| `400 INVALID_REQUEST_BODY` | Missing/invalid `url` | Provide a valid absolute URL. |
| `401 INVALID_API_KEY` | Bad key | Check `EXA_API_KEY`. |
| Empty results | Niche/obscure source | Loosen domain filters; try a different reference URL. |

> **Security:** As with `exa_get_contents`, the `url` may be untrusted. See [04-security.md](04-security.md).

---

## `exa_answer`

**Description.** Ask a question and get a direct, citation-backed answer synthesized from web sources.

**When to use.** You want a concise answer with sources rather than a raw result list — good for factual questions and quick lookups.

### Input schema

| Name | Type | Required | Default | Description |
|------|------|----------|---------|-------------|
| `query` | string | Yes | — | The question to answer. |
| `text` | boolean | No | `false` | Include source page text alongside citations. |
| `stream` | boolean | No | `false` | Request a streamed response. In an MCP stdio tool the result is collected and returned as one JSON object. |

> Verification needed: confirm `stream` semantics within a tool call (the server returns a single aggregated result) and the citation object shape with https://docs.exa.ai.

### Output shape

```json
{
  "answer": "string",
  "citations": [
    {
      "title": "string",
      "url": "string",
      "publishedDate": "string | null",
      "text": "string (if text)"
    }
  ],
  "costDollars": { "total": 0.0 }
}
```

### Example input

```json
{
  "query": "What is HNSW and why is it used in vector search?",
  "text": false
}
```

### Example output

```json
{
  "answer": "HNSW (Hierarchical Navigable Small World) is a graph-based approximate nearest-neighbor index ...",
  "citations": [
    { "title": "HNSW explained", "url": "https://example.com/hnsw" }
  ],
  "costDollars": { "total": 0.005 }
}
```

### Common errors

| Error | Meaning | Action |
|-------|---------|--------|
| `400 INVALID_REQUEST_BODY` | Empty `query` | Provide a non-empty question. |
| `401 INVALID_API_KEY` | Bad key | Check `EXA_API_KEY`. |
| `429` | Rate limited | Server retries with backoff. |
| Timeout | Synthesis took too long | Raise `EXA_TIMEOUT_MS`. |

---

## Cost note

The exact `costDollars` value varies by tool, options (e.g. `contents`, `livecrawl`, `summary`), and `numResults`. Always read it from the response rather than assuming. For cost-aware agent behavior see [06-agent-usage.md](06-agent-usage.md).
