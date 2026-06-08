# `exa_get_contents` Example

Fetch the extracted text (and optionally highlights/summary) for one or more
URLs you already have — typically URLs returned by a previous `exa_search` or
`exa_find_similar` call.

## Calling the tool

```json
{
  "urls": [
    "https://example.com/rag-2026",
    "https://example.com/vector-db-benchmarks"
  ],
  "text": true
}
```

- `urls` (required) — array of one or more URLs to fetch contents for.
- `text` — `true` to return cleaned page text. You can also pass
  `highlights` and/or `summary` to get query-relevant snippets or a short
  summary instead of (or in addition to) full text.
- `livecrawl` — optional crawl freshness hint (e.g. `"fallback"`,
  `"always"`); omit to use Exa's cached content when available.

## Example returned content

```json
{
  "content": [
    {
      "type": "text",
      "text": "{\n  \"requestId\": \"c0ffee123456\",\n  \"results\": [\n    {\n      \"id\": \"https://example.com/rag-2026\",\n      \"title\": \"Retrieval Augmented Generation in 2026\",\n      \"url\": \"https://example.com/rag-2026\",\n      \"text\": \"RAG systems in 2026 increasingly combine dense and sparse retrieval ...\"\n    },\n    {\n      \"id\": \"https://example.com/vector-db-benchmarks\",\n      \"title\": \"Vector DB Benchmarks\",\n      \"url\": \"https://example.com/vector-db-benchmarks\",\n      \"text\": \"We benchmarked five vector databases on recall and latency ...\"\n    }\n  ],\n  \"costDollars\": { \"total\": 0.002 }\n}"
    }
  ]
}
```

Decoded Exa payload:

```json
{
  "requestId": "c0ffee123456",
  "results": [
    {
      "id": "https://example.com/rag-2026",
      "title": "Retrieval Augmented Generation in 2026",
      "url": "https://example.com/rag-2026",
      "text": "RAG systems in 2026 increasingly combine dense and sparse retrieval ..."
    },
    {
      "id": "https://example.com/vector-db-benchmarks",
      "title": "Vector DB Benchmarks",
      "url": "https://example.com/vector-db-benchmarks",
      "text": "We benchmarked five vector databases on recall and latency ..."
    }
  ],
  "costDollars": { "total": 0.002 }
}
```

## Notes for the agent

- Pass multiple URLs in a single call rather than making one call per URL — it
  is cheaper and faster.
- Each result keeps its `url`; cite sources by `url`.
- A URL that cannot be crawled may come back with empty/missing `text`; handle
  that gracefully rather than assuming every requested URL returns content.
- Check `costDollars.total` — content extraction is billed per page.

> Verification needed: whether `exa_get_contents` echoes `searchTime`; the
> documented contents response shape does not include it.
