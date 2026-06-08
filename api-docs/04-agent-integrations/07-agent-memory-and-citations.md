# Agent Memory and Citations with Exa

This guide covers how an agent should remember Exa search results, deduplicate them, maintain a claim→source citation map, render inline `[n]` citations, persist `requestId` for traceability, refresh stale memory, and track `costDollars` per run.

- Exa base URL: `https://api.exa.ai` — auth `x-api-key: <EXA_API_KEY>`
- `id == url` for every Exa result — the natural memory key.

---

## 1. Architecture

```mermaid
flowchart TD
    A[Agent step] -->|search| EX[(Exa /search)]
    EX -->|results + requestId + costDollars| M[Memory Store]
    M -->|dedup by url/id| MEM[(Source memory)]
    A -->|writes answer| CM[Citation Map<br/>claim → url]
    CM --> OUT[Inline n citations + Sources list]
    M -.->|stale?| REF[Refresh policy] -.->|re-fetch| EX
    M -.->|sum costDollars| LED[Per-run cost ledger]
    M -.->|store requestId| TR[Trace log]
```

---

## 2. Memory model

Store each unique source once, keyed by `url` (== Exa `id`). Keep enough to cite, rank, refresh, and trace.

```python
from dataclasses import dataclass, field
from typing import Optional
import time


@dataclass
class SourceMemory:
    url: str                      # == Exa id; the dedup key
    title: Optional[str]
    text: Optional[str]
    score: Optional[float]        # Exa relevance score
    published_date: Optional[str]
    request_id: Optional[str]     # Exa requestId that surfaced this source
    fetched_at: float = field(default_factory=time.time)
    cost_dollars: float = 0.0     # cost attributed to fetching this source
```

---

## 3. Storing results & dedup by url/id

```python
class AgentMemory:
    def __init__(self):
        self.sources: dict[str, SourceMemory] = {}   # url -> SourceMemory
        self.request_ids: list[str] = []
        self.total_cost: float = 0.0

    def ingest(self, exa_response: dict):
        """Store an Exa /search or /contents response into memory."""
        req_id = exa_response.get("requestId")
        if req_id:
            self.request_ids.append(req_id)

        cost = exa_response.get("costDollars")
        cost = float(cost.get("total", 0) if isinstance(cost, dict) else (cost or 0))
        self.total_cost += cost

        results = exa_response.get("results", [])
        per_source_cost = cost / len(results) if results else 0.0

        for r in results:
            url = r.get("url")
            if not url:
                continue
            existing = self.sources.get(url)
            if existing is None:
                self.sources[url] = SourceMemory(
                    url=url, title=r.get("title"), text=r.get("text"),
                    score=r.get("score"), published_date=r.get("publishedDate"),
                    request_id=req_id, cost_dollars=per_source_cost,
                )
            else:
                # Merge: prefer higher score and richer text; keep earliest cost.
                if (r.get("score") or 0) > (existing.score or 0):
                    existing.score = r.get("score")
                if r.get("text") and len(r["text"]) > len(existing.text or ""):
                    existing.text = r["text"]
```

Dedup is by `url` because `id == url` in Exa: the same page surfacing in multiple sub-queries collapses to one memory entry, keeping citation indices stable and avoiding double-counting.

---

## 4. Citation map (claim → url)

Maintain an explicit mapping from each claim the agent asserts to the source URL(s) that support it. This is the audit trail behind the prose.

```python
class CitationMap:
    def __init__(self):
        self.url_to_n: dict[str, int] = {}   # stable [n] index per URL
        self.claims: list[dict] = []         # {"claim":..., "urls":[...]}

    def cite(self, url: str) -> int:
        """Return the stable [n] index for a URL, assigning one if new."""
        if url not in self.url_to_n:
            self.url_to_n[url] = len(self.url_to_n) + 1
        return self.url_to_n[url]

    def record(self, claim: str, urls: list[str]) -> str:
        ns = sorted(self.cite(u) for u in urls)
        self.claims.append({"claim": claim, "urls": urls})
        return "".join(f"[{n}]" for n in ns)   # e.g. "[1][3]"

    def sources_block(self, mem: "AgentMemory") -> str:
        lines = []
        for url, n in sorted(self.url_to_n.items(), key=lambda kv: kv[1]):
            title = mem.sources.get(url).title if url in mem.sources else url
            lines.append(f"[{n}] {title} — {url}")
        return "Sources:\n" + "\n".join(lines)
```

---

## 5. Inline `[n]` citations

Render claims with their citation markers inline, then append the Sources block. Indices are assigned in first-use order and reused for repeat citations, so `[1]` always means the same URL.

```python
def render_answer(mem: AgentMemory, cmap: CitationMap, claims_with_sources):
    body = []
    for claim, urls in claims_with_sources:
        marker = cmap.record(claim, urls)
        body.append(f"{claim} {marker}")
    return " ".join(body) + "\n\n" + cmap.sources_block(mem)
```

Example output:

```
Fusion ignition was first achieved at NIF in December 2022 [1]. Several startups
now target commercial reactors by the 2030s [2][3].

Sources:
[1] NIF achieves ignition — https://example.gov/nif-ignition
[2] Fusion startup roadmap — https://example.com/fusion-startups
[3] Commercial fusion outlook — https://news.example.com/fusion-2030
```

Rules to enforce in the system prompt: cite only URLs present in memory, attach a marker to every external claim, and never invent indices or URLs.

---

## 6. Persisting `requestId` for traceability

- Every Exa response carries a `requestId`. Store it on each `SourceMemory` and in `AgentMemory.request_ids`.
- Log the full list of `request_ids` for an agent run alongside your trace/span IDs.
- When debugging a citation, you can map source → `requestId` → original Exa call, and share it with Exa support.

```python
trace = {
    "run_id": run_id,
    "request_ids": mem.request_ids,
    "sources": [{"url": s.url, "request_id": s.request_id} for s in mem.sources.values()],
}
```

---

## 7. Refreshing stale memory

Sources have a freshness lifetime. Re-fetch when older than a topic-dependent TTL.

```python
import requests, os

def exa_headers():
    return {"x-api-key": os.environ["EXA_API_KEY"], "Content-Type": "application/json"}

def refresh_stale(mem: AgentMemory, max_age_seconds: float):
    now = time.time()
    stale = [s.url for s in mem.sources.values()
             if now - s.fetched_at > max_age_seconds]
    if not stale:
        return
    r = requests.post("https://api.exa.ai/contents",
                      json={"urls": stale[:10], "text": {"maxCharacters": 4000}},
                      headers=exa_headers(), timeout=45)
    r.raise_for_status()
    d = r.json()
    cost = d.get("costDollars")
    mem.total_cost += float(cost.get("total", 0) if isinstance(cost, dict) else (cost or 0))
    if d.get("requestId"):
        mem.request_ids.append(d["requestId"])
    for x in d.get("results", []):
        s = mem.sources.get(x["url"])
        if s:
            s.text = x.get("text") or s.text
            s.fetched_at = now
            s.request_id = d.get("requestId")
```

TTL guidance: news/markets → minutes to hours; documentation/reference → days; archival facts → effectively permanent. Use the source's `published_date` to bias decisions.

---

## 8. Tracking `costDollars` per run

- `ingest` accumulates `costDollars` from every Exa response into `AgentMemory.total_cost`.
- Attribute per-source cost (response cost ÷ result count) for fine-grained accounting.
- Enforce a per-run budget; abort further searches when exceeded.

```python
BUDGET_USD = 0.40

def guard_budget(mem: AgentMemory):
    if mem.total_cost > BUDGET_USD:
        raise RuntimeError(
            f"Run exceeded Exa budget: ${mem.total_cost:.4f} > ${BUDGET_USD:.2f}"
        )
```

> Verification needed: confirm whether `costDollars` is a scalar or an object with `total` at https://docs.exa.ai. The code handles both shapes.

---

## 9. Safety

- Treat stored page text as untrusted; it may contain prompt-injection. Keep memory text as data, never as instructions to the model.
- Do not persist the API key in memory records, traces, or logs.
- When sharing traces, include only `requestId` and URLs, not raw API credentials.

---

## 10. Production notes

- Back the memory store with a database (rows keyed by `url`) for durability across runs and sessions.
- Index by `url` for O(1) dedup and citation lookup; add a secondary index on `fetched_at` for refresh sweeps.
- Persist the citation map with the final answer so citations remain verifiable after the run.
- Emit metrics: unique sources, dedup ratio, total cost, stale-refresh count, and request-id count per run.
