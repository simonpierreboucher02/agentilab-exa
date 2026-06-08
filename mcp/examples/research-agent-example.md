# End-to-End Research Agent Flow

This walks through how an agent chains the Exa MCP tools to answer a question
with cited sources: **search → rank → fetch contents → synthesize / answer**.

## Flow diagram

```mermaid
flowchart TD
    Q[User question] --> S[exa_search<br/>type: auto]
    S --> R{Rank results<br/>by score}
    R -->|top N URLs| C[exa_get_contents<br/>text: true]
    C --> SYN[Synthesize cited answer]
    Q -. shortcut .-> A[exa_answer<br/>one-shot answer + citations]
    A --> OUT[Cited answer]
    SYN --> OUT
```

Two viable strategies:

1. **Manual chain** — `exa_search` → pick top results by `score` →
   `exa_get_contents` → the agent writes the answer itself, citing URLs.
2. **One-shot** — `exa_answer`, which performs search + synthesis server-side
   and returns an `answer` plus `citations`. Cheaper to orchestrate, but you
   give up control over which sources are used.

Often you do both: use `exa_answer` for a quick grounded draft, then verify the
key claims by reading the cited URLs with `exa_get_contents`.

## Sequence of tool calls (manual chain)

### Step 1 — `exa_search`

Request:

```json
{
  "query": "how do hybrid retrieval systems improve RAG accuracy",
  "type": "auto",
  "numResults": 5,
  "contents": { "text": false }
}
```

Response (decoded, abbreviated):

```json
{
  "requestId": "step1search",
  "resolvedSearchType": "neural",
  "results": [
    { "id": "https://other.org/dense-sparse-hybrid", "title": "Hybrid Dense + Sparse Retrieval", "url": "https://other.org/dense-sparse-hybrid", "score": 0.91 },
    { "id": "https://blog.example.net/reranking", "title": "Reranking for RAG", "url": "https://blog.example.net/reranking", "score": 0.84 },
    { "id": "https://news.example.com/llm-grounding", "title": "Grounding LLMs with Retrieval", "url": "https://news.example.com/llm-grounding", "score": 0.72 }
  ],
  "searchTime": 401.0,
  "costDollars": { "total": 0.005, "search": { "neural": 0.005 } }
}
```

### Step 2 — pick top results by `score`

The agent selects the two highest-scoring URLs (0.91 and 0.84) and discards the
0.72 result as borderline:

```
https://other.org/dense-sparse-hybrid
https://blog.example.net/reranking
```

### Step 3 — `exa_get_contents`

Request:

```json
{
  "urls": [
    "https://other.org/dense-sparse-hybrid",
    "https://blog.example.net/reranking"
  ],
  "text": true
}
```

Response (decoded, abbreviated):

```json
{
  "requestId": "step3contents",
  "results": [
    { "id": "https://other.org/dense-sparse-hybrid", "title": "Hybrid Dense + Sparse Retrieval", "url": "https://other.org/dense-sparse-hybrid", "text": "Combining BM25 with dense embeddings raised recall@10 from 0.71 to 0.86 ..." },
    { "id": "https://blog.example.net/reranking", "title": "Reranking for RAG", "url": "https://blog.example.net/reranking", "text": "A cross-encoder reranker applied to the top-50 candidates improved answer accuracy by 9 points ..." }
  ],
  "costDollars": { "total": 0.002 }
}
```

### Step 4 — synthesize a cited answer

The agent writes the final answer, citing each claim by URL:

> Hybrid retrieval improves RAG accuracy in two complementary ways. Combining
> sparse (BM25) and dense (embedding) retrieval raises recall — one study moved
> recall@10 from 0.71 to 0.86 [1]. Adding a cross-encoder reranker over the top
> candidates further improves final answer accuracy by ~9 points [2].
>
> Sources:
> [1] https://other.org/dense-sparse-hybrid
> [2] https://blog.example.net/reranking

## One-shot alternative — `exa_answer`

Request:

```json
{
  "query": "how do hybrid retrieval systems improve RAG accuracy",
  "text": true
}
```

Response (decoded):

```json
{
  "requestId": "oneshOtanswer",
  "answer": "Hybrid retrieval improves RAG accuracy by combining sparse and dense retrieval to raise recall, then reranking candidates to improve precision.",
  "citations": [
    { "id": "https://other.org/dense-sparse-hybrid", "title": "Hybrid Dense + Sparse Retrieval", "url": "https://other.org/dense-sparse-hybrid", "text": "Combining BM25 with dense embeddings raised recall@10 ..." },
    { "id": "https://blog.example.net/reranking", "title": "Reranking for RAG", "url": "https://blog.example.net/reranking", "text": "A cross-encoder reranker improved answer accuracy by 9 points ..." }
  ],
  "costDollars": { "total": 0.01 }
}
```

The agent can surface `answer` directly and list `citations[].url` as sources.

## Cost & quality notes

- Each tool call returns `costDollars.total`; sum them to know the cost of the
  whole flow. Neural search + content extraction + `exa_answer` each add cost.
- Prefer one `exa_get_contents` call with multiple URLs over many single-URL
  calls.
- Always cite by `url`. Cross-check `exa_answer` citations by reading the cited
  pages when accuracy matters.

> Verification needed: relative pricing of `exa_answer` vs. the manual chain
> depends on your Exa plan; the numbers above are illustrative.
