# When to Use Exa (Decision Guide)

Exa exposes five endpoints. Picking the right one — or deciding Exa isn't the right tool at all — is the difference between a fast, cheap, accurate feature and a slow, expensive, wrong one. This page is the decision guide.

## Quick rule of thumb

- Need **relevant URLs / source material**? → `/search` (add `contents` to get text in the same call).
- Already have **URLs/IDs** and just need their clean text? → `/contents`.
- Have **one good page** and want similar ones? → `/findSimilar`.
- Need a **direct answer with citations**? → `/answer`.
- Need a **deep, multi-step investigation**? → `/research/v1` (beta, async).

## Endpoint decision table

| Your goal | Endpoint | Returns | Notes |
|---|---|---|---|
| Find pages about a topic/concept | `POST /search` | Ranked results (optionally with text/highlights/summary) | Use `type:"auto"`; add `contents` to avoid a second call |
| Extract clean text from known URLs | `POST /contents` | `text`, `highlights`, `summary` per URL/ID | No query needed; you supply URLs/IDs |
| "More like this" from a URL | `POST /findSimilar` | Semantically similar pages | Powers competitor/related-content features |
| Answer a question, cite sources | `POST /answer` | LLM answer + citations | Exa does the synthesis for you |
| Investigate deeply over many steps | `POST /research/v1` | Async job; poll with GET | Beta; for long-running research |

## Decision flowchart

```mermaid
flowchart TD
    Start([What do you need?]) --> Q1{Do you already<br/>have the URLs?}
    Q1 -->|Yes| Q2{Just need their<br/>clean content?}
    Q2 -->|Yes| Contents["POST /contents"]
    Q2 -->|No, want similar pages| FindSimilar["POST /findSimilar"]
    Q1 -->|No| Q3{Need a written<br/>answer, not links?}
    Q3 -->|Yes| Q4{Simple question<br/>or deep multi-step?}
    Q4 -->|Simple, cited answer| Answer["POST /answer"]
    Q4 -->|Deep investigation| Research["POST /research/v1 (async)"]
    Q3 -->|No, I want sources| Search["POST /search (+ contents)"]
```

## When to choose each — in detail

### `/search`
Use when your app or model needs **raw material** to reason over: RAG context, a list of candidate sources, a monitoring feed. Add the `contents` field so cleaned text comes back in the same response. Default `type:"auto"`; use `category` and date filters to sharpen.

### `/contents`
Use when you **already have URLs or result IDs** (from a prior search, a sitemap, user input, a database) and only need Exa's clean-text extraction. Great for re-fetching, bulk dataset building, or refreshing cached content.

### `/findSimilar`
Use when the input is **a page, not a query**. "Find competitors of this company site," "related papers to this arXiv link," "articles like this one." It searches the embedding neighborhood of the given URL.

### `/answer`
Use when the consumer wants a **conclusion with attribution** rather than a reading list: chat assistants, "ask the web" boxes, support bots. Exa retrieves, reads, synthesizes, and returns citations — you don't run your own RAG loop.

### `/research/v1`
Use for **deep, multi-step research** that takes longer than a single request. It's asynchronous: POST to create the job, GET to poll for completion. Reserve it for genuinely involved investigations — it's beta.

## When NOT to use Exa

| Situation | Better fit |
|---|---|
| You need to crawl/scrape a **specific known site exhaustively** (every page, structured fields) | A dedicated crawler/scraper (e.g. Firecrawl, custom crawler) |
| You need **internal/private data** (your own DB, docs, intranet) | Your own vector store / RAG over private data |
| You need **transactional results** (live stock quotes, flight prices, real-time APIs) | The source's own API |
| You want **traditional SERP features** (ads, shopping carousels, rich SERP scraping) | A SERP API (e.g. SerpAPI) |
| The answer is **static and in the model's training data** with no freshness need | The LLM alone, no retrieval |
| You need **guaranteed exact-string** matching at massive scale only | Could fit `type:"keyword"`, but evaluate a dedicated keyword index |

## Combining endpoints

Real applications chain them:

```mermaid
flowchart LR
    S["/search<br/>(discover)"] --> C["/contents<br/>(read more)"]
    S --> F["/findSimilar<br/>(expand)"]
    C --> Ans["/answer or your LLM<br/>(synthesize)"]
    F --> Ans
```

Example agentic flow:
1. `/search` to find seed sources.
2. `/findSimilar` on the strongest source to broaden coverage.
3. `/contents` to pull full text on the final shortlist.
4. `/answer` (or your own LLM) to synthesize a cited result.

## Common mistakes

- **Using `/answer` for RAG.** If your own model should reason over sources, use `/search` + `contents`, not `/answer`.
- **Looping `/search` + manual scrape** instead of `/contents`.
- **Reaching for `/research/v1` for one-shot lookups** — it's heavier and async.
- **Using Exa to scrape one known site fully** — that's a crawler's job.

## Best practices

- Start with the narrowest endpoint that fits; escalate to chains/research only when needed.
- Default `type:"auto"`; add `category` and date filters before adding more results.
- Request only the content fields you'll use.
- Log `requestId` and `costDollars` for every call.

## AI-agent notes

Give the agent a tool per endpoint and a short selection policy mirroring the flowchart above. Bias toward `/search` + `/contents` for grounding the agent's own reasoning, and reserve `/answer` for when a fully synthesized, cited sub-answer is the goal.

> Verification needed: confirm endpoint semantics and `/research/v1` lifecycle with https://docs.exa.ai
