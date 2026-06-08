# What Is Exa?

Exa is an **AI/neural web search API** built for machines — especially LLMs and AI agents — rather than for humans clicking through a results page. You send a query and Exa returns clean, relevant, structured results (titles, URLs, dates, authors, full page text, highlights, and summaries) that you can feed directly into a model or a downstream pipeline.

## The problem Exa solves

Traditional keyword search engines match *strings*, not *meaning*. If you search for `"a startup making cheap satellite internet"`, a keyword engine looks for pages containing those exact words. The page you actually want might say "low-cost orbital broadband provider" and never use any of your keywords — so it ranks poorly or is missed entirely.

At the same time, LLM-powered applications have a second problem: even when they find the right page, they get back raw HTML full of navigation, ads, and boilerplate. The model then wastes tokens and context on garbage instead of signal.

Exa attacks both problems:

| Problem | Classic search | Exa |
|---|---|---|
| Query understanding | Matches literal keywords | Matches **meaning** via embeddings (neural search) |
| Result payload | Links + snippets (you scrape the rest) | Links **plus cleaned `text`, `highlights`, `summary`** in one call |
| Built for | Human eyeballs | LLMs and agents |
| Answers | None — just links | `/answer` returns an **LLM answer with citations** |

## Neural vs keyword vs auto search

Exa lets you choose how a query is interpreted with the `type` field:

- **`type: "neural"`** — Embeddings-based semantic search. Exa converts your query and candidate documents into vectors and matches by *meaning*. Best for conceptual, descriptive, or exploratory queries ("companies working on carbon capture for cement").
- **`type: "keyword"`** — Classic literal matching. Best when you need an exact phrase, a specific name, a product SKU, an error string, or proper nouns where exact terms matter.
- **`type: "auto"`** — Exa decides per query whether neural or keyword will perform better and routes accordingly. This is the recommended default for most applications; it removes the guesswork.

```mermaid
flowchart LR
    Q["Your query"] --> T{"type?"}
    T -->|neural| N["Embedding match<br/>(by meaning)"]
    T -->|keyword| K["Literal term match"]
    T -->|auto| A["Exa picks<br/>neural or keyword"]
    N --> R["Ranked results"]
    K --> R
    A --> R
```

> The actual search type used is reported back to you in every response as `resolvedSearchType`, so you always know whether a query ran as neural or keyword.

## The five capabilities

Exa is not just search. It exposes five complementary endpoints:

| # | Capability | Endpoint | What it does |
|---|---|---|---|
| 1 | **Search** | `POST /search` | Find relevant URLs by meaning or keyword; can return contents inline. |
| 2 | **Contents** | `POST /contents` | Retrieve cleaned `text`, `highlights`, and `summary` for URLs/IDs you already have. |
| 3 | **Find similar** | `POST /findSimilar` | Given a URL, find semantically similar pages ("more like this"). |
| 4 | **Answer** | `POST /answer` | Get a synthesized LLM answer **with citations** to the sources used. |
| 5 | **Research** | `POST /research/v1` (beta, async) | Kick off a longer multi-step research task; poll for results. |

All endpoints share the same base URL `https://api.exa.ai`, the same `x-api-key` authentication, and return usage cost as `costDollars` plus a `requestId` for tracing.

## Where Exa sits in an AI app

Exa is the **retrieval layer** between your application/LLM and the live web. It gives the model fresh, grounded, citable context that the model's training data lacks.

```mermaid
flowchart TD
    User["User / Agent goal"] --> App["Your app / Orchestrator"]
    App -->|"query"| Exa["Exa API<br/>search · contents · findSimilar · answer · research"]
    Exa -->|"clean text, highlights,<br/>summaries, citations"| App
    App -->|"grounded context"| LLM["LLM (Claude, GPT, etc.)"]
    LLM -->|"grounded, cited response"| App
    App --> User
    Exa -. "reads live web" .-> Web[("The Web")]
```

## A minimal first call

```bash
curl -s https://api.exa.ai/search \
  -H "x-api-key: your_api_key_here" \
  -H "Content-Type: application/json" \
  -d '{
    "query": "startups building low-cost satellite internet",
    "type": "auto",
    "numResults": 5,
    "contents": { "text": true }
  }'
```

```python
import os
from exa_py import Exa

exa = Exa(os.environ["EXA_API_KEY"])
results = exa.search_and_contents(
    "startups building low-cost satellite internet",
    type="auto",
    num_results=5,
    text=True,
)
for r in results.results:
    print(r.title, r.url)
```

```typescript
import Exa from "exa-js";

const exa = new Exa(process.env.EXA_API_KEY);
const results = await exa.searchAndContents(
  "startups building low-cost satellite internet",
  { type: "auto", numResults: 5, text: true }
);
console.log(results.results.map(r => `${r.title} ${r.url}`));
```

## Common mistakes

- **Treating Exa like Google.** Stuffing it with literal keywords for a conceptual query underuses neural search. Describe what you *mean*; let `type: "auto"` decide.
- **Doing search, then a separate scrape.** Exa can return cleaned content in the same `/search` call via the `contents` field — no second crawl needed.
- **Ignoring `resolvedSearchType` and `costDollars`.** These tell you how the query ran and what it cost; log them.
- **Using `Bearer` and forgetting `x-api-key`.** Exa accepts `Authorization: Bearer <key>`, but the canonical header is `x-api-key`.

## Best practices

- Default to `type: "auto"` unless you have a specific reason to force neural or keyword.
- Ask for only the content fields you need (`text`, `highlights`, `summary`) to control cost and token usage.
- Use `category` (e.g. company, research paper, news, pdf, github, tweet, personal site, LinkedIn profile) to narrow the search space.
- Always store `requestId` for support and debugging.

## Production notes

- Exa is **stateless and usage-priced** — there is no session to manage; cost is returned per request in `costDollars`.
- Set timeouts and retries (especially for 429 rate limits) in your client.
- Cache results where freshness allows to reduce spend.

## AI-agent notes

For an autonomous agent, Exa is the "eyes on the live web." Prefer `/answer` when you need a direct grounded answer with citations, `/search` + `contents` when you need raw material to reason over, and `/research/v1` for deep multi-step investigations that run asynchronously.

> Verification needed: confirm endpoint behavior and field details with https://docs.exa.ai
