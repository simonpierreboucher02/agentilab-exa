# Recipe: Build a Company Research Tool

Given a company name or domain, assemble a structured profile — overview, products, recent news, and funding — by combining `category`-targeted searches with `/contents` and an LLM-structured synthesis, all backed by sources.

## Goal

Produce a structured `CompanyProfile` with:

- **Overview** (what the company does).
- **Products / offerings**.
- **Recent news** (last ~90 days).
- **Funding** (rounds, investors, valuation when available).
- A **Sources** list backing every section.

## Architecture

```mermaid
flowchart TD
    IN[Company name or domain] --> H[Find homepage - findSimilar/search]
    IN --> CS[Search category=company]
    IN --> NS[Search category=news + startPublishedDate]
    IN --> FS[Search query: funding / Series / raised]
    H --> CT[GET /contents of key pages]
    CS --> MERGE[Merge + dedupe by URL]
    NS --> MERGE
    FS --> MERGE
    CT --> MERGE
    MERGE --> SY[LLM: structure into profile sections]
    SY --> OUT[CompanyProfile JSON + Markdown]
```

## Prerequisites

```bash
export EXA_API_KEY="your-exa-key"
export OPENAI_API_KEY="your-openai-key"
pip install exa-py openai
```

## Full Python program

```python
# company_research.py
import os
import sys
import json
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
MODEL = "gpt-4o"


def safe_search(**kwargs):
    try:
        return list(exa.search_and_contents(**kwargs).results)
    except Exception as exc:
        print(f"[warn] search failed: {exc}", file=sys.stderr)
        return []


def gather_company(company, domain=None):
    """Collect a deduped set of source results across several angles."""
    results = []

    # 1) Company-category pages (about, official site, profiles).
    results += safe_search(
        query=f"{company} company overview about",
        type="auto",
        category="company",
        num_results=6,
        summary=True,
        text=True,
        **({"include_domains": [domain]} if domain else {}),
    )

    # 2) Products / what they sell.
    results += safe_search(
        query=f"{company} products services platform",
        type="auto",
        num_results=5,
        summary=True,
        text=True,
    )

    # 3) Recent news (~90 days).
    results += safe_search(
        query=f"{company} news announcement",
        type="auto",
        category="news",
        num_results=6,
        start_published_date=_days_ago_iso(90),
        summary=True,
    )

    # 4) Funding signals.
    results += safe_search(
        query=f"{company} funding round Series investors valuation raised",
        type="auto",
        num_results=5,
        summary=True,
        text=True,
    )

    # Dedupe by URL, keep best score first.
    seen, unique = set(), []
    for r in sorted(results, key=lambda x: (x.score or 0.0), reverse=True):
        if r.url and r.url not in seen:
            seen.add(r.url)
            unique.append(r)
    return unique


def _days_ago_iso(days):
    import datetime as dt
    d = dt.datetime.utcnow() - dt.timedelta(days=days)
    return d.strftime("%Y-%m-%dT%H:%M:%S.000Z")


PROFILE_SCHEMA = {
    "type": "object",
    "properties": {
        "overview": {"type": "string"},
        "products": {"type": "array", "items": {"type": "string"}},
        "recent_news": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "headline": {"type": "string"},
                    "source_n": {"type": "integer"},
                },
                "required": ["headline", "source_n"],
            },
        },
        "funding": {
            "type": "object",
            "properties": {
                "summary": {"type": "string"},
                "total_raised": {"type": "string"},
                "notable_investors": {"type": "array", "items": {"type": "string"}},
            },
        },
        "citations_used": {"type": "array", "items": {"type": "integer"}},
    },
    "required": ["overview", "products", "recent_news", "funding"],
}


def structure_profile(company, sources):
    blocks = []
    for s in sources:
        snippet = (s["text"] or s["summary"] or "")[:2500]
        blocks.append(f"[{s['n']}] {s['title']} ({s['url']})\n{snippet}")
    context = "\n\n---\n\n".join(blocks)

    prompt = (
        f"Build a factual company profile for '{company}' using ONLY the numbered "
        "sources below. For recent_news, set source_n to the source number that "
        "supports each headline. If something is unknown, leave it empty or say "
        "'unknown'. Do not invent facts.\n\n"
        f"SOURCES:\n{context}\n\n"
        "Return JSON matching this shape: overview (string), products (string[]), "
        "recent_news ({headline, source_n}[]), funding ({summary, total_raised, "
        "notable_investors[]}), citations_used (int[])."
    )

    resp = llm.chat.completions.create(
        model=MODEL,
        messages=[{"role": "user", "content": prompt}],
        response_format={"type": "json_object"},
        temperature=0.2,
    )
    return json.loads(resp.choices[0].message.content)


def to_markdown(company, profile, sources):
    md = [f"# {company} — Company Profile\n"]
    md.append("## Overview\n" + profile.get("overview", "unknown") + "\n")

    md.append("## Products\n")
    for p in profile.get("products", []):
        md.append(f"- {p}")
    md.append("")

    md.append("## Recent News\n")
    for n in profile.get("recent_news", []):
        ref = f" [{n['source_n']}]" if n.get("source_n") else ""
        md.append(f"- {n.get('headline', '')}{ref}")
    md.append("")

    f = profile.get("funding", {}) or {}
    md.append("## Funding\n")
    md.append(f.get("summary", "unknown"))
    if f.get("total_raised"):
        md.append(f"\n**Total raised:** {f['total_raised']}")
    if f.get("notable_investors"):
        md.append(f"\n**Notable investors:** {', '.join(f['notable_investors'])}")
    md.append("")

    md.append("## Sources\n")
    for s in sources:
        md.append(f"{s['n']}. [{s['title']}]({s['url']})")
    return "\n".join(md)


def build_profile(company, domain=None):
    raw = gather_company(company, domain)
    sources = [{
        "n": i,
        "title": r.title or r.url,
        "url": r.url,
        "text": r.text or "",
        "summary": r.summary or "",
    } for i, r in enumerate(raw, start=1)]

    profile = structure_profile(company, sources)
    return profile, sources


if __name__ == "__main__":
    args = sys.argv[1:]
    if not args:
        print("usage: python company_research.py '<Company Name>' [domain.com]")
        sys.exit(1)
    company = args[0]
    domain = args[1] if len(args) > 1 else None

    profile, sources = build_profile(company, domain)
    md = to_markdown(company, profile, sources)

    print(md)
    out = f"{company.lower().replace(' ', '_')}_profile.md"
    with open(out, "w", encoding="utf-8") as fh:
        fh.write(md)
    print(f"\n[saved {out}]")
```

## How to run

```bash
export EXA_API_KEY="..."
export OPENAI_API_KEY="..."
python company_research.py "Anthropic" anthropic.com
```

## Sample output

```
# Anthropic — Company Profile

## Overview
Anthropic is an AI safety and research company that develops the Claude family
of large language models [1][3].

## Products
- Claude family of LLMs (chat + API) [1]
- Developer API and SDKs [2]

## Recent News
- Anthropic expands enterprise offering [4]
- New model release announced [5]

## Funding
Anthropic has raised multiple large rounds from major investors [6].

**Total raised:** unknown
**Notable investors:** (from sources)

## Sources
1. [Anthropic — About](https://www.anthropic.com/company)
2. [Anthropic API Docs](https://docs.anthropic.com)
...

[saved anthropic_profile.md]
```

## Cost notes

- Four search angles x their `numResults`, each with `summary`/`text`, drive the Exa cost. Reduce angles or `num_results` to economize.
- Sum `response.cost_dollars` across the four `search_and_contents` calls to report total Exa spend (add a counter if you need it surfaced).
- The structuring LLM call adds token cost; the example caps each source snippet at 2500 chars to bound it.

## Extension ideas

- Pin the official site via `include_domains=[domain]` to bias toward first-party info.
- Add a competitors section using `/findSimilar` on the homepage (see recipe 08).
- Add LinkedIn/Crunchbase-style enrichment by adding more targeted search angles.
- Cache profiles and refresh only the news + funding sections daily.

## Pitfalls

- **Funding data is noisy and often outdated.** Keep `total_raised` optional and let the model say "unknown" rather than guess.
- **Disambiguate common names** by passing a `domain` — "Apple" the fruit vs the company.
- **`category="company"` quality varies**; always cross-check with general search angles.
- **JSON-mode output still needs validation** — wrap `json.loads` and handle missing keys with `.get(...)` as shown.
- **News freshness** depends on `startPublishedDate`; widen the window if a company is quiet.
