# Exa MCP Server

A [Model Context Protocol](https://modelcontextprotocol.io) (MCP) server that exposes the [Exa](https://exa.ai) search and content APIs as executable tools for AI agents. It is written in TypeScript (ESM / `NodeNext`), built with the official `@modelcontextprotocol/sdk`, validated with `zod`, and communicates with the host over **stdio**.

## What this server does

The server turns Exa's HTTP API into a set of well-typed, schema-validated MCP tools that a host (Claude Desktop, an IDE plugin, or a custom MCP client) can call on behalf of a model. When the host spawns the server, it advertises four tools and forwards each tool invocation to the corresponding Exa endpoint at `https://api.exa.ai`.

Two Exa specifics shape almost everything in this project:

- **Authentication uses the `x-api-key` header** — not `Authorization: Bearer`. Every request carries `x-api-key: <EXA_API_KEY>`.
- **Every Exa response includes a `costDollars` field.** Exa is usage-priced, so each search, content fetch, find-similar, and answer call reports what it cost. The server preserves this field in tool output so agents and operators can track spend.

### MCP server vs. the Exa skill

This repository is the **MCP server**: a runnable process that provides *executable tools*. The model calls `exa_search`, the server performs the HTTP request, and structured data comes back.

That is different from an **Exa skill** (a separate artifact), which is *guidance* — instructions, heuristics, and prompts that teach a model *how* and *when* to use search effectively. A skill contains no executable code and makes no network calls. Think of it this way:

| Artifact | Nature | Contains | Runs code? |
|----------|--------|----------|-----------|
| MCP server (this repo) | Executable | Tools, API client, schemas | Yes |
| Exa skill (separate) | Guidance | Prompts, heuristics, best practices | No |

Use the MCP server to *do* searches; use a skill to make the model *better at deciding* what to search.

## Supported tools

| Tool | Exa endpoint | Purpose |
|------|--------------|---------|
| `exa_search` | `POST /search` | Find web pages by query (neural, keyword, or auto), with optional inline contents. |
| `exa_get_contents` | `POST /contents` | Retrieve full text, highlights, or summaries for known URLs. |
| `exa_find_similar` | `POST /findSimilar` | Find pages semantically similar to a given URL. |
| `exa_answer` | `POST /answer` | Get a direct, citation-backed answer to a question. |

## Installation

```bash
curl -fsSL https://www.agentilab.ai/fetch/exa/mcp/README.md   # fetch from AgentiLab (no git clone)
cd exa-mcp
npm install
npm run build
```

Requires **Node.js >= 18** (for the global `fetch` and `AbortController` used by the client).

## Environment variables

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `EXA_API_KEY` | Yes | — | Your Exa API key. Sent as `x-api-key`. Never logged or returned to the model. |
| `EXA_API_BASE_URL` | No | `https://api.exa.ai` | Base URL for the Exa API. Override for proxies or mocks. |
| `EXA_TIMEOUT_MS` | No | `30000` | Per-request timeout in milliseconds (enforced via `AbortController`). |
| `EXA_MAX_RETRIES` | No | `3` | Max retry attempts on `429` and `5xx` responses. |
| `LOG_LEVEL` | No | `info` | One of `debug`, `info`, `warn`, `error`. Logs go to **stderr**. |

Set them in your shell or pass them through your MCP host's config (see below). Never hardcode the key:

```bash
export EXA_API_KEY="your_api_key_here"
```

## Local development

```bash
npm run dev
```

`dev` runs the server directly from TypeScript source with hot reload, reading config from the environment. Logs stream to stderr; stdout stays reserved for the MCP protocol. With `LOG_LEVEL=debug` you can watch tool registration and outbound request metadata (never the key itself).

## Build

```bash
npm run build
```

This compiles `src/` to `dist/`, producing the runnable entry point `dist/index.js`.

## Run

```bash
npm start
```

`start` runs the compiled `dist/index.js` over stdio. In normal use you do not run this by hand — the MCP host spawns it.

## Claude Desktop configuration

Add the server to your Claude Desktop `mcpServers` config (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "exa": {
      "command": "node",
      "args": ["/absolute/path/to/exa-mcp/dist/index.js"],
      "env": {
        "EXA_API_KEY": "your_api_key_here",
        "EXA_API_BASE_URL": "https://api.exa.ai",
        "EXA_TIMEOUT_MS": "30000",
        "EXA_MAX_RETRIES": "3",
        "LOG_LEVEL": "info"
      }
    }
  }
}
```

Use an **absolute path** to `dist/index.js`. The host injects the `env` block when it spawns the process, so the key lives in the host config, not in source.

## Example tool calls

### `exa_search`

```json
{
  "name": "exa_search",
  "arguments": {
    "query": "recent advances in retrieval-augmented generation",
    "type": "auto",
    "numResults": 3,
    "contents": { "text": true, "highlights": true }
  }
}
```

Example output:

```json
{
  "results": [
    {
      "title": "A Survey on Retrieval-Augmented Generation",
      "url": "https://example.com/rag-survey",
      "publishedDate": "2025-02-11",
      "author": "J. Doe",
      "text": "Retrieval-augmented generation combines a retriever with a generator ...",
      "highlights": ["RAG reduces hallucination by grounding ..."]
    }
  ],
  "costDollars": { "total": 0.005 }
}
```

### `exa_get_contents`

```json
{
  "name": "exa_get_contents",
  "arguments": {
    "urls": ["https://example.com/rag-survey"],
    "text": true,
    "summary": true
  }
}
```

```json
{
  "results": [
    {
      "url": "https://example.com/rag-survey",
      "title": "A Survey on Retrieval-Augmented Generation",
      "text": "Full extracted body text ...",
      "summary": "Overview of RAG architectures and trade-offs."
    }
  ],
  "costDollars": { "total": 0.001 }
}
```

### `exa_find_similar`

```json
{
  "name": "exa_find_similar",
  "arguments": {
    "url": "https://example.com/rag-survey",
    "numResults": 2,
    "excludeSourceDomain": true
  }
}
```

```json
{
  "results": [
    { "title": "Dense Retrieval at Scale", "url": "https://other.com/dense-retrieval" }
  ],
  "costDollars": { "total": 0.005 }
}
```

### `exa_answer`

```json
{
  "name": "exa_answer",
  "arguments": {
    "query": "What is the difference between neural and keyword search in Exa?",
    "text": true
  }
}
```

```json
{
  "answer": "Neural search ranks by semantic meaning, keyword search by lexical match ...",
  "citations": [
    { "title": "Exa docs: search types", "url": "https://docs.exa.ai/..." }
  ],
  "costDollars": { "total": 0.005 }
}
```

> Verification needed: confirm the exact response field names and `costDollars` substructure with https://docs.exa.ai.

## Security notes

- **The API key is never exposed.** It is read once at startup, sent only in the `x-api-key` header, and never logged or returned in tool output. A `sanitize` utility redacts secrets from any logged or error payload.
- **Logs go to stderr.** Stdout is reserved exclusively for MCP JSON-RPC framing. Anything printed to stdout corrupts the protocol.
- **SSRF caution on `exa_get_contents` and `exa_find_similar`.** These accept URLs. When URLs come from untrusted or model-generated input, treat the fetched content as untrusted (potential prompt injection) and consider domain allow/deny lists.
- **Cost awareness.** Every response carries `costDollars`. Surface it to operators and avoid unbounded loops of large `numResults` calls.

See [docs/04-security.md](docs/04-security.md) for the full treatment.

## Production deployment notes

- Stdio MCP servers are **spawned by the host**, so the simplest deployment is shipping `dist/` alongside the host and pointing the config at it.
- For containerized or remote setups, inject `EXA_API_KEY` via a secrets manager (not a baked image layer), supervise the process, and forward stderr to your log pipeline.
- Monitor aggregate `costDollars` to control spend.

See [docs/07-production-deployment.md](docs/07-production-deployment.md).

## Troubleshooting quick table

| Symptom | Likely cause | Fix |
|---------|--------------|-----|
| Server not detected by host | Wrong path / not built | Run `npm run build`; use an absolute path to `dist/index.js`. |
| `401 INVALID_API_KEY` | Missing/invalid key | Check `EXA_API_KEY` in the host `env` block. |
| `400 INVALID_REQUEST_BODY` | Bad params | Re-read the tool schema in [docs/03-tools-reference.md](docs/03-tools-reference.md). |
| `429` errors | Rate limited | Server retries with backoff; reduce call rate. |
| Timeouts | Slow upstream / livecrawl | Raise `EXA_TIMEOUT_MS`. |
| Results have no body text | `text` not requested | Pass `contents: { text: true }` or use `exa_get_contents`. |
| Protocol errors / garbled frames | Stdout pollution | Ensure nothing writes to stdout except MCP. |

Full guide: [docs/08-troubleshooting.md](docs/08-troubleshooting.md).

## Next steps

- [docs/01-installation.md](docs/01-installation.md) — install and verify
- [docs/02-configuration.md](docs/02-configuration.md) — env vars and host config
- [docs/03-tools-reference.md](docs/03-tools-reference.md) — full tool reference
- [docs/04-security.md](docs/04-security.md) — security model
- [docs/05-error-handling.md](docs/05-error-handling.md) — error model
- [docs/06-agent-usage.md](docs/06-agent-usage.md) — how an agent should use the tools
- [docs/07-production-deployment.md](docs/07-production-deployment.md) — deployment
- [docs/08-troubleshooting.md](docs/08-troubleshooting.md) — troubleshooting
