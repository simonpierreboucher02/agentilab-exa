<div align="center">

# Exa

### Neural (embeddings-based) web search, content retrieval, find-similar, and answer API built for AI applications. Search by meaning, not just keywords.

![Provider](https://img.shields.io/badge/provider-Exa-6E56CF)
![Docs](https://img.shields.io/badge/docs-60_pages-blue)
![MCP tools](https://img.shields.io/badge/MCP_tools-4-22C55E)
![Skill](https://img.shields.io/badge/skill-7_recipes-F97316)
![API docs](https://img.shields.io/badge/API-✓-success)
![MCP server](https://img.shields.io/badge/MCP-✓-success)
![Agent skill](https://img.shields.io/badge/Skill-✓-success)

</div>

---

> **Author:** [Simon-Pierre Boucher](https://github.com/simonpierreboucher02) · spbou4@icloud.com
> Part of the **[AgentiLab](https://www.agentilab.ai)** provider knowledge base.

**Categories:** Web Search · Embeddings · Data Extraction

**Tags:** `search` `neural-search` `embeddings` `rag` `citations` `agents` `find-similar`

This repository bundles everything an AI agent (or a developer) needs to use the
**Exa** API: human-readable **documentation**, a ready-to-run **MCP server**, and a
packaged **agent skill**.

## 📊 At a glance

| Asset | Contents |
|-------|----------|
| 📚 **API docs** | 60 markdown pages |
| 🔌 **MCP server** | 4 tools · 23 TypeScript files |
| 🧠 **Agent skill** | 7 recipes · 5 prompts · 8 examples |
| 🗂️ **Total files** | 131 |
| 🔑 **Env vars** | `EXA_API_KEY` |
| 🛡️ **Auth** | x-api-key header (Bearer also accepted) |
| 💳 **Pricing** | Usage-based (costDollars reported per request) |

## 📦 What's inside

### 📚 `api-docs/` — Documentation
Structured, example-rich docs covering overview, getting started, the full API
reference, code examples, agent integrations, production patterns and recipes.
Start at [`api-docs/README.md`](api-docs/README.md).

### 🔌 `mcp/` — Model Context Protocol server
A typed MCP server exposing Exa as agent tools:

`exa_search` · `exa_get_contents` · `exa_find_similar` · `exa_answer`

Install, configuration and a tools reference live in
[`mcp/README.md`](mcp/README.md) and [`mcp/docs/`](mcp/docs).
Drop-in client config: [`mcp/examples/claude-desktop-config.json`](mcp/examples/claude-desktop-config.json).

### 🧠 `skill/` — Agent skill
A portable skill (recipes, prompts, reference and evaluation tests) that teaches
an agent how to use Exa effectively. See [`skill/SKILL.md`](skill/SKILL.md).

## 🚀 Quick start (MCP server)

```bash
cd mcp/server
npm install
cp .env.example .env        # set EXA_API_KEY
npm run build && npm start
```

Then point any MCP client (e.g. Claude Desktop) at the server using the example config.

## 🔗 Links

- 🌐 Website: https://exa.ai
- 📖 Official docs: https://docs.exa.ai
- 🧪 AgentiLab: https://www.agentilab.ai

## 👤 Author

**Simon-Pierre Boucher**
GitHub: [@simonpierreboucher02](https://github.com/simonpierreboucher02) · Email: spbou4@icloud.com
