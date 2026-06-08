# AI Research Agent with Exa

This guide builds a multi-step research agent that turns a broad question into a cited report. The pipeline is: **query planning → parallel Exa searches (neural + category filters) → fetch contents of top sources → synthesize a cited report**.

- Exa base URL: `https://api.exa.ai` — auth `x-api-key: <EXA_API_KEY>`
- Endpoints used: `POST /search`, `POST /contents`, optionally `POST /research/v1`

> Native alternative: Exa's `POST /research/v1` (beta, async) performs the whole multi-step research server-side and returns a structured, cited result. Use it when you want Exa to own orchestration; build the agent below when you need custom planning, models, or output. See §8.

---

## 1. Architecture

```mermaid
flowchart TD
    Q[User research question] --> P[Query Planner<br/>LLM → N sub-queries]
    P --> S1[Exa /search neural<br/>sub-query 1]
    P --> S2[Exa /search news<br/>sub-query 2]
    P --> S3[Exa /search research paper<br/>sub-query 3]
    S1 & S2 & S3 --> D[Dedup + rank<br/>by score]
    D --> C[Exa /contents<br/>top K URLs]
    C --> SY[Synthesizer LLM<br/>cited report]
    SY --> R[Report with [n] citations]
    SY -.-> B[Cost ledger<br/>sum costDollars]
```

---

## 2. Lifecycle

1. **Plan.** An LLM decomposes the question into 3-6 focused sub-queries, each optionally tagged with a `category` (news, research paper, github, ...) and a freshness window.
2. **Search (parallel).** Run all sub-queries concurrently against `/search` with `type:"neural"`. Capture `score` for ranking.
3. **Consolidate.** Merge results, dedup by `url` (== `id`), sort by `score`, keep the top K distinct sources.
4. **Read.** Fetch clean text for the top K via `/contents` (batched).
5. **Synthesize.** An LLM writes a structured report, citing each claim inline `[n]` mapped to source URLs.
6. **Account.** Sum `costDollars` across all calls; log every `requestId`.

---

## 3. Python sketch

```python
import os
import json
import asyncio
import httpx
from openai import OpenAI

EXA_BASE = "https://api.exa.ai"
llm = OpenAI()
MODEL = "gpt-4o"


def exa_headers():
    key = os.environ["EXA_API_KEY"]  # raises if unset
    return {"x-api-key": key, "Content-Type": "application/json"}


def cost_of(d):
    c = d.get("costDollars")
    return float(c.get("total", 0) if isinstance(c, dict) else (c or 0))


# 1) PLAN ------------------------------------------------------------------

PLANNER_PROMPT = """You are a research planner. Decompose the user's question into
3-6 focused web search sub-queries that together cover the topic. For each, pick the
best Exa category from: news, research paper, github, pdf, company, financial report,
or null. Return JSON: {"subqueries":[{"query":...,"category":...}]}."""


def plan(question: str) -> list[dict]:
    resp = llm.chat.completions.create(
        model=MODEL,
        response_format={"type": "json_object"},
        messages=[
            {"role": "system", "content": PLANNER_PROMPT},
            {"role": "user", "content": question},
        ],
    )
    return json.loads(resp.choices[0].message.content)["subqueries"]


# 2) SEARCH (parallel) -----------------------------------------------------

async def search_one(client, sq: dict) -> dict:
    body = {"query": sq["query"], "type": "neural", "numResults": 6}
    if sq.get("category"):
        body["category"] = sq["category"]
    r = await client.post(f"{EXA_BASE}/search", json=body, headers=exa_headers())
    r.raise_for_status()
    return r.json()


async def run_searches(subqueries: list[dict]) -> tuple[list[dict], float, list[str]]:
    async with httpx.AsyncClient(timeout=30) as client:
        responses = await asyncio.gather(
            *(search_one(client, sq) for sq in subqueries),
            return_exceptions=True,
        )
    results, cost, req_ids = [], 0.0, []
    for resp in responses:
        if isinstance(resp, Exception):
            continue  # skip failed sub-query, keep going
        cost += cost_of(resp)
        if resp.get("requestId"):
            req_ids.append(resp["requestId"])
        results.extend(resp.get("results", []))
    return results, cost, req_ids


# 3) CONSOLIDATE -----------------------------------------------------------

def dedup_and_rank(results: list[dict], top_k: int = 8) -> list[dict]:
    by_url = {}
    for r in results:
        url = r.get("url")
        if url and (url not in by_url or (r.get("score") or 0) > (by_url[url].get("score") or 0)):
            by_url[url] = r
    ranked = sorted(by_url.values(), key=lambda r: r.get("score") or 0, reverse=True)
    return ranked[:top_k]


# 4) READ ------------------------------------------------------------------

async def fetch_contents(urls: list[str]) -> tuple[dict[str, str], float, list[str]]:
    async with httpx.AsyncClient(timeout=45) as client:
        r = await client.post(
            f"{EXA_BASE}/contents",
            json={"urls": urls, "text": {"maxCharacters": 4000}},
            headers=exa_headers(),
        )
    r.raise_for_status()
    d = r.json()
    texts = {x["url"]: (x.get("text") or "") for x in d.get("results", [])}
    return texts, cost_of(d), [d.get("requestId")] if d.get("requestId") else []


# 5) SYNTHESIZE ------------------------------------------------------------

SYNTH_PROMPT = """You are a research analyst. Write a structured report answering the
question using ONLY the numbered sources provided. Cite every claim inline as [n].
End with a "Sources" section listing [n] Title — URL. If sources disagree, say so.
Do not invent facts or URLs."""


def synthesize(question: str, sources: list[dict], texts: dict[str, str]) -> str:
    blocks = []
    for i, s in enumerate(sources, start=1):
        body = texts.get(s["url"], "")[:4000]
        blocks.append(f"[{i}] {s.get('title')} ({s['url']})\n{body}")
    context = "\n\n".join(blocks)
    resp = llm.chat.completions.create(
        model=MODEL,
        messages=[
            {"role": "system", "content": SYNTH_PROMPT},
            {"role": "user", "content": f"Question: {question}\n\nSources:\n{context}"},
        ],
    )
    return resp.choices[0].message.content


# ORCHESTRATION ------------------------------------------------------------

async def research(question: str, budget_usd: float = 0.50) -> dict:
    subqueries = plan(question)
    raw, c1, ids1 = await run_searches(subqueries)
    sources = dedup_and_rank(raw, top_k=8)
    texts, c2, ids2 = await fetch_contents([s["url"] for s in sources])

    total_cost = c1 + c2
    if total_cost > budget_usd:
        raise RuntimeError(f"Budget exceeded: ${total_cost:.4f} > ${budget_usd}")

    report = synthesize(question, sources, texts)
    return {
        "report": report,
        "subqueries": subqueries,
        "sources": [{"title": s.get("title"), "url": s["url"], "score": s.get("score")}
                    for s in sources],
        "cost": total_cost,
        "request_ids": ids1 + ids2,
    }


if __name__ == "__main__":
    out = asyncio.run(research("How is the EU regulating frontier AI models in 2025?"))
    print(out["report"])
    print(f"\nExa cost: ${out['cost']:.4f}  |  requests: {len(out['request_ids'])}")
```

---

## 4. Prompt templates

**Planner** (decomposition + category routing): see `PLANNER_PROMPT` above — forces JSON output with per-subquery category selection so different facets hit the right Exa index (news for current events, research paper for science, github for code).

**Synthesizer** (`SYNTH_PROMPT`): constrains the model to provided sources only, mandates inline `[n]` citations and a Sources list, and asks it to surface disagreement instead of smoothing it over — key for trustworthy reports.

Optional **critic** pass: feed the draft + sources back and ask the model to flag any claim not supported by a cited source; revise before returning.

---

## 5. Error handling

- Sub-query searches run with `return_exceptions=True`; a single failure does not abort the run.
- Wrap `/contents` in try/except; if a URL has no text, the synthesizer simply has less context for it.
- Add bounded retry/backoff for 429/5xx on every Exa call.
- If planning returns malformed JSON, fall back to a single neural search on the raw question.

---

## 6. Citation handling

- Dedup by `url` (== Exa `id`) guarantees stable `[n]` indices across the report.
- The synthesizer is told to cite only the numbered sources and never invent URLs.
- Keep the `sources` list (title, url, score) in the output for UI rendering and verification.

---

## 7. Cost control

- Each `/search` and `/contents` call returns `costDollars`; sum across the run and enforce a budget before synthesis.
- Tune levers: number of sub-queries, `numResults` per query, top K for contents, and `maxCharacters`.
- Use `type:"neural"` for quality; switch to `type:"fast"` for cheaper exploratory passes.
- Cache sub-query results to avoid repaying for repeated topics.

---

## 8. Native `/research/v1` alternative

```python
import os, time, httpx

def exa_research(instructions: str) -> dict:
    h = {"x-api-key": os.environ["EXA_API_KEY"], "Content-Type": "application/json"}
    # Kick off the async research task.
    start = httpx.post("https://api.exa.ai/research/v1",
                       json={"instructions": instructions}, headers=h, timeout=30).json()
    task_id = start["id"]
    # Poll until complete.
    while True:
        task = httpx.get(f"https://api.exa.ai/research/v1/{task_id}", headers=h).json()
        if task.get("status") in ("completed", "failed"):
            return task
        time.sleep(3)
```

> Verification needed: `/research/v1` is beta — confirm request/response shape, polling URL, and field names at https://docs.exa.ai. Trade-off: less control over models and prompts, but Exa handles planning, search, reading, and citation for you.

---

## 9. Production notes

- Run searches and contents concurrently (shown) to cut wall-clock time.
- Persist `request_ids` and the source list for traceability and reproducibility.
- Add a critic/verification pass for high-stakes reports.
- Stream the synthesizer output to the user while accounting for cost in the background.
