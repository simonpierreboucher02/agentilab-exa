# Frequently Asked Questions

Common questions about using the Exa API. Answers marked **Verification needed** should be confirmed against the official docs at https://docs.exa.ai before relying on them.

---

### 1. How does pricing work?

Exa uses **usage-based pricing** — you pay per request, and the cost varies by what you do (search type, number of results, whether you request contents, etc.). Every response includes a `costDollars` field reporting what that specific call cost. See https://exa.ai/pricing for current rates and monitor spend at https://dashboard.exa.ai.

### 2. What is `costDollars` in the response?

It's the billed cost of that call, returned on every response (typically `{total, ...breakdown}`). Sum it across calls to track spend programmatically. Use it as a budget guard in tests and to attribute cost per feature/request via `requestId`.

### 3. How do I keep my API key safe?

- Store it in an environment variable (`EXA_API_KEY`) or a secrets manager — never hardcode it.
- Never commit it to git; add `.env` to `.gitignore`.
- Never ship it to a browser/mobile client (see frontend question below).
- Rotate it from the dashboard if it leaks.

### 4. Can I call the Exa API directly from frontend/browser code?

No — not safely. Putting your key in client-side JavaScript exposes it to anyone who opens dev tools, and browser calls also hit CORS. Instead, route requests through your own backend (or a serverless function) that holds the key server-side and forwards sanitized requests to Exa. Verification needed: confirm any official CORS/browser guidance at https://docs.exa.ai.

### 5. Neural vs keyword vs auto — which should I use?

| Type | Best for |
|------|----------|
| `neural` | Conceptual/semantic queries, "find content like this", exploratory research. |
| `keyword` | Exact names, entities, precise phrasing; most deterministic. |
| `auto` | Let Exa pick per query; check `resolvedSearchType` to see what it chose. |

Default to `auto` if unsure; use `keyword` when you need determinism (e.g. tests).

### 6. Is there a maximum for `numResults`?

There is an upper limit, and larger values increase cost and latency. Verification needed: the exact maximum — see https://docs.exa.ai. Keep it small unless you genuinely need many results.

### 7. How do I get news or filter by date?

Use date filters on `/search` (e.g. start/end published-date parameters) and optionally the news `category`. Results carry `publishedDate` you can also filter client-side. Verification needed: exact parameter names for date filtering and the news category value — see https://docs.exa.ai.

### 8. Why is an expected result missing from my search?

Common reasons:
- The query type doesn't suit the query (try switching `neural` ↔ `keyword`, or `auto`).
- The page isn't in Exa's index, or your filters (category/date/domain) excluded it.
- `numResults` is too small — it may rank lower than your cutoff.
- The content is too new and not yet indexed (consider livecrawl for freshness).

### 9. How should I handle 429 (rate limit) errors?

Retry with exponential backoff and a bounded number of attempts, then surface the error. Reduce request volume/concurrency. See `08-reference/03-troubleshooting.md` and the retry logic in `07-testing/03-unit-tests.md`. Verification needed: published rate limits — see https://docs.exa.ai.

### 10. Can I stream the answer from `/answer`?

Streaming is commonly supported for answer-style endpoints (token-by-token). Verification needed: whether `/answer` supports a `stream` option and its exact format — confirm at https://docs.exa.ai. If unsupported, you'll receive the full `{answer, citations}` once generation completes.

### 11. Should I use the SDK or raw HTTP?

Both are fine. The SDKs (`exa-py`, `exa-js`) handle auth, serialization, and types for you and are the quickest path. Raw HTTP (the `POST` endpoints with an `x-api-key` header) gives you full control and zero dependencies — useful in constrained environments or other languages.

### 12. What's the difference between `/search` with contents and `/contents`?

- `/search` with a `contents` option: search and fetch page content in one call.
- `/contents`: fetch content for URLs you already have (e.g. from a prior search or `findSimilar`). Both add to `costDollars`.

### 13. Why is `text` missing from my search results?

By default `/search` returns metadata (title, url, score, etc.) but **not** page text. Request it explicitly via `contents: {text: true}` (or `highlights`/`summary`). See troubleshooting for the exact shape.

### 14. Can I crawl/fetch content from any website?

Exa can return content for many public web pages, but coverage isn't guaranteed for every URL (paywalls, robots restrictions, non-indexed or non-crawlable pages may fail or return empty). Use livecrawl for fresher fetches. Verification needed: exact crawling limitations and livecrawl modes — see https://docs.exa.ai.

### 15. What is `findSimilar` for?

Given a `url`, it returns semantically similar pages (`{id, title, url, score}`). Use it for "more like this", competitor/source discovery, building reading lists, or expanding a seed set of documents.

### 16. What is the research endpoint (`/research/v1`)?

A higher-level, agentic capability that performs multi-step web research to produce structured output, going beyond a single search/answer call. Verification needed: request/response schema, pricing, and availability — see https://docs.exa.ai.

### 17. How long does Exa retain my data/queries?

Verification needed: data retention and privacy policy are not specified here — consult Exa's official documentation and terms at https://docs.exa.ai and exa.ai.

### 18. What's the `id` field, and why does it equal the URL?

For Exa results, the `id` *is* the page URL (`id == url`). That URL is the document key you pass to `/contents` and `/findSimilar`. There's no separate opaque ID to track.

### 19. What does `resolvedSearchType` tell me?

Which search strategy was actually used (`neural` or `keyword`). It's most useful when you sent `type: "auto"` and want to know what Exa chose.

### 20. How do I make my test/CI calls cheap?

Use `type: "keyword"`, `numResults: 1`, and avoid requesting `contents` unless the test needs it. Gate live tests behind `EXA_API_KEY` (skip without it), run them on a schedule rather than every PR, and sum `costDollars` as a budget guard. See `07-testing/04-integration-tests.md`.

### 21. What happens if I send an invalid request body?

You get HTTP `400` with `{requestId, error: "...Validation error: ... at \"query\"", tag: "INVALID_REQUEST_BODY"}`. Check that required fields (like `query`) are present and correctly typed.

### 22. What happens with a bad/expired API key?

HTTP `401` with `{requestId, error: "Invalid API key", tag: "INVALID_API_KEY"}`. Confirm `EXA_API_KEY` is loaded into the environment and that the key is active in the dashboard.

### 23. Which languages/SDKs are officially supported?

Python via `pip install exa-py` and JavaScript/TypeScript via `npm i exa-js`. Any language can use the raw HTTP API. There's also an official MCP server (`exa-mcp-server`) for agent/tool integrations. See `08-reference/05-links-and-resources.md`.

### 24. How do I debug a failing request with support?

Capture and include the `requestId` from the response, the endpoint, your (redacted) request body, the HTTP status, and the `tag`. That's enough for Exa support to trace the call.
