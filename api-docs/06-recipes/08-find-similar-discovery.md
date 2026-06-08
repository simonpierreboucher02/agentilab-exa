# Recipe: Find-Similar Discovery

Use `POST /findSimilar` to discover related sources from a single seed URL — competitors of a company, papers related to a paper, or articles like a given article — then rank by score and expand into a curated reading list with `/contents`.

## Goal

From one seed URL:

- Find similar pages with `/findSimilar`.
- Optionally **expand** (run find-similar on the best new hits) to widen discovery.
- Filter out the seed's own domain and obvious duplicates.
- Rank by `score`, fetch summaries via `/contents`, and emit a Markdown reading list.

## Architecture

```mermaid
flowchart TD
    SEED[Seed URL] --> FS[POST /findSimilar]
    FS --> F1[Filter: drop seed domain + dupes]
    F1 --> Q{Expand?}
    Q -- yes --> EXP[findSimilar on top-K new hits]
    EXP --> MERGE[Merge + dedupe by URL]
    Q -- no --> MERGE
    MERGE --> RANK[Sort by score]
    RANK --> CT[GET /contents for summaries]
    CT --> OUT[Ranked reading list - Markdown]
```

## Prerequisites

```bash
export EXA_API_KEY="your-exa-key"
pip install requests        # or: pip install exa-py
```

## Full pipeline (raw HTTP)

```python
# find_similar.py
import os
import sys
import json
from urllib.parse import urlparse
import requests

EXA_API_KEY = os.environ.get("EXA_API_KEY")
if not EXA_API_KEY:
    sys.exit("ERROR: set EXA_API_KEY.")

BASE_URL = "https://api.exa.ai"
SESSION = requests.Session()
SESSION.headers.update({"x-api-key": EXA_API_KEY, "Content-Type": "application/json"})


def domain_of(url):
    try:
        return urlparse(url).netloc.lower().replace("www.", "")
    except Exception:
        return ""


def find_similar(url, *, num_results=10, exclude_source_domain=True,
                 include_domains=None, exclude_domains=None, timeout=30):
    body = {"url": url, "numResults": num_results}
    if include_domains:
        body["includeDomains"] = include_domains
    if exclude_domains:
        body["excludeDomains"] = exclude_domains
    # Many find-similar use-cases want to exclude the seed's own site.
    if exclude_source_domain:
        seed_dom = domain_of(url)
        if seed_dom:
            body["excludeDomains"] = list(set((body.get("excludeDomains") or []) + [seed_dom]))

    try:
        resp = SESSION.post(f"{BASE_URL}/findSimilar", json=body, timeout=timeout)
        resp.raise_for_status()
    except requests.exceptions.HTTPError as exc:
        detail = exc.response.text if exc.response is not None else str(exc)
        raise requests.HTTPError(f"Exa /findSimilar failed: {detail}") from exc
    data = resp.json()
    return data.get("results", []), (data.get("costDollars") or {}).get("total", 0) or 0


def discover(seed_url, *, num_results=10, expand=False, expand_top=3,
             expand_each=6):
    """Find similar pages; optionally expand on the strongest new hits."""
    total_cost = 0.0
    results, cost = find_similar(seed_url, num_results=num_results)
    total_cost += cost

    by_url = {}
    seed_dom = domain_of(seed_url)
    for r in results:
        u = r.get("url")
        if u and domain_of(u) != seed_dom:
            by_url[u] = r

    if expand:
        # Expand on the top-N strongest hits to broaden the net.
        ranked = sorted(by_url.values(), key=lambda r: (r.get("score") or 0.0), reverse=True)
        for r in ranked[:expand_top]:
            more, cost = find_similar(r["url"], num_results=expand_each)
            total_cost += cost
            for m in more:
                u = m.get("url")
                if u and u not in by_url and domain_of(u) != seed_dom:
                    by_url[u] = m

    final = sorted(by_url.values(), key=lambda r: (r.get("score") or 0.0), reverse=True)
    return final, total_cost


def enrich_with_summaries(results, limit=15):
    """Fetch summaries for the top results via /contents."""
    top = results[:limit]
    urls = [r["url"] for r in top]
    if not urls:
        return top, 0.0
    body = {"urls": urls, "summary": True}
    try:
        resp = SESSION.post(f"{BASE_URL}/contents", json=body, timeout=60)
        resp.raise_for_status()
        data = resp.json()
        summaries = {r.get("url"): r.get("summary") for r in data.get("results", [])}
        cost = (data.get("costDollars") or {}).get("total", 0) or 0
    except requests.exceptions.RequestException as exc:
        print(f"[warn] contents failed: {exc}", file=sys.stderr)
        summaries, cost = {}, 0.0
    for r in top:
        r["_summary"] = summaries.get(r["url"], "")
    return top, cost


def to_markdown(seed_url, results):
    md = [f"# Reading list — pages similar to {seed_url}\n"]
    for i, r in enumerate(results, start=1):
        title = r.get("title") or r.get("url")
        score = r.get("score")
        score_str = f"{score:.3f}" if isinstance(score, (int, float)) else "n/a"
        md.append(f"## {i}. [{title}]({r.get('url')})")
        md.append(f"_score: {score_str}_  ")
        if r.get("_summary"):
            md.append(r["_summary"].strip())
        md.append("")
    return "\n".join(md)


if __name__ == "__main__":
    if len(sys.argv) < 2:
        print("usage: python find_similar.py <seed_url> [--expand]")
        sys.exit(1)

    seed = sys.argv[1]
    expand = "--expand" in sys.argv[2:]

    results, disc_cost = discover(seed, num_results=12, expand=expand)
    enriched, content_cost = enrich_with_summaries(results, limit=15)

    md = to_markdown(seed, enriched)
    print(md)

    out = "reading_list.md"
    with open(out, "w", encoding="utf-8") as f:
        f.write(md)
    print(f"\n[saved {out}]")
    print(f"Estimated cost: ${disc_cost + content_cost:.4f}")
```

## SDK version (Python)

```python
# find_similar_sdk.py
import os, sys
from exa_py import Exa

exa = Exa(os.environ["EXA_API_KEY"])
seed = sys.argv[1] if len(sys.argv) > 1 else "https://exa.ai"

resp = exa.find_similar_and_contents(
    seed,
    num_results=10,
    exclude_source_domain=True,   # drop the seed's own site
    summary=True,
)
for i, r in enumerate(sorted(resp.results, key=lambda x: (x.score or 0), reverse=True), 1):
    print(f"{i}. {r.title}  ({r.score:.3f})" if r.score else f"{i}. {r.title}")
    print(f"   {r.url}")
print("Cost:", getattr(resp, "cost_dollars", None))
```

> Verification needed: confirm `find_similar_and_contents` / `exclude_source_domain` parameter names with https://docs.exa.ai.

## Use cases

| Seed URL                         | What `/findSimilar` discovers           |
|----------------------------------|------------------------------------------|
| A company homepage               | Competitors and peers                    |
| An arXiv / journal paper         | Related research papers                  |
| A blog post or news article      | Similar articles and alternative takes   |
| A product/pricing page           | Competing products                       |

## How to run

```bash
export EXA_API_KEY="..."

# Basic discovery
python find_similar.py "https://www.anthropic.com"

# Wider net (expands on top hits)
python find_similar.py "https://arxiv.org/abs/2005.11401" --expand
```

## Sample output

```
# Reading list — pages similar to https://www.anthropic.com

## 1. [OpenAI](https://openai.com)
_score: 0.241_
AI research lab building general-purpose models and APIs…

## 2. [Cohere](https://cohere.com)
_score: 0.219_
Enterprise LLM platform focused on retrieval and generation…

[saved reading_list.md]
Estimated cost: $0.0180
```

## Cost notes

- Base discovery is one `/findSimilar` call. `--expand` multiplies cost by roughly `1 + expand_top` calls, so use it deliberately.
- Adding summaries calls `/contents` once for the top `limit` URLs — the example caps this at 15 to bound cost.
- Each response carries `costDollars`; the script sums discovery + contents cost.

## Extension ideas

- Feed the seed company's homepage in, then run recipe 06 on each discovered competitor to auto-build a market map.
- For papers, set `category="research paper"` and `include_domains=["arxiv.org"]` to stay academic.
- Score-threshold the list (drop `< 0.15`) before presenting.
- Persist discovered URLs and run periodically to catch newly-published similar content.

## Pitfalls

- **Always exclude the seed's own domain**, or you'll surface its subpages instead of true alternatives (the example does this by default).
- **`/findSimilar` needs a crawlable, representative seed URL** — a thin landing page yields weak results; prefer a content-rich page.
- **Scores are relative**, not absolute relevance — compare within a result set, not across different seeds.
- **Expansion can drift off-topic.** Keep `expand_top` small and re-rank the merged set by score.
- **Dedupe by URL** after expansion; the same page often resurfaces from multiple seeds.
