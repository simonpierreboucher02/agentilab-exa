# Glossary

Definitions of terms used throughout the Exa API and this documentation. Alphabetical.

> Verification needed: confirm precise behavior of any term against the official docs at https://docs.exa.ai.

| Term | Definition |
|------|------------|
| **answer** | The `/answer` endpoint and its result: a natural-language answer to a query, generated from live search results, returned as `{requestId, answer, citations[], costDollars}`. Combines retrieval + generation in one call. |
| **auto** | A `type` value for `/search` where Exa automatically chooses between neural and keyword search per query. The chosen type is reported back in `resolvedSearchType`. Good default when you don't know which suits the query. |
| **category** | An optional filter that restricts results to a content type (e.g. company, research paper, news, GitHub, PDF, tweet). Narrows the index to a domain of documents. Verification needed: the exact set of supported categories — see https://docs.exa.ai. |
| **citation** | An item in an `/answer` response's `citations[]` array: a source that supports the answer, shaped `{id, title, url, text?}`. Used to attribute and verify the generated answer. |
| **contents** | The `/contents` endpoint, and the `contents` request option on `/search`, that returns page content for result URLs — `text`, `highlights`, and/or `summary`. Requesting contents adds to `costDollars`. |
| **costDollars** | The billed cost of a request, returned on every response. Typically `{total, ...breakdown}` covering search and contents components. Sum it to track spend; usage-based pricing means each call costs real money. |
| **embeddings** | Dense vector representations of text/meaning that power neural search. Exa indexes web content as embeddings so queries can be matched by semantic similarity rather than literal keywords. |
| **findSimilar** | The `/findSimilar` endpoint: given a `url`, returns pages semantically similar to it, shaped `{requestId, results:[{id,title,url,score}], searchTime, costDollars}`. Useful for "more like this" discovery. |
| **highlights** | Short, query-relevant excerpts extracted from a result's page content, returned when requested via `contents`. Useful for showing snippets or feeding focused context to an LLM. |
| **id** | The unique identifier of a result. For Exa, the `id` is the page's **URL** (`id == url`), so the URL doubles as the document key used by `/contents` and `/findSimilar`. |
| **keyword search** | A `type` value for `/search` that matches literal terms (traditional lexical search). Best for exact names, entities, and precise phrasing; more deterministic than neural. |
| **livecrawl** | An option to fetch a page's content live at request time (crawling the URL now) rather than serving cached/indexed content. Improves freshness at the cost of latency. Verification needed: exact parameter name and modes — see https://docs.exa.ai. |
| **neural search** | A `type` value for `/search` that uses embeddings to match meaning/intent rather than literal keywords. Best for conceptual queries and "find content like this." |
| **numResults** | Request parameter controlling how many results to return. More results can increase `costDollars` and latency; small values keep calls cheap. Verification needed: maximum allowed value — see https://docs.exa.ai. |
| **RAG** | Retrieval-Augmented Generation: a pattern where an LLM's prompt is augmented with retrieved documents. Exa supplies the retrieval half via `/search` + `/contents` (or end-to-end via `/answer`). |
| **reranking** | Reordering an initial candidate set by a more precise relevance model so the best results rise to the top. The returned `score` reflects this relevance ordering. |
| **requestId** | A unique identifier returned on every response. Log it for debugging, support requests, and correlating cost/latency. |
| **rerank** | See **reranking**. |
| **research endpoint** | The `/research/v1` endpoint: a higher-level, agentic capability that performs multi-step research over the web to produce structured output, beyond a single search/answer call. Verification needed: exact request/response schema and availability — see https://docs.exa.ai. |
| **resolvedSearchType** | Field on a `/search` response indicating which search type was actually used (`neural` or `keyword`), especially relevant when the request used `type: "auto"`. |
| **score** | A numeric relevance signal on a result (higher = more relevant). Most meaningful for ranking *within* a single response; comparing raw scores across different search types is unreliable. |
| **search** | The `/search` endpoint: the core query-to-results call returning `{requestId, resolvedSearchType, results[], searchTime, costDollars}`. |
| **searchTime** | Server-reported time (typically milliseconds) spent producing the search results, returned on `/search` and `/findSimilar`. |
| **summary** | A generated condensed description of a result's page content, returned when requested via `contents`. Useful for previews and compact LLM context. |
| **type** | The `/search` parameter selecting the search strategy: `neural`, `keyword`, or `auto`. |
| **websets** | An Exa product/feature for building and maintaining curated, continuously-updated sets of web entities. Distinct from the core search endpoints. Verification needed: scope and API surface — see https://docs.exa.ai. |
