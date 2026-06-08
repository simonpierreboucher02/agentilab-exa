# `exa_search` Example

Run a web search through the Exa API and (optionally) pull page text back in
the same call.

## Calling the tool

The agent invokes the MCP tool `exa_search` with arguments like:

```json
{
  "query": "latest advances in retrieval augmented generation",
  "type": "auto",
  "numResults": 5,
  "contents": {
    "text": true
  }
}
```

- `query` (required) — natural-language or keyword query.
- `type` — one of `auto` (default), `neural`, `keyword`, `fast`. `auto` lets
  Exa choose the best strategy.
- `numResults` — how many results to return (keep small to control cost).
- `contents.text: true` — also fetch the page text for each result so the agent
  does not need a follow-up `exa_get_contents` call.

## Example returned content

The handler returns the tool result as a single text block whose `text` is the
JSON-stringified Exa response:

```json
{
  "content": [
    {
      "type": "text",
      "text": "{\n  \"requestId\": \"a1b2c3d4e5f6\",\n  \"resolvedSearchType\": \"neural\",\n  \"results\": [\n    {\n      \"id\": \"https://example.com/rag-2026\",\n      \"title\": \"Retrieval Augmented Generation in 2026\",\n      \"url\": \"https://example.com/rag-2026\",\n      \"publishedDate\": \"2026-03-01\",\n      \"author\": \"Jane Researcher\",\n      \"score\": 0.93,\n      \"text\": \"RAG systems in 2026 increasingly combine ...\"\n    }\n  ],\n  \"searchTime\": 412.5,\n  \"costDollars\": { \"total\": 0.005, \"search\": { \"neural\": 0.005 } }\n}"
    }
  ]
}
```

Decoded, the underlying Exa payload looks like:

```json
{
  "requestId": "a1b2c3d4e5f6",
  "resolvedSearchType": "neural",
  "results": [
    {
      "id": "https://example.com/rag-2026",
      "title": "Retrieval Augmented Generation in 2026",
      "url": "https://example.com/rag-2026",
      "publishedDate": "2026-03-01",
      "author": "Jane Researcher",
      "score": 0.93,
      "text": "RAG systems in 2026 increasingly combine ..."
    }
  ],
  "searchTime": 412.5,
  "costDollars": { "total": 0.005, "search": { "neural": 0.005 } }
}
```

## Notes for the agent

- **Reading results.** Each entry in `results` has a `url`, `title`, `score`
  (relevance, higher is better) and — when `contents.text` was requested — a
  `text` field with the extracted page content. Sort/inspect by `score` before
  trusting a result.
- **Cite by URL.** When you use a result in an answer, cite it with its `url`
  (and `title` if helpful). Do not cite the internal `id`.
- **Watch `costDollars`.** Every response includes `costDollars.total` (USD for
  that request). Neural search and content extraction cost more than keyword
  search. Keep `numResults` low and only request `contents.text` when you will
  actually read the text.

> Verification needed: exact `costDollars` sub-fields can vary by search type
> and Exa plan; treat `costDollars.total` as the authoritative number.
