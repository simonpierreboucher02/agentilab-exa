# Recipe: Get Contents from URLs

Take a list of URLs and fetch clean, parsed page content (text, highlights, summary) with `POST /contents`. Handle pages that fail to crawl, use the live-crawl option for fresh pages, and save results to disk.

## Goal

Build a `get_contents()` helper that:

- Accepts any list of URLs.
- Returns clean `text`, optional `highlights`, and an optional `summary` per URL.
- Optionally forces a **live crawl** for pages that may be new or behind a stale cache.
- Gracefully reports URLs that could not be fetched.
- Saves each page to a `.txt`/`.json` file.

## Architecture

```mermaid
flowchart LR
    A[URLs] --> B[Batch into chunks]
    B --> C[POST /contents]
    C --> D{results[]}
    D --> E[Got text?]
    E -- yes --> F[Save to disk]
    E -- no --> G[Record as failed]
    C --> H[costDollars]
```

## Prerequisites

```bash
export EXA_API_KEY="your-key-here"
pip install requests        # or: pip install exa-py
```

## Step 1 — Raw HTTP version

```python
# get_contents.py
import os
import sys
import json
import re
import pathlib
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


def chunked(seq, size):
    for i in range(0, len(seq), size):
        yield seq[i:i + size]


def get_contents(
    urls,
    *,
    want_text=True,
    want_highlights=False,
    want_summary=False,
    livecrawl=None,          # None | "never" | "fallback" | "always" | "preferred"
    batch_size=20,
    timeout=60,
):
    """Fetch contents for a list of URLs.

    Returns (results, failed_urls, total_cost).
    `results` is a list of dicts with at least {id, url, title, text?}.
    `failed_urls` are URLs that came back with no usable text.
    """
    all_results = []
    total_cost = 0.0

    for batch in chunked(list(urls), batch_size):
        body = {"urls": batch}
        if want_text:
            body["text"] = True
        if want_highlights:
            body["highlights"] = True
        if want_summary:
            body["summary"] = True
        if livecrawl:
            body["livecrawl"] = livecrawl

        try:
            resp = SESSION.post(f"{BASE_URL}/contents", json=body, timeout=timeout)
            resp.raise_for_status()
        except requests.exceptions.HTTPError as exc:
            detail = ""
            try:
                detail = json.dumps(exc.response.json(), indent=2)
            except Exception:
                detail = exc.response.text if exc.response is not None else str(exc)
            raise requests.HTTPError(f"Exa contents failed: {detail}") from exc
        except requests.exceptions.RequestException as exc:
            raise RuntimeError(f"Network error talking to Exa: {exc}") from exc

        data = resp.json()
        all_results.extend(data.get("results", []))
        cost = (data.get("costDollars") or {}).get("total", 0) or 0
        total_cost += cost

    # A page "failed" if Exa returned no result for it OR returned empty text.
    returned_urls = {r.get("url") for r in all_results}
    failed = [u for u in urls if u not in returned_urls]

    usable = []
    for r in all_results:
        text = (r.get("text") or "").strip()
        if want_text and not text:
            failed.append(r.get("url"))
        else:
            usable.append(r)

    return usable, failed, total_cost


def slugify(url):
    slug = re.sub(r"^https?://", "", url)
    slug = re.sub(r"[^a-zA-Z0-9]+", "-", slug).strip("-")
    return slug[:120] or "page"


def save_results(results, out_dir="contents_out"):
    out = pathlib.Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    for r in results:
        base = slugify(r.get("url", "page"))
        # Full JSON record (text + metadata + highlights/summary).
        (out / f"{base}.json").write_text(
            json.dumps(r, indent=2, ensure_ascii=False), encoding="utf-8"
        )
        # Plain-text convenience copy.
        if r.get("text"):
            (out / f"{base}.txt").write_text(r["text"], encoding="utf-8")
    print(f"Saved {len(results)} pages to {out.resolve()}")


if __name__ == "__main__":
    urls = sys.argv[1:] or [
        "https://exa.ai",
        "https://docs.exa.ai",
    ]

    results, failed, cost = get_contents(
        urls,
        want_text=True,
        want_summary=True,
        # Force fresh crawls so we never serve a stale cache for these URLs.
        livecrawl="always",
    )

    for r in results:
        text = r.get("text") or ""
        print(f"== {r.get('title') or r.get('url')} ==")
        print(f"   {r.get('url')}")
        print(f"   chars: {len(text)}")
        if r.get("summary"):
            print(f"   summary: {r['summary'].strip()[:300]}")
        print()

    if failed:
        print("FAILED to fetch usable text for:")
        for u in failed:
            print(f"  - {u}")

    save_results(results)
    print(f"\nEstimated cost: ${cost:.4f}")
```

## Step 2 — SDK version (Python)

```python
# get_contents_sdk.py
import os
import sys
from exa_py import Exa

api_key = os.environ.get("EXA_API_KEY")
if not api_key:
    sys.exit("ERROR: set EXA_API_KEY first.")

exa = Exa(api_key)

urls = sys.argv[1:] or ["https://exa.ai", "https://docs.exa.ai"]

response = exa.get_contents(
    urls,
    text=True,
    summary=True,
    livecrawl="always",   # "never" | "fallback" | "always" | "preferred"
)

for r in response.results:
    print(r.title or r.url)
    print(" ", r.url)
    print("  chars:", len(r.text or ""))
    print()

print("Cost:", getattr(response, "cost_dollars", None))
```

## Step 3 — JS/TS version (optional)

```ts
// getContents.ts  ->  npm i exa-js
import Exa from "exa-js";

const exa = new Exa(process.env.EXA_API_KEY!);

const urls = process.argv.slice(2);
const targets = urls.length ? urls : ["https://exa.ai", "https://docs.exa.ai"];

const res = await exa.getContents(targets, {
  text: true,
  summary: true,
  livecrawl: "always",
});

for (const r of res.results) {
  console.log(r.title ?? r.url, "->", (r.text ?? "").length, "chars");
}
console.log("Cost:", res.costDollars);
```

## Live-crawl options

| Value        | Behavior                                                              |
|--------------|----------------------------------------------------------------------|
| `never`      | Only use Exa's cache. Fastest, may be stale or empty for new pages.  |
| `fallback`   | Use cache; crawl live only when no cached copy exists.               |
| `preferred`  | Prefer a live crawl, fall back to cache on failure.                  |
| `always`     | Always crawl live. Freshest, slowest, most expensive.               |

> Verification needed: confirm the exact set of accepted `livecrawl` values and defaults with https://docs.exa.ai.

## How to run

```bash
export EXA_API_KEY="your-key-here"
python get_contents.py https://exa.ai https://news.ycombinator.com
```

## Sample output

```
== Exa | Web Search API ==
   https://exa.ai
   chars: 4821
   summary: Exa is a search engine built for AI applications, offering neural search…

== Exa Docs ==
   https://docs.exa.ai
   chars: 2210

Saved 2 pages to /work/contents_out

Estimated cost: $0.0040
```

## Cost notes

- `/contents` is billed per fetched page; `livecrawl="always"` is the most expensive mode because it bypasses the cache every time.
- Adding `summary` invokes a model and adds cost on top of raw text extraction.
- Batching many URLs in one request reduces round-trips but not per-page cost.

## Extension ideas

- Add a retry pass for `failed` URLs with `livecrawl="always"`.
- Strip boilerplate or truncate to N tokens before feeding text to an LLM.
- Store results in SQLite keyed by URL + fetch timestamp to build a content cache.
- Combine with recipe 01: search first, then pull full contents only for the top hits.

## Pitfalls

- **Some URLs will silently return no text** (paywalls, JS-only pages, robots blocks). Always check for empty `text` and report failures — the example does this.
- **`/contents` will not invent results for unreachable URLs**; a missing URL simply won't appear in `results`. Compare against your input list to find gaps.
- **Large batches can hit timeouts.** Keep `batch_size` modest (10–20) and raise `timeout` when using `livecrawl="always"`.
- Sanitize filenames before saving — raw URLs contain `/`, `?`, and `:`.
