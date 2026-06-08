# Recipe: Search the Web

End-to-end neural web search with the Exa API: run a query, attach page contents, rank by relevance score, filter by domain and date, and pretty-print clean citations.

## Goal

Build a reusable `search_web()` helper that:

- Runs a **neural** (or `auto`/`keyword`/`fast`) search against `POST /search`.
- Pulls page **text**, **highlights**, and a **summary** in the same call.
- Sorts results by `score` (when present).
- Applies **domain** and **published-date** filters.
- Prints tidy, numbered citations you can drop into a report.

## Architecture

```mermaid
flowchart LR
    A[User query] --> B[Build search body]
    B --> C[POST /search with contents]
    C --> D{results[]}
    D --> E[Sort by score]
    E --> F[Filter / dedupe]
    F --> G[Pretty-print citations]
    C --> H[costDollars]
```

## Prerequisites

- An Exa API key from https://dashboard.exa.ai. Never hardcode it.
- Python 3.9+ and either the official SDK or just `requests`.

```bash
export EXA_API_KEY="your-key-here"

# Option A: official SDK
pip install exa-py

# Option B: raw HTTP
pip install requests
```

## Step 1 — Raw HTTP version (no SDK)

This is the most portable, copy-paste-grade version. It depends only on `requests`.

```python
# search_web.py
import os
import sys
import json
import requests

EXA_API_KEY = os.environ.get("EXA_API_KEY")
if not EXA_API_KEY:
    sys.exit("ERROR: set the EXA_API_KEY environment variable first.")

BASE_URL = "https://api.exa.ai"
SESSION = requests.Session()
SESSION.headers.update({
    "x-api-key": EXA_API_KEY,
    "Content-Type": "application/json",
})


def search_web(
    query,
    *,
    search_type="neural",        # "auto" | "neural" | "keyword" | "fast"
    category=None,               # e.g. "news", "research paper", "company"
    num_results=10,
    include_domains=None,
    exclude_domains=None,
    start_published_date=None,   # ISO 8601, e.g. "2024-01-01T00:00:00.000Z"
    end_published_date=None,
    want_text=True,
    want_highlights=True,
    want_summary=True,
    timeout=30,
):
    """Run an Exa search and return (results, cost_dollars).

    Raises requests.HTTPError on non-2xx responses.
    """
    contents = {}
    if want_text:
        contents["text"] = True
    if want_highlights:
        contents["highlights"] = True
    if want_summary:
        contents["summary"] = True

    body = {
        "query": query,
        "type": search_type,
        "numResults": num_results,
    }
    if category:
        body["category"] = category
    if include_domains:
        body["includeDomains"] = include_domains
    if exclude_domains:
        body["excludeDomains"] = exclude_domains
    if start_published_date:
        body["startPublishedDate"] = start_published_date
    if end_published_date:
        body["endPublishedDate"] = end_published_date
    if contents:
        body["contents"] = contents

    try:
        resp = SESSION.post(f"{BASE_URL}/search", json=body, timeout=timeout)
        resp.raise_for_status()
    except requests.exceptions.HTTPError as exc:
        # Surface the API error body, which usually explains what went wrong.
        detail = ""
        try:
            detail = json.dumps(exc.response.json(), indent=2)
        except Exception:
            detail = exc.response.text if exc.response is not None else str(exc)
        raise requests.HTTPError(f"Exa search failed: {detail}") from exc
    except requests.exceptions.RequestException as exc:
        raise RuntimeError(f"Network error talking to Exa: {exc}") from exc

    data = resp.json()
    results = data.get("results", [])

    # Sort by score descending when scores are present (neural/auto return them).
    results.sort(key=lambda r: r.get("score") or 0.0, reverse=True)

    cost = (data.get("costDollars") or {})
    return results, cost


def dedupe_by_url(results):
    """Drop duplicate URLs, keeping the first (highest-scored) occurrence."""
    seen = set()
    unique = []
    for r in results:
        url = r.get("url")
        if url and url not in seen:
            seen.add(url)
            unique.append(r)
    return unique


def print_citations(results):
    for i, r in enumerate(results, start=1):
        title = r.get("title") or "(untitled)"
        url = r.get("url", "")
        score = r.get("score")
        published = r.get("publishedDate") or "n/a"
        author = r.get("author") or "n/a"

        score_str = f"{score:.3f}" if isinstance(score, (int, float)) else "n/a"
        print(f"[{i}] {title}")
        print(f"    URL:       {url}")
        print(f"    Score:     {score_str}   Published: {published}   Author: {author}")

        summary = r.get("summary")
        if summary:
            print(f"    Summary:   {summary.strip()}")

        highlights = r.get("highlights") or []
        for h in highlights[:2]:
            print(f"    Highlight: …{h.strip()}…")
        print()


if __name__ == "__main__":
    q = " ".join(sys.argv[1:]) or "best practices for retrieval augmented generation"

    results, cost = search_web(
        q,
        search_type="neural",
        num_results=8,
        exclude_domains=["pinterest.com", "quora.com"],
        # Only pages published in the last ~year:
        start_published_date="2024-06-01T00:00:00.000Z",
    )
    results = dedupe_by_url(results)

    print(f"Query: {q}\n")
    print_citations(results)
    print(f"Estimated cost: ${cost.get('total', 0)} (raw: {json.dumps(cost)})")
```

## Step 2 — Official SDK version (Python)

The `exa-py` SDK wraps the same endpoint with `search_and_contents`, which is convenient when you always want contents back.

```python
# search_web_sdk.py
import os
import sys
from exa_py import Exa

api_key = os.environ.get("EXA_API_KEY")
if not api_key:
    sys.exit("ERROR: set the EXA_API_KEY environment variable first.")

exa = Exa(api_key)

query = " ".join(sys.argv[1:]) or "retrieval augmented generation best practices"

response = exa.search_and_contents(
    query,
    type="neural",
    num_results=8,
    exclude_domains=["pinterest.com", "quora.com"],
    start_published_date="2024-06-01T00:00:00.000Z",
    text=True,
    highlights=True,
    summary=True,
)

# response.results is a list of Result objects.
results = sorted(response.results, key=lambda r: (r.score or 0.0), reverse=True)

for i, r in enumerate(results, start=1):
    print(f"[{i}] {r.title}")
    print(f"    {r.url}")
    if r.score is not None:
        print(f"    score={r.score:.3f}  published={r.published_date}")
    if r.summary:
        print(f"    summary: {r.summary.strip()}")
    print()

# Cost data is exposed on the response object.
print("Cost:", getattr(response, "cost_dollars", None))
```

## Step 3 — JS/TS version (optional)

```ts
// searchWeb.ts  ->  npm i exa-js
import Exa from "exa-js";

const apiKey = process.env.EXA_API_KEY;
if (!apiKey) throw new Error("Set EXA_API_KEY first.");

const exa = new Exa(apiKey);

async function main() {
  const query = process.argv.slice(2).join(" ") ||
    "retrieval augmented generation best practices";

  const res = await exa.searchAndContents(query, {
    type: "neural",
    numResults: 8,
    excludeDomains: ["pinterest.com", "quora.com"],
    startPublishedDate: "2024-06-01T00:00:00.000Z",
    text: true,
    highlights: true,
    summary: true,
  });

  const results = [...res.results].sort(
    (a, b) => (b.score ?? 0) - (a.score ?? 0),
  );

  results.forEach((r, i) => {
    console.log(`[${i + 1}] ${r.title}`);
    console.log(`    ${r.url}`);
    if (r.score != null) console.log(`    score=${r.score.toFixed(3)}`);
    if (r.summary) console.log(`    summary: ${r.summary.trim()}`);
    console.log();
  });

  console.log("Cost:", res.costDollars);
}

main().catch((e) => {
  console.error("Search failed:", e);
  process.exit(1);
});
```

## How to run

```bash
export EXA_API_KEY="your-key-here"

# Raw HTTP
python search_web.py "vector database benchmarks 2025"

# SDK
python search_web_sdk.py "vector database benchmarks 2025"

# TS
npx tsx searchWeb.ts "vector database benchmarks 2025"
```

## Sample output

```
Query: vector database benchmarks 2025

[1] Benchmarking Vector Databases at Scale
    URL:       https://example-blog.com/vector-db-benchmarks
    Score:     0.214   Published: 2025-02-11T00:00:00.000Z   Author: J. Doe
    Summary:   A throughput/latency comparison across five popular vector stores…
    Highlight: …recall@10 stayed above 0.95 while p99 latency dropped 30%…

[2] ANN Index Tradeoffs Explained
    URL:       https://example-eng.dev/ann-tradeoffs
    Score:     0.198   Published: 2024-11-03T00:00:00.000Z   Author: n/a
    Summary:   How HNSW, IVF, and ScaNN trade memory for recall…

Estimated cost: $0.005 (raw: {"total": 0.005})
```

## Cost notes

- Every response includes a `costDollars` object. With raw HTTP it is `data["costDollars"]`; with the SDK it is `response.cost_dollars` (`response.costDollars` in JS).
- Requesting `text`, `highlights`, and `summary` together costs more than search alone. Drop the contents you do not need.
- `type:"fast"` is cheaper/faster but less precise than `neural`. Use it for high-volume or latency-sensitive paths.

> Verification needed: confirm the exact `costDollars` sub-fields and per-feature pricing with https://docs.exa.ai.

## Extension ideas

- Cache responses keyed by `(query, filters)` to avoid paying for repeat searches.
- Add a `min_score` threshold to drop weak matches before printing.
- Render citations as Markdown footnotes (`[^1]`) for direct paste into docs.
- Combine with `/findSimilar` (see recipe 08) to expand a strong result into a reading list.

## Pitfalls

- **`keyword` search returns no `score`.** Guard your sort with `r.get("score") or 0.0`.
- **Date filters expect full ISO 8601 with a `Z`** (`2024-06-01T00:00:00.000Z`), not bare `YYYY-MM-DD`.
- **`includeDomains`/`excludeDomains` are arrays**, even for a single domain.
- **Tight filters can starve neural search.** If you get few/no results, loosen the date window or switch `type` to `"auto"`.
- Always read `resp.raise_for_status()` errors — Exa returns a helpful JSON body explaining 4xx failures.
