# Web-Augmented RAG with Exa

This guide builds a Retrieval-Augmented Generation (RAG) pipeline that grounds an LLM in fresh web content retrieved with Exa. Instead of (or alongside) a static corpus, Exa supplies live, high-recall neural search results that you chunk, embed, store, rerank, and cite.

- Exa base URL: `https://api.exa.ai` — auth `x-api-key: <EXA_API_KEY>`
- Endpoints: `POST /search` (+ `contents`), `POST /contents`, optionally `POST /answer`

> One-call shortcut: `POST /answer` returns a cited answer in a single request. Use it when you do not need your own chunking/reranking/vector store. The full pipeline below gives you control over freshness, source scoring, caching, and hallucination reduction. See §10.

---

## 1. Architecture

```mermaid
flowchart LR
    UQ[User Query] --> QP[LLM Query Planner]
    QP --> ES[Exa Search<br/>neural]
    ES --> GC[Get Contents]
    GC --> CH[Chunk]
    CH --> EM[Embed]
    EM --> VDB[(VectorDB)]
    UQ --> EMQ[Embed query]
    EMQ --> VDB
    VDB --> RR[Rerank]
    RR --> ANS[Answer with Citations]
    ES -.->|score| RR
    ES & GC -.->|costDollars| LED[Cost ledger]
```

---

## 2. Lifecycle

1. **Query planning.** An LLM rewrites the user question into one or more retrieval queries (and a freshness window if time-sensitive).
2. **Search.** `POST /search` with `type:"neural"`; keep each result's `score` (relevance signal).
3. **Contents.** Fetch clean text (inline in search or via `/contents`).
4. **Chunk.** Split each page into overlapping passages.
5. **Embed.** Embed chunks and the query with an embedding model.
6. **Vector DB.** Upsert chunk vectors with metadata (`url`, `title`, `exa_score`, `published_date`, `request_id`).
7. **Rerank.** Combine vector similarity with `exa_score` and a cross-encoder reranker; keep top N chunks.
8. **Answer.** Feed top chunks to the LLM; produce an answer with inline `[n]` citations to source URLs.

---

## 3. Python pipeline

```python
import os
import hashlib
import time
import requests
from openai import OpenAI

EXA_BASE = "https://api.exa.ai"
llm = OpenAI()
CHAT_MODEL = "gpt-4o"
EMBED_MODEL = "text-embedding-3-small"


def exa_headers():
    return {"x-api-key": os.environ["EXA_API_KEY"], "Content-Type": "application/json"}


def cost_of(d):
    c = d.get("costDollars")
    return float(c.get("total", 0) if isinstance(c, dict) else (c or 0))


# 1) QUERY PLANNING --------------------------------------------------------

def plan_query(user_q: str) -> dict:
    resp = llm.chat.completions.create(
        model=CHAT_MODEL,
        response_format={"type": "json_object"},
        messages=[
            {"role": "system", "content":
             'Rewrite the user question into an optimal web search query. '
             'If time-sensitive, set "start_published_date" (ISO 8601), else null. '
             'Return {"query":...,"start_published_date":...}.'},
            {"role": "user", "content": user_q},
        ],
    )
    import json
    return json.loads(resp.choices[0].message.content)


# 2-3) SEARCH + CONTENTS ---------------------------------------------------

def exa_search(plan: dict, num_results: int = 8):
    body = {
        "query": plan["query"],
        "type": "neural",
        "numResults": num_results,
        "contents": {"text": {"maxCharacters": 5000}},
    }
    if plan.get("start_published_date"):
        body["startPublishedDate"] = plan["start_published_date"]
    r = requests.post(f"{EXA_BASE}/search", json=body, headers=exa_headers(), timeout=30)
    r.raise_for_status()
    d = r.json()
    return d.get("results", []), cost_of(d), d.get("requestId")


# 4) CHUNK -----------------------------------------------------------------

def chunk_text(text: str, size: int = 1000, overlap: int = 150):
    chunks, i = [], 0
    while i < len(text):
        chunks.append(text[i:i + size])
        i += size - overlap
    return [c for c in chunks if c.strip()]


# 5) EMBED -----------------------------------------------------------------

def embed(texts: list[str]) -> list[list[float]]:
    resp = llm.embeddings.create(model=EMBED_MODEL, input=texts)
    return [e.embedding for e in resp.data]


# 6) VECTOR DB (in-memory illustration; swap for Pinecone/pgvector/etc.) ----

import numpy as np

class VectorStore:
    def __init__(self):
        self.vecs, self.meta = [], []

    def chunk_id(self, url, text):
        return hashlib.sha256((url + text[:64]).encode()).hexdigest()

    def upsert(self, vectors, metas):
        seen = {m["chunk_id"] for m in self.meta}
        for v, m in zip(vectors, metas):
            if m["chunk_id"] in seen:   # dedup
                continue
            self.vecs.append(np.array(v, dtype=np.float32))
            self.meta.append(m)

    def query(self, qvec, top_k=20):
        if not self.vecs:
            return []
        mat = np.vstack(self.vecs)
        q = np.array(qvec, dtype=np.float32)
        sims = mat @ q / (np.linalg.norm(mat, axis=1) * np.linalg.norm(q) + 1e-9)
        idx = np.argsort(-sims)[:top_k]
        return [(self.meta[i], float(sims[i])) for i in idx]


def index_sources(store: VectorStore, results: list[dict]):
    all_chunks, metas = [], []
    for r in results:
        for ch in chunk_text(r.get("text") or ""):
            metas.append({
                "chunk_id": store.chunk_id(r["url"], ch),
                "url": r["url"],
                "title": r.get("title"),
                "exa_score": r.get("score") or 0.0,
                "published_date": r.get("publishedDate"),
                "text": ch,
            })
            all_chunks.append(ch)
    if all_chunks:
        store.upsert(embed(all_chunks), metas)


# 7) RERANK (blend vector sim + Exa source score) --------------------------

def rerank(candidates, top_n=6, alpha=0.7):
    # alpha weights chunk similarity vs. Exa page-level relevance score.
    scored = [
        (m, alpha * sim + (1 - alpha) * float(m["exa_score"]))
        for (m, sim) in candidates
    ]
    scored.sort(key=lambda x: x[1], reverse=True)
    return [m for m, _ in scored[:top_n]]


# 8) ANSWER WITH CITATIONS -------------------------------------------------

ANSWER_PROMPT = """Answer the question using ONLY the numbered context passages.
Cite every claim inline as [n]. End with "Sources:" listing [n] Title — URL.
If the context does not contain the answer, say so. Never invent facts or URLs."""


def answer(user_q: str, chunks: list[dict]) -> str:
    # Group chunks by source so [n] maps to a URL, not a chunk.
    sources, ctx = [], []
    url_to_n = {}
    for ch in chunks:
        n = url_to_n.get(ch["url"])
        if n is None:
            n = len(sources) + 1
            url_to_n[ch["url"]] = n
            sources.append(ch)
        ctx.append(f"[{n}] {ch['title']} ({ch['url']})\n{ch['text']}")
    resp = llm.chat.completions.create(
        model=CHAT_MODEL,
        messages=[
            {"role": "system", "content": ANSWER_PROMPT},
            {"role": "user", "content": f"Question: {user_q}\n\nContext:\n" + "\n\n".join(ctx)},
        ],
    )
    return resp.choices[0].message.content


# ORCHESTRATION ------------------------------------------------------------

def rag(user_q: str, budget_usd: float = 0.30) -> dict:
    plan = plan_query(user_q)
    results, cost, req_id = exa_search(plan)
    if cost > budget_usd:
        raise RuntimeError(f"Budget exceeded: ${cost:.4f}")

    store = VectorStore()
    index_sources(store, results)

    qvec = embed([user_q])[0]
    candidates = store.query(qvec, top_k=20)
    top_chunks = rerank(candidates, top_n=6)

    return {
        "answer": answer(user_q, top_chunks),
        "cost": cost,
        "request_id": req_id,
        "sources": sorted({c["url"] for c in top_chunks}),
    }


if __name__ == "__main__":
    out = rag("What are the leading approaches to long-context LLMs in 2025?")
    print(out["answer"])
    print(f"\nExa cost: ${out['cost']:.4f}  (requestId={out['request_id']})")
```

---

## 4. Chunking

- Use overlapping passages (~1000 chars, 150 overlap) so a claim is not split across a boundary.
- Attach source metadata (`url`, `title`, `exa_score`, `published_date`) to every chunk so reranking and citation work downstream.

## 5. Embeddings & vector DB

- Embed both chunks and the query with the same model.
- Store vectors with metadata. Swap the in-memory store for Pinecone, pgvector, Qdrant, or Weaviate in production.
- Dedup chunks by a stable `chunk_id` (hash of url + leading text) to prevent re-indexing the same passage.

## 6. Reranking

- Vector similarity alone misses page authority. Blend it with Exa's page-level `score` (a relevance signal) via `alpha` weighting, or add a cross-encoder reranker for best quality.
- Keep the top N chunks small (4-8) to control context size and cost.

## 7. Citation handling

- Map `[n]` to a **source URL**, not a chunk, so multiple chunks from one page share one citation index.
- Instruct the model to cite only numbered context and never fabricate URLs.
- `url == id` in Exa, so the citation is also the unique source identifier.

## 8. Hallucination reduction

- Constrain the answer to provided context ("if not present, say so").
- Keep chunks verbatim; do not paraphrase before passing to the model.
- Optional verifier pass: ask a second model whether each sentence is supported by a cited chunk; drop or flag unsupported claims.
- Prefer higher-`score` sources during reranking.

## 9. Freshness & cache invalidation

- Use `startPublishedDate` for time-sensitive queries so stale pages are excluded at search time.
- Cache `(query, params) → results` with a TTL; for news, use short TTLs (minutes-hours); for evergreen topics, longer.
- Store `published_date` and `request_id` per chunk; invalidate or re-fetch chunks older than your freshness SLA.
- Key the cache on the **planned** query, not the raw user query, to maximize hits.

## 10. `/answer` one-call alternative

```python
def exa_answer(query: str):
    r = requests.post(f"{EXA_BASE}/answer", json={"query": query, "text": True},
                      headers=exa_headers(), timeout=45)
    r.raise_for_status()
    d = r.json()
    return d["answer"], d.get("citations", []), cost_of(d)
```

Use `/answer` when you want a cited answer without managing chunking, embeddings, or a vector DB. Use the full pipeline when you need custom retrieval, reranking, multi-query fusion, or persistence.

## 11. Source scoring & cost control

- Treat Exa `score` as a relevance prior in reranking; it is comparable within a single query's result set.
- Every `/search` and `/contents` call returns `costDollars` — sum and enforce a budget before generation.
- Levers: `numResults`, `maxCharacters`, top_k retrieved, top_n reranked, and embedding batch sizes.

## 12. Production notes

- Run search + contents concurrently; batch embeddings.
- Persist `request_id` with stored chunks for traceability.
- Add retry/backoff for Exa 429/5xx and embedding-API limits.
- Monitor answer groundedness and cache hit rate; tune TTLs and `alpha` from real traffic.
