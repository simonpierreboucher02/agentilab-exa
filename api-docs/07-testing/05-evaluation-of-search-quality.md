# Evaluating Search & Answer Quality

Functional tests confirm the API returns `200` with the right shape. **Evaluation** answers a harder question: *is the search actually good?* This page describes a quality harness for Exa: a labeled query set, metrics, comparison across search types, an LLM-as-judge harness, and regression tracking.

> ⚠️ Eval runs hit the live API and **cost real money** (`costDollars`). Run them on demand — before changing search type/params, prompts, or before a release — not in every CI run.

> Verification needed: confirm `score` semantics (range, comparability across types) against https://docs.exa.ai.

---

## 1. The labeled query set

Build a small, version-controlled dataset of representative queries with expected signals. JSONL keeps it diff-friendly.

`eval/queries.jsonl`:

```jsonl
{"id": "q1", "query": "best practices for retrieval augmented generation", "intent": "neural", "relevant_domains": ["arxiv.org", "pinecone.io", "langchain.com"], "must_mention": ["RAG", "retrieval"], "fresh_after": null}
{"id": "q2", "query": "OpenAI GPT-4o release date", "intent": "keyword", "relevant_domains": ["openai.com"], "must_mention": ["GPT-4o"], "fresh_after": "2024-05-01"}
{"id": "q3", "query": "company homepage for Anthropic", "intent": "keyword", "relevant_domains": ["anthropic.com"], "must_mention": ["Anthropic"], "fresh_after": null}
{"id": "q4", "query": "papers similar to the transformer architecture paper", "intent": "neural", "relevant_domains": ["arxiv.org"], "must_mention": ["attention", "transformer"], "fresh_after": null}
```

Fields:

| Field | Meaning |
|-------|---------|
| `query` | The user query sent to Exa |
| `intent` | Which search type *should* win (used in comparison) |
| `relevant_domains` | Domains a good result set should surface (a proxy gold standard) |
| `must_mention` | Terms a faithful answer/result should contain |
| `fresh_after` | If set, results' `publishedDate` should be on/after this date |

Keep the set small (20–50 queries) but representative of your real traffic.

---

## 2. Metrics

| Metric | What it measures | How to compute |
|--------|------------------|----------------|
| **Relevance@k** | Are the top-k results on-target? | Fraction of top-k whose domain ∈ `relevant_domains`, or judge label `relevant`. |
| **Mean `score`** | Model confidence of returned results | Average `score` across top-k (compare within a type, cautiously across types). |
| **Citation accuracy** | Do answer citations actually support the answer? | Judge: does each citation's `text`/page back the claim? |
| **Answer faithfulness** | Is the answer grounded in citations (no hallucination)? | Judge: is every claim supported by ≥1 citation? |
| **Coverage** | Did the answer address the query? | Judge: does it answer the actual question? |
| **Freshness** | Are results recent enough? | Fraction of results with `publishedDate >= fresh_after`. |
| **Cost** | $ per query | `costDollars.total`, tracked over time. |
| **Latency** | Speed | `searchTime` (search) + client-side timing. |

> `score` is a model-internal relevance signal. It is most meaningful for ranking *within* one response; comparing raw scores across search types is unreliable. Prefer judge labels or domain-match for cross-type comparison.

### Relevance@k (Python)

```python
from urllib.parse import urlparse

def domain(url):
    return urlparse(url).netloc.lower().removeprefix("www.")

def relevance_at_k(results, relevant_domains, k=3):
    top = results[:k]
    if not top:
        return 0.0
    hits = sum(1 for r in top if domain(r["url"]) in set(relevant_domains))
    return hits / len(top)

def freshness(results, fresh_after, k=3):
    if not fresh_after:
        return None
    from datetime import datetime
    cutoff = datetime.fromisoformat(fresh_after)
    fresh = 0
    for r in results[:k]:
        d = r.get("publishedDate")
        if d:
            try:
                if datetime.fromisoformat(d.replace("Z", "+00:00")).replace(tzinfo=None) >= cutoff:
                    fresh += 1
            except ValueError:
                pass
    return fresh / min(k, len(results)) if results else 0.0
```

---

## 3. Comparing neural vs keyword vs auto

Run each query through all three types and compare. This tells you which `type` to default to for your traffic.

```python
import os, json, httpx
from statistics import mean

KEY = os.environ["EXA_API_KEY"]
BASE = "https://api.exa.ai"
client = httpx.Client(base_url=BASE, headers={"x-api-key": KEY}, timeout=30.0)

def run(query, type_, k=3):
    r = client.post("/search", json={"query": query, "type": type_, "numResults": k})
    r.raise_for_status()
    return r.json()

def compare(queries, k=3):
    rows = []
    for q in queries:
        for t in ["neural", "keyword", "auto"]:
            body = run(q["query"], t, k)
            rows.append({
                "id": q["id"], "type": t,
                "resolved": body.get("resolvedSearchType"),
                "rel@k": relevance_at_k(body["results"], q["relevant_domains"], k),
                "mean_score": mean([x.get("score", 0) for x in body["results"]] or [0]),
                "cost": body.get("costDollars", {}).get("total", 0),
            })
    return rows

with open("eval/queries.jsonl") as f:
    queries = [json.loads(l) for l in f]

results = compare(queries)
# Aggregate per type:
for t in ["neural", "keyword", "auto"]:
    sub = [r for r in results if r["type"] == t]
    print(t,
          "rel@k=", round(mean(r["rel@k"] for r in sub), 3),
          "cost=", round(sum(r["cost"] for r in sub), 4))
```

Interpretation:
- `neural` usually wins for conceptual / "find me content like X" queries.
- `keyword` usually wins for exact entities, names, and recency-by-term.
- `auto` lets Exa pick; check `resolvedSearchType` to see what it chose, and whether it matched the query `intent`.

---

## 4. LLM-as-judge harness (answer quality)

For `/answer`, automate faithfulness/coverage/citation grading with a judge model.

```python
import json, httpx, os

KEY = os.environ["EXA_API_KEY"]
exa = httpx.Client(base_url="https://api.exa.ai", headers={"x-api-key": KEY}, timeout=60.0)

JUDGE_PROMPT = """You are grading a question-answering system.
Question: {query}
Answer: {answer}
Citations (title + snippet):
{citations}

Grade STRICTLY as JSON with integer scores 1-5:
{{"faithfulness": <1-5, every claim supported by a citation>,
  "coverage": <1-5, the answer actually addresses the question>,
  "citation_relevance": <1-5, citations are on-topic and support the answer>,
  "notes": "<one sentence>"}}"""

def judge(query, answer, citations, call_judge_model):
    cites = "\n".join(f"- {c.get('title','')}: {c.get('text','')[:200]}" for c in citations)
    prompt = JUDGE_PROMPT.format(query=query, answer=answer, citations=cites)
    raw = call_judge_model(prompt)        # your LLM call -> string
    return json.loads(raw)

def eval_answers(queries, call_judge_model):
    scored = []
    for q in queries:
        body = exa.post("/answer", json={"query": q["query"]}).json()
        verdict = judge(q["query"], body["answer"], body.get("citations", []), call_judge_model)
        # cheap programmatic check too:
        verdict["must_mention_ok"] = all(
            m.lower() in body["answer"].lower() for m in q.get("must_mention", [])
        )
        verdict["id"] = q["id"]
        scored.append(verdict)
    return scored
```

`call_judge_model` is any chat model (Claude, GPT, etc.). Use a *different* model from the one generating answers where possible, set temperature to 0, and force JSON output. Average the per-criterion scores across the query set.

Judge guidelines:
- Use a strict rubric and integer scales (1–5) for stability.
- Spot-check the judge against a few human labels to confirm it agrees.
- Combine judge scores with cheap programmatic checks (`must_mention`, domain match, `fresh_after`) — these are deterministic and free of judge noise.

---

## 5. Regression tracking

Treat quality like a metric you defend over time.

- Persist each eval run as a timestamped record (CSV/JSON) keyed by query set version + Exa params.
- Track per-type aggregates: `rel@k`, mean judge faithfulness/coverage, freshness, total cost, latency.
- Alert when a metric drops beyond a threshold vs the last good run.

```python
import json, time, statistics as st

def summarize(run_rows):
    by_type = {}
    for t in {r["type"] for r in run_rows}:
        sub = [r for r in run_rows if r["type"] == t]
        by_type[t] = {
            "rel_at_k": round(st.mean(r["rel@k"] for r in sub), 4),
            "mean_score": round(st.mean(r["mean_score"] for r in sub), 4),
            "cost": round(sum(r["cost"] for r in sub), 4),
            "n": len(sub),
        }
    return {"ts": time.time(), "by_type": by_type}

def assert_no_regression(current, baseline, tol=0.05):
    for t, m in baseline["by_type"].items():
        cur = current["by_type"].get(t, {})
        drop = m["rel_at_k"] - cur.get("rel_at_k", 0)
        assert drop <= tol, f"{t}: rel@k dropped {drop:.3f} (> {tol})"
```

Store `summarize(...)` output per run; compare each new run to the last accepted baseline with `assert_no_regression`.

---

## 6. Checklist

- [ ] Versioned, representative labeled query set (`queries.jsonl`)
- [ ] Programmatic metrics: relevance@k, freshness, must-mention, cost, latency
- [ ] LLM-as-judge for faithfulness / coverage / citation relevance
- [ ] Comparison across `neural` / `keyword` / `auto` with `resolvedSearchType` checked
- [ ] Results persisted per run with regression alerts
- [ ] Run on demand only (cost-aware), spend reviewed at https://dashboard.exa.ai
