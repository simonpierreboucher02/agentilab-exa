# Core Use Cases

Exa is a retrieval layer for AI applications. Below are the most common patterns, each with the problem it addresses, how Exa helps, and which endpoint(s) to reach for.

## At a glance

| Use case | Primary endpoint(s) | Why Exa |
|---|---|---|
| RAG (retrieval-augmented generation) | `/search` (+ contents), `/contents` | Fresh, clean, relevant text for grounding |
| Research agents | `/search`, `/answer`, `/research/v1` | Multi-step web research with citations |
| Semantic discovery | `/findSimilar` | "More like this" by meaning |
| Answer with citations | `/answer` | LLM answer + source list in one call |
| News / competitive monitoring | `/search` (category=news, date filters) | Targeted, recent, by-meaning results |
| Dataset building | `/search` + `/contents` | Bulk relevant URLs and cleaned content |

---

## 1. RAG (Retrieval-Augmented Generation)

**Problem.** LLMs hallucinate and have a training cutoff. To answer reliably about current or niche topics, the model needs relevant external context injected at inference time. The hard part is *finding the right passages* and getting them in clean form.

**How Exa helps.** A single `/search` call with `contents` returns ranked, semantically relevant pages plus cleaned `text` and `highlights` — ready to chunk and place into a prompt. Neural search surfaces conceptually relevant pages that keyword search would miss. If you already have URLs, `/contents` fetches the cleaned text for them.

**Endpoints.** `POST /search` (with `contents`), `POST /contents`.

```python
import os
from exa_py import Exa

exa = Exa(os.environ["EXA_API_KEY"])
res = exa.search_and_contents(
    "latest guidance on GLP-1 drugs for weight management",
    type="auto",
    num_results=8,
    highlights=True,
    text=True,
)
context = "\n\n".join(
    f"[{r.title}]({r.url})\n{r.text[:2000]}" for r in res.results
)
# feed `context` into your LLM prompt
```

---

## 2. Research agents

**Problem.** An autonomous agent must investigate a topic across many sources, follow leads, and produce a grounded, cited conclusion — not a single lookup.

**How Exa helps.** Agents chain Exa calls: `/search` to gather sources, `/contents` to read them, `/findSimilar` to expand from a strong source, and `/answer` for grounded sub-answers with citations. For long-running investigations, `/research/v1` (beta, async) runs a multi-step research job you create with POST and poll with GET.

**Endpoints.** `POST /search`, `POST /contents`, `POST /findSimilar`, `POST /answer`, `POST /research/v1`.

```typescript
import Exa from "exa-js";
const exa = new Exa(process.env.EXA_API_KEY);

// 1. discover
const found = await exa.searchAndContents("efficacy of heat pumps in cold climates", {
  type: "auto", numResults: 6, text: true,
});
// 2. expand from the best source
const more = await exa.findSimilarAndContents(found.results[0].url, {
  numResults: 5, text: true,
});
```

---

## 3. Semantic discovery (find similar)

**Problem.** You have one good page (a competitor, a paper, an article) and want others *like it* — but you can't express "like it" as keywords.

**How Exa helps.** `/findSimilar` takes a URL and returns pages that are semantically close in the embedding space. This is the engine behind "find competitors," "related papers," and "similar articles" features.

**Endpoint.** `POST /findSimilar`.

```bash
curl -s https://api.exa.ai/findSimilar \
  -H "x-api-key: your_api_key_here" \
  -H "Content-Type: application/json" \
  -d '{ "url": "https://www.example-startup.com", "numResults": 10 }'
```

---

## 4. Answer with citations

**Problem.** You want a direct, trustworthy answer to a question — not a list of links the user must read — and you must be able to show *where the answer came from*.

**How Exa helps.** `/answer` searches the web, reads the relevant sources, and returns a synthesized LLM answer **with citations** to the URLs it used. This is ideal for chat assistants, support bots, and "ask the web" features where attribution matters.

**Endpoint.** `POST /answer`.

```python
resp = exa.answer("What are the side effects of semaglutide?", text=True)
print(resp.answer)
for c in resp.citations:
    print("-", c.url)
```

---

## 5. News / competitive monitoring

**Problem.** You need to track what's being said about a company, product, technology, or market — recent, on-topic, and not buried under SEO noise.

**How Exa helps.** Combine `/search` with the `news` category and date filters (e.g. `startPublishedDate`) to retrieve recent, relevant coverage by meaning. Run it on a schedule to build a monitoring feed; pair with `/findSimilar` to expand from a key article.

**Endpoints.** `POST /search` (with `category: "news"` and date filters), `POST /findSimilar`.

```bash
curl -s https://api.exa.ai/search \
  -H "x-api-key: your_api_key_here" \
  -H "Content-Type: application/json" \
  -d '{
    "query": "regulatory action against AI chip exports",
    "type": "auto",
    "category": "news",
    "startPublishedDate": "2026-05-01",
    "numResults": 20,
    "contents": { "summary": true }
  }'
```

> Verification needed: exact date-filter field names and accepted categories — confirm with https://docs.exa.ai

---

## 6. Dataset building

**Problem.** You need a corpus — hundreds or thousands of relevant pages on a theme — to fine-tune a model, build an index, or do analysis.

**How Exa helps.** Iterate `/search` (paging via `numResults` and refined queries / categories) to collect URLs, then bulk-fetch cleaned `text` with `/contents`. Because Exa returns boilerplate-free text, your dataset is cleaner out of the box. Use `/findSimilar` to grow the set from seed URLs.

**Endpoints.** `POST /search`, `POST /contents`, `POST /findSimilar`.

```python
seeds = exa.search("open-source vector database benchmarks", type="auto", num_results=25)
ids = [r.id for r in seeds.results]
contents = exa.get_contents(ids, text=True)  # bulk cleaned text
```

---

## Common mistakes

- **Using `/answer` when you need raw material.** `/answer` returns a synthesized answer; for RAG you usually want `/search` + contents so *your* model does the reasoning.
- **Skipping categories.** Targeting `category` (company, research paper, news, pdf, github, tweet, personal site, LinkedIn profile) dramatically improves precision.
- **Re-scraping after search.** Use the `contents` field on `/search` instead of a separate fetch.
- **Ignoring cost on bulk jobs.** Dataset building and monitoring can scale spend fast — track `costDollars` per call.

## Best practices

- Pick the *narrowest* endpoint that solves the task (don't run a research job for a one-shot lookup).
- Request only the content fields you'll actually use.
- For monitoring and datasets, persist `requestId` and `costDollars` for auditing.
- Deduplicate by `url`/`id` across paged or chained calls.

## Production notes

- Exa is stateless; orchestrate multi-step flows in your own code or via `/research/v1`.
- Build in retry/backoff for 429s on bulk workloads.
- Cache contents you'll reuse to avoid paying for repeat fetches.

> Verification needed: confirm field names, pagination, and category list with https://docs.exa.ai
