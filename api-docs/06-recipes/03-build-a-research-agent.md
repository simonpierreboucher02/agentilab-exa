# Recipe: Build a Research Agent

Build an agent that decomposes a question into sub-questions, runs parallel Exa searches, pulls full contents of the best sources, and synthesizes a single cited report. Includes a note on Exa's managed `/research/v1` endpoint as a drop-in alternative.

## Goal

Given a research question, produce a Markdown report with:

- A short plan of **sub-questions**.
- Evidence gathered from **parallel searches** across sub-questions.
- **Full contents** of the top-ranked, deduplicated sources.
- A synthesized answer with inline `[n]` citations and a **Sources** list.

## Architecture

```mermaid
flowchart TD
    Q[Research question] --> P[Plan: generate sub-questions]
    P --> S1[Search SQ1]
    P --> S2[Search SQ2]
    P --> S3[Search SQ3]
    S1 --> M[Merge + dedupe by URL]
    S2 --> M
    S3 --> M
    M --> R[Rank by score, take top K]
    R --> C[GET /contents for top K]
    C --> Y[Synthesize cited report - LLM]
    Y --> O[Markdown report + Sources]
```

## Prerequisites

```bash
export EXA_API_KEY="your-exa-key"
export OPENAI_API_KEY="your-openai-key"   # used for planning + synthesis
pip install exa-py openai
```

You can swap OpenAI for Anthropic — only `plan_subquestions()` and `synthesize()` touch the LLM.

## Full Python program

```python
# research_agent.py
import os
import sys
import json
import concurrent.futures as cf
from exa_py import Exa
from openai import OpenAI

EXA_API_KEY = os.environ.get("EXA_API_KEY")
OPENAI_API_KEY = os.environ.get("OPENAI_API_KEY")
if not EXA_API_KEY:
    sys.exit("ERROR: set EXA_API_KEY.")
if not OPENAI_API_KEY:
    sys.exit("ERROR: set OPENAI_API_KEY.")

exa = Exa(EXA_API_KEY)
llm = OpenAI(api_key=OPENAI_API_KEY)

PLANNER_MODEL = "gpt-4o-mini"
SYNTH_MODEL = "gpt-4o"


# ---------------------------------------------------------------------------
# 1. Plan: break the question into focused sub-questions.
# ---------------------------------------------------------------------------
def plan_subquestions(question, n=4):
    prompt = (
        f"Break the research question below into {n} focused, non-overlapping "
        "web-search sub-questions. Return ONLY a JSON array of strings.\n\n"
        f"Question: {question}"
    )
    resp = llm.chat.completions.create(
        model=PLANNER_MODEL,
        messages=[{"role": "user", "content": prompt}],
        response_format={"type": "json_object"},
        temperature=0.2,
    )
    raw = resp.choices[0].message.content
    try:
        data = json.loads(raw)
        # Accept {"subquestions": [...]} or a bare list inside a key.
        if isinstance(data, dict):
            for v in data.values():
                if isinstance(v, list):
                    return [str(x) for x in v][:n]
        if isinstance(data, list):
            return [str(x) for x in data][:n]
    except json.JSONDecodeError:
        pass
    # Fallback: just search the original question.
    return [question]


# ---------------------------------------------------------------------------
# 2. Search each sub-question (in parallel).
# ---------------------------------------------------------------------------
def search_one(subq, num_results=6):
    try:
        resp = exa.search_and_contents(
            subq,
            type="auto",
            num_results=num_results,
            highlights=True,
            summary=True,
        )
        return list(resp.results)
    except Exception as exc:
        print(f"  [warn] search failed for {subq!r}: {exc}", file=sys.stderr)
        return []


def gather(subquestions, num_results=6):
    all_results = []
    with cf.ThreadPoolExecutor(max_workers=min(8, len(subquestions))) as pool:
        futures = {pool.submit(search_one, sq, num_results): sq for sq in subquestions}
        for fut in cf.as_completed(futures):
            all_results.extend(fut.result())
    return all_results


def dedupe_and_rank(results, top_k=8):
    seen = set()
    unique = []
    for r in sorted(results, key=lambda x: (x.score or 0.0), reverse=True):
        if r.url and r.url not in seen:
            seen.add(r.url)
            unique.append(r)
    return unique[:top_k]


# ---------------------------------------------------------------------------
# 3. Fetch full contents for the top sources.
# ---------------------------------------------------------------------------
def fetch_full_text(results):
    urls = [r.url for r in results]
    if not urls:
        return {}
    try:
        resp = exa.get_contents(urls, text=True)
        return {r.url: (r.text or "") for r in resp.results}
    except Exception as exc:
        print(f"  [warn] get_contents failed: {exc}", file=sys.stderr)
        return {}


# ---------------------------------------------------------------------------
# 4. Synthesize a cited report.
# ---------------------------------------------------------------------------
def synthesize(question, sources):
    """sources: list of dicts {n, title, url, text}."""
    context_blocks = []
    for s in sources:
        snippet = (s["text"] or "")[:4000]  # keep prompt bounded
        context_blocks.append(
            f"[{s['n']}] {s['title']} ({s['url']})\n{snippet}"
        )
    context = "\n\n---\n\n".join(context_blocks)

    prompt = (
        "You are a careful research analyst. Using ONLY the numbered sources "
        "below, write a thorough, well-structured answer to the question. "
        "Cite every claim with inline markers like [1], [2]. Do not invent "
        "facts or sources. If the sources disagree, say so.\n\n"
        f"QUESTION: {question}\n\nSOURCES:\n{context}"
    )
    resp = llm.chat.completions.create(
        model=SYNTH_MODEL,
        messages=[{"role": "user", "content": prompt}],
        temperature=0.3,
    )
    return resp.choices[0].message.content


def build_report(question, top_n=4, results_per_sq=6, top_k=8):
    print(f"Question: {question}\n")

    subqs = plan_subquestions(question, n=top_n)
    print("Plan:")
    for sq in subqs:
        print(f"  - {sq}")
    print()

    raw = gather(subqs, num_results=results_per_sq)
    ranked = dedupe_and_rank(raw, top_k=top_k)
    print(f"Gathered {len(raw)} hits, kept {len(ranked)} unique top sources.\n")

    texts = fetch_full_text(ranked)
    sources = []
    for i, r in enumerate(ranked, start=1):
        sources.append({
            "n": i,
            "title": r.title or r.url,
            "url": r.url,
            "text": texts.get(r.url, r.summary or ""),
        })

    report = synthesize(question, sources)

    md = [f"# Research Report\n", f"**Question:** {question}\n", report, "\n## Sources\n"]
    for s in sources:
        md.append(f"{s['n']}. [{s['title']}]({s['url']})")
    return "\n".join(md)


if __name__ == "__main__":
    question = " ".join(sys.argv[1:]) or \
        "What are the main approaches to reducing LLM hallucination in production?"
    report = build_report(question)
    print("\n" + "=" * 70 + "\n")
    print(report)
    with open("research_report.md", "w", encoding="utf-8") as f:
        f.write(report)
    print("\n[saved research_report.md]")
```

## How to run

```bash
export EXA_API_KEY="..."
export OPENAI_API_KEY="..."
python research_agent.py "How are companies using RAG with proprietary data in 2025?"
```

## Sample output

```
Question: How are companies using RAG with proprietary data in 2025?

Plan:
  - What architectures combine RAG with private enterprise data stores?
  - What are common data-security patterns for RAG on proprietary data?
  - Which vendors offer managed RAG over internal documents?
  - What evaluation methods measure RAG accuracy on proprietary corpora?

Gathered 22 hits, kept 8 unique top sources.

======================================================================

# Research Report

**Question:** How are companies using RAG with proprietary data in 2025?

Enterprises typically pair a vector store with access-controlled retrieval [1][3]…
Security patterns center on per-document ACL filtering at query time [2]…

## Sources
1. [Enterprise RAG Patterns](https://example.com/rag-patterns)
2. [Securing Retrieval Pipelines](https://example.com/secure-rag)
...
```

## Managed alternative: Exa `/research/v1`

Instead of orchestrating planning + search + synthesis yourself, Exa offers a managed, **asynchronous** research endpoint (`POST /research/v1`) that runs the whole loop server-side and returns a cited report. Use it when you want less code and don't need fine-grained control of the pipeline.

```python
# research_managed.py  (sketch — confirm fields with the docs)
import os, time, requests

BASE = "https://api.exa.ai"
H = {"x-api-key": os.environ["EXA_API_KEY"], "Content-Type": "application/json"}

# 1) Kick off an async research task.
start = requests.post(
    f"{BASE}/research/v1",
    headers=H,
    json={"query": "How are companies using RAG with proprietary data in 2025?"},
    timeout=30,
)
start.raise_for_status()
task = start.json()
task_id = task.get("id") or task.get("requestId")

# 2) Poll until complete (endpoint is async).
while True:
    r = requests.get(f"{BASE}/research/v1/{task_id}", headers=H, timeout=30)
    r.raise_for_status()
    state = r.json()
    if state.get("status") in ("completed", "failed"):
        break
    time.sleep(3)

print(state)
```

> Verification needed: confirm `/research/v1` request/response shape, polling URL, and status values with https://docs.exa.ai.

## Cost notes

- Total Exa cost = sub-questions x `numResults` searches (each with contents) + one `/contents` batch for the top sources. Reduce `results_per_sq` and `top_k` to cut cost.
- Each Exa response carries `costDollars`; sum `response.cost_dollars` across calls to track spend.
- LLM planning + synthesis add their own (separate) token cost. Keep per-source snippets bounded (the example truncates to 4000 chars).
- The managed `/research/v1` endpoint bundles many internal searches; check its returned cost field.

## Extension ideas

- Add a reflection step: have the LLM list gaps, then run a second search round.
- Filter sources with `category="research paper"` for academic questions.
- Persist intermediate state so long research runs are resumable.
- Stream the synthesis tokens to the user for responsiveness.

## Pitfalls

- **JSON planning can drift.** The example validates and falls back to the raw question.
- **Context limits:** never dump full page text for 8 sources unbounded — truncate per source.
- **Parallel searches can hit rate limits.** Cap `max_workers` and add retry/backoff for production.
- **Citations must map to real sources.** The synthesis prompt forbids invented citations; still spot-check `[n]` markers against the Sources list.
