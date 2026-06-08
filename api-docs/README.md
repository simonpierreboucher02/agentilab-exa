# Exa API Documentation

> A complete, implementation-oriented documentation system for the **Exa API** — the neural (embeddings-based) web search, content-retrieval, find-similar, and answer API built for LLMs, RAG systems, and AI agents.

This folder is a **multi-file documentation system** designed for humans *and* AI coding agents (Claude, Cursor, Copilot, MCP tool builders). Every file is focused, detailed, and production-oriented.

---

## 1. What this documentation folder contains

- **Concepts** — what Exa is, neural vs keyword vs auto search, what it solves, when to use it.
- **Getting started** — accounts, API keys, authentication (`x-api-key`), first request, local + production setup.
- **API reference** — `/search`, `/contents`, `/findSimilar`, `/answer`, `/research/v1`, common params, response fields, error codes, costs.
- **Code examples** — curl, JavaScript, TypeScript, Python, Node/Express, React, serverless.
- **Agent integrations** — LLM tool calling (OpenAI + Anthropic), MCP server design, RAG pipelines, research agents.
- **Production patterns** — caching, retries, cost control, observability, security, key management, scaling.
- **Recipes** — copy-paste-grade end-to-end builds (research agent, chatbot with sources, news monitor, find-similar discovery, etc.).
- **Testing** — strategy, mocking, unit/integration tests, search-quality evaluation.
- **Reference** — glossary, FAQ, troubleshooting, changelog template, links.

---

## 2. Who it is for

| Audience | Start here |
|---|---|
| Backend developers | `02-api-reference/`, `03-code-examples/05-node-express-backend.md` |
| Frontend developers | `03-code-examples/06-react-frontend-example.md`, `05-production-patterns/05-security-best-practices.md` |
| AI / LLM agent builders | `04-agent-integrations/` |
| MCP / server-tool developers | `04-agent-integrations/04-mcp-server-integration.md` |
| RAG engineers | `04-agent-integrations/06-rag-pipeline.md` |
| Automation builders | `06-recipes/` |
| AI coding agents (Claude, etc.) | `CLAUDE.md` (read this first) |

---

## 3. Quickstart

Exa is a JSON API authenticated with the `x-api-key` header (it also accepts `Authorization: Bearer`).

```bash
export EXA_API_KEY="your_api_key_here"

curl -s -X POST https://api.exa.ai/search \
  -H "x-api-key: $EXA_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "query": "latest research on large language models",
    "type": "auto",
    "numResults": 3,
    "contents": { "text": true }
  }'
```

Python SDK:

```python
# pip install exa-py
import os
from exa_py import Exa

exa = Exa(os.environ["EXA_API_KEY"])
res = exa.search_and_contents("latest research on large language models", type="auto", num_results=3, text=True)
for r in res.results:
    print(r.title, r.url)
```

JavaScript/TypeScript SDK:

```ts
// npm i exa-js
import Exa from "exa-js";

const exa = new Exa(process.env.EXA_API_KEY);
const res = await exa.searchAndContents("latest research on large language models", { type: "auto", numResults: 3, text: true });
console.log(res.results.map((r) => r.url));
```

---

## 4. Folder map

```
exa-api-docs/
├── README.md                     ← you are here
├── CLAUDE.md                     ← instructions for AI coding agents
├── 00-overview/                  ← concepts & positioning
├── 01-getting-started/           ← keys, auth, setup
├── 02-api-reference/             ← endpoints, params, errors, costs
├── 03-code-examples/             ← curl / JS / TS / Python / backend / frontend
├── 04-agent-integrations/        ← LLM tools, MCP, RAG, research agents
├── 05-production-patterns/       ← caching, retries, cost, security, scaling
├── 06-recipes/                   ← end-to-end builds
├── 07-testing/                   ← test strategy, mocks, evaluation
└── 08-reference/                 ← glossary, FAQ, troubleshooting, changelog, links
```

---

## 5. Recommended reading path

1. `00-overview/01-what-is-exa.md`
2. `01-getting-started/02-authentication.md` → `03-first-request.md`
3. `02-api-reference/01-search-endpoint.md` → `02-contents-endpoint.md` → `04-answer-endpoint.md`
4. `02-api-reference/06-common-request-parameters.md` → `07-common-response-fields.md`
5. `03-code-examples/` (your language)
6. `04-agent-integrations/` (if building agents/RAG/MCP)
7. `05-production-patterns/` (before shipping)
8. `06-recipes/` (to build something concrete)

---

## 6. How to use this documentation with AI coding agents

- Point your agent at this folder and tell it to **read `CLAUDE.md` first**.
- Ground answers in `02-api-reference/` — these files reflect tested API behavior.
- Remember the two Exa specifics that trip up agents: auth is **`x-api-key`** (not Bearer-only), and **every response includes `costDollars`** (usage-based pricing).
- Treat anything marked `> Verification needed:` as **unconfirmed** until checked against the official docs.

---

## 7. How to keep the documentation updated

- The Exa API evolves. Use `08-reference/04-changelog-template.md` as the running log of changes you observe.
- When a new parameter or endpoint appears, update the relevant `02-api-reference/` file **and** the affected examples.
- Re-run the smoke tests in `07-testing/` against the live API periodically (note: live calls cost real money via `costDollars`).
- Official source of truth: <https://docs.exa.ai>.

---

## 8. Notes about API keys and security

- **Never** commit API keys. Use environment variables (`EXA_API_KEY`) and secret managers.
- **Never** call Exa directly from browser/frontend code — proxy through a backend (see `05-production-patterns/05-security-best-practices.md`).
- Keys in this documentation are always placeholders: `your_api_key_here`.
- Rotate keys regularly; scope keys per environment (dev/staging/prod).

---

## 9. Next steps

- [ ] Create an account and grab an API key → `01-getting-started/01-create-account-and-api-key.md`
- [ ] Make your first request → `01-getting-started/03-first-request.md`
- [ ] Read the search reference → `02-api-reference/01-search-endpoint.md`
- [ ] Build something → `06-recipes/`
- [ ] Harden it for production → `05-production-patterns/`

> **Disclaimer:** This documentation is a community-style integration guide based on tested API behavior as of 2026. Always confirm specifics (pricing, quotas, new parameters) against the official Exa documentation at <https://docs.exa.ai> and pricing at <https://exa.ai/pricing>.
