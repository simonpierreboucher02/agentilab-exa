# `exa_find_similar` Example

Given a single URL, find other pages that are semantically similar. Useful for
"more like this" expansion once you have one good source.

## Calling the tool

```json
{
  "url": "https://example.com/rag-2026",
  "numResults": 3
}
```

- `url` (required) — the reference URL to find similar pages for.
- `numResults` — how many similar pages to return (keep small to control cost).
- Optional: `includeDomains` / `excludeDomains` to constrain the result set,
  and `excludeSourceDomain: true` to avoid returning pages from the same site.

## Example returned content

```json
{
  "content": [
    {
      "type": "text",
      "text": "{\n  \"requestId\": \"f1nds1m1lar01\",\n  \"results\": [\n    {\n      \"id\": \"https://other.org/dense-sparse-hybrid\",\n      \"title\": \"Hybrid Dense + Sparse Retrieval\",\n      \"url\": \"https://other.org/dense-sparse-hybrid\",\n      \"score\": 0.88\n    },\n    {\n      \"id\": \"https://blog.example.net/reranking\",\n      \"title\": \"Reranking for RAG\",\n      \"url\": \"https://blog.example.net/reranking\",\n      \"score\": 0.81\n    },\n    {\n      \"id\": \"https://news.example.com/llm-grounding\",\n      \"title\": \"Grounding LLMs with Retrieval\",\n      \"url\": \"https://news.example.com/llm-grounding\",\n      \"score\": 0.76\n    }\n  ],\n  \"costDollars\": { \"total\": 0.005 },\n  \"searchTime\": 305.2\n}"
    }
  ]
}
```

Decoded Exa payload (already ranked by `score`, highest first):

```json
{
  "requestId": "f1nds1m1lar01",
  "results": [
    {
      "id": "https://other.org/dense-sparse-hybrid",
      "title": "Hybrid Dense + Sparse Retrieval",
      "url": "https://other.org/dense-sparse-hybrid",
      "score": 0.88
    },
    {
      "id": "https://blog.example.net/reranking",
      "title": "Reranking for RAG",
      "url": "https://blog.example.net/reranking",
      "score": 0.81
    },
    {
      "id": "https://news.example.com/llm-grounding",
      "title": "Grounding LLMs with Retrieval",
      "url": "https://news.example.com/llm-grounding",
      "score": 0.76
    }
  ],
  "costDollars": { "total": 0.005 },
  "searchTime": 305.2
}
```

## Notes for the agent

- Results come back ordered by `score` (similarity, 0..1, higher = closer).
  Iterate in order and stop once the score drops below your usefulness
  threshold.
- `exa_find_similar` returns metadata (`url`, `title`, `score`) but not page
  text by default — follow up with `exa_get_contents` on the URLs you want to
  read.
- Cite by `url`. Watch `costDollars.total`.
