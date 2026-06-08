# API Design Philosophy

Exa's API reflects a clear set of design choices: it is built for AI consumers, optimizes for *meaning* over keywords, and minimizes round trips. Understanding these principles makes the rest of the API predictable.

## 1. Neural-first search

Most search APIs are keyword engines with optional ranking tweaks. Exa is the inverse: its core is **neural (embeddings-based) search** that matches by meaning, with keyword matching available when literal terms matter.

- `type: "neural"` — semantic match via embeddings.
- `type: "keyword"` — literal term match.
- `type: "auto"` — Exa chooses per query (the recommended default).

Every response echoes back `resolvedSearchType`, so the chosen mode is never a mystery.

```mermaid
flowchart LR
    Q[Query] --> Auto{type: auto}
    Auto -->|conceptual| Neural[Neural / embeddings]
    Auto -->|literal terms| Keyword[Keyword]
    Neural --> Out[results + resolvedSearchType]
    Keyword --> Out
```

**Why it matters.** You can describe *what you mean* ("affordable EVs with long range") instead of guessing the exact words a page uses. This is the single biggest behavioral difference from Google/Bing-style APIs.

## 2. Single-call search + contents

A naive pipeline is: search → get URLs → crawl each URL → strip boilerplate → extract text. Exa collapses this into one request. The `/search` endpoint accepts a `contents` object and can return cleaned `text`, `highlights`, and `summary` **inline with the results**.

```json
{
  "query": "transformer architecture explained",
  "type": "auto",
  "numResults": 5,
  "contents": { "text": true, "highlights": true, "summary": true }
}
```

**Why it matters.** Fewer round trips, less latency, less code, and content that's already clean for an LLM. If you only have URLs (no search), `/contents` does the same extraction standalone.

## 3. Usage-based pricing via `costDollars`

Exa is **usage-priced**, and every response includes a `costDollars` field reporting what that specific request cost. There are no opaque per-seat tiers hiding the unit economics — the price is in the payload.

```json
{
  "requestId": "…",
  "resolvedSearchType": "neural",
  "results": [ /* … */ ],
  "searchTime": 412.3,
  "costDollars": { /* per-request cost breakdown */ }
}
```

**Why it matters.** You can attribute cost per query, per feature, or per user in real time. Log `costDollars` to monitor and budget spend.

> Verification needed: exact structure of the `costDollars` object — confirm with https://docs.exa.ai

## 4. `type: "auto"` removes the routing burden

Choosing neural vs keyword correctly takes experience. `type: "auto"` offloads that decision to Exa, which routes each query to whichever mode it expects to perform better. This is why `auto` is the recommended default — your app gets good results without per-query tuning.

## 5. Categories narrow the search space

Exa lets you target a content type with `category`, e.g.:

`company` · `research paper` · `news` · `pdf` · `github` · `tweet` · `personal site` · `LinkedIn profile`

**Why it matters.** Narrowing to a category boosts precision (and often reduces cost) — you find papers among papers and companies among companies instead of filtering noise afterward.

> Verification needed: exact, current list of accepted `category` values — confirm with https://docs.exa.ai

## 6. Statelessness

Exa keeps no server-side session. Each request is self-contained; you pass everything it needs (query, type, filters, content options) every time. Multi-step flows are orchestrated by *your* code (or by the async `/research/v1` job), not by hidden server state.

```mermaid
sequenceDiagram
    participant App
    participant Exa
    App->>Exa: POST /search {full request}
    Exa-->>App: {results, requestId, costDollars}
    App->>Exa: POST /contents {ids, options}  (independent)
    Exa-->>App: {contents, requestId, costDollars}
```

**Why it matters.** Statelessness makes Exa trivially scalable and horizontally cacheable, and makes your integration simpler to reason about and retry.

## 7. `x-api-key` authentication

Authentication is a single header: `x-api-key: <EXA_API_KEY>`. Exa also accepts `Authorization: Bearer <key>`, but `x-api-key` is the canonical form. `Content-Type: application/json` is required, and all endpoints are POST (with `/research/v1` adding a GET to poll async jobs).

```bash
curl -s https://api.exa.ai/search \
  -H "x-api-key: your_api_key_here" \
  -H "Content-Type: application/json" \
  -d '{ "query": "exa api design", "type": "auto", "numResults": 3 }'
```

**Why it matters.** A flat header-based key keeps integration friction near zero and works the same across every endpoint and SDK.

---

## Design principles summarized

| Principle | Mechanism | Benefit |
|---|---|---|
| Neural-first | `type: neural/keyword/auto`, `resolvedSearchType` | Match meaning, not strings |
| Single-call retrieval | `contents` on `/search` | Fewer round trips, clean text |
| Transparent pricing | `costDollars` per response | Real-time cost attribution |
| Smart routing | `type: "auto"` | No per-query tuning |
| Targeted search | `category` | Higher precision |
| Stateless | Self-contained requests | Scalable, cacheable, simple |
| Simple auth | `x-api-key` header | Low integration friction |

## Common mistakes

- Forcing `neural` or `keyword` when `auto` would route better.
- Re-crawling after search instead of using `contents`.
- Not logging `costDollars` / `requestId`.
- Assuming server-side session state — there is none.

## Best practices

- Default to `auto`; only override `type` with evidence.
- Request the minimum content fields needed.
- Use `category` to sharpen results and cut cost.
- Persist `requestId` and `costDollars` for every call.

## AI-agent notes

Because Exa is stateless, an agent must carry its own working memory (visited URLs, gathered facts). Treat each Exa call as a pure function of its inputs — this makes agent steps replayable and cacheable.

> Verification needed: confirm parameter names, defaults, and response shapes with https://docs.exa.ai
