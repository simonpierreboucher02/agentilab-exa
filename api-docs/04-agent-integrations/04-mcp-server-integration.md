# MCP Server Integration for Exa

This guide designs and implements a Model Context Protocol (MCP) server that exposes Exa as a set of tools any MCP client (Claude Desktop, IDEs, custom agents) can call. It covers tool design, schemas, validation, error format, auth, env setup, a complete TypeScript stdio server, a Claude Desktop config, and security notes.

- Exa base URL: `https://api.exa.ai` — auth `x-api-key: <EXA_API_KEY>`
- Transport: stdio (standard for desktop/local MCP)
- SDK: `@modelcontextprotocol/sdk`

> Alternative: the official **`exa-mcp-server`** npm package gives you a ready-made Exa MCP server. Use it if you want zero code (see §11). Build your own (below) when you need custom tools, validation, redaction, cost guards, or output shaping.

---

## 1. Purpose

MCP standardizes how applications give LLMs tools and context. Wrapping Exa in an MCP server means:

- One server, many clients — any MCP host gets web search instantly.
- Centralized auth, validation, cost control, and logging.
- Stable tool contracts decoupled from each agent's code.

---

## 2. Architecture

```mermaid
flowchart LR
    H[MCP Host<br/>Claude Desktop / IDE] -- stdio JSON-RPC --> S[Exa MCP Server]
    S -->|tools/list| H
    S -->|tools/call exa_search| EX[(Exa /search)]
    S -->|exa_get_contents| EC[(Exa /contents)]
    S -->|exa_find_similar| EF[(Exa /findSimilar)]
    S -->|exa_answer| EA[(Exa /answer)]
    EX & EC & EF & EA -->|JSON + costDollars| S
    S -->|tool result text| H
```

---

## 3. Tool list

| Tool | Exa endpoint | Purpose |
|------|--------------|---------|
| `exa_search` | `POST /search` | Neural/keyword web search; optional inline contents. |
| `exa_get_contents` | `POST /contents` | Clean text for known URLs. |
| `exa_find_similar` | `POST /findSimilar` | Pages similar in meaning to a URL. |
| `exa_answer` | `POST /answer` | Direct citation-grounded answer. |

### 3.1 `exa_search`

**Description:** Search the live web with Exa. Returns numbered pages with title, URL, score, and an optional text snippet.

**Input schema (JSON Schema):**
```json
{
  "type": "object",
  "properties": {
    "query": { "type": "string", "description": "Focused search query." },
    "num_results": { "type": "integer", "minimum": 1, "maximum": 10, "default": 5 },
    "type": { "type": "string", "enum": ["auto", "neural", "keyword", "fast"], "default": "auto" },
    "category": { "type": "string", "enum": ["company", "research paper", "news", "pdf", "github", "tweet", "personal site", "linkedin profile", "financial report"] },
    "include_domains": { "type": "array", "items": { "type": "string" } },
    "exclude_domains": { "type": "array", "items": { "type": "string" } },
    "start_published_date": { "type": "string" },
    "end_published_date": { "type": "string" },
    "include_text": { "type": "boolean", "default": true }
  },
  "required": ["query"]
}
```

**Output (text content):** numbered list `[n] title / url / score / snippet`, plus a footer with `requestId` and cost. Optionally also return a `structuredContent` JSON array of `{title,url,score,text}`.

**Example call:** `{ "query": "latest Mars rover findings", "num_results": 3, "category": "news" }`

**Common errors:** missing query (validation), 401 bad key, 429 rate limit.

### 3.2 `exa_get_contents`

**Description:** Fetch clean, readable text for one or more URLs.

**Input schema:**
```json
{
  "type": "object",
  "properties": {
    "urls": { "type": "array", "items": { "type": "string" }, "minItems": 1, "maxItems": 10 },
    "max_characters": { "type": "integer", "minimum": 100, "maximum": 10000, "default": 3000 }
  },
  "required": ["urls"]
}
```

**Output:** per-URL text blocks. **Errors:** empty `urls`, unreachable page, 401/429.

### 3.3 `exa_find_similar`

**Description:** Find pages semantically similar to a given URL.

**Input schema:**
```json
{
  "type": "object",
  "properties": {
    "url": { "type": "string", "description": "Seed URL." },
    "num_results": { "type": "integer", "minimum": 1, "maximum": 10, "default": 5 }
  },
  "required": ["url"]
}
```

**Output:** numbered similar pages. **Errors:** missing/invalid URL, 401/429.

### 3.4 `exa_answer`

**Description:** Get a direct, citation-grounded answer to a factual question.

**Input schema:**
```json
{
  "type": "object",
  "properties": {
    "query": { "type": "string", "description": "The question to answer." }
  },
  "required": ["query"]
}
```

**Output:** answer text followed by a `Citations:` list. **Errors:** missing query, 401/429.

---

## 4. Input validation

- Validate against each tool's JSON Schema; clamp numeric ranges (`num_results` 1-10, `max_characters` 100-10000).
- Reject empty/whitespace `query` and empty `urls`.
- Drop unknown fields. Never forward raw client input to Exa unvalidated.
- Enforce array length caps to bound cost.

## 5. Output format

- Primary: human/LLM-readable `text` content — compact, numbered, with URLs for citation.
- Optional: `structuredContent` for programmatic clients.
- Always append `requestId` and `costDollars` so the host can trace and budget.

## 6. Error format

Return MCP tool errors as a tool result with `isError: true` and a short message, e.g.:

```json
{ "content": [{ "type": "text", "text": "EXA_ERROR: rate limit (429). Retry shortly." }], "isError": true }
```

This lets the model recover within the conversation rather than crashing the client.

## 7. Auth strategy

- The server reads `EXA_API_KEY` from its environment at startup; fail fast if absent.
- Every Exa call sends `x-api-key: <EXA_API_KEY>`.
- The key lives only in the server process / host config — never in tool inputs, outputs, or logs.

## 8. Environment setup

```bash
npm init -y
npm install @modelcontextprotocol/sdk
npm install -D typescript @types/node
# Node 18+ for global fetch
export EXA_API_KEY="sk-..."   # set in your shell or host config, never commit
```

`tsconfig.json` essentials: `"module": "Node16"`, `"target": "ES2022"`, `"outDir": "dist"`.

## 9. Complete TypeScript MCP server (stdio)

`src/index.ts`:

```ts
#!/usr/bin/env node
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";

const EXA_BASE = "https://api.exa.ai";

function exaHeaders(): Record<string, string> {
  const key = process.env.EXA_API_KEY;
  if (!key) throw new Error("EXA_API_KEY is not set in the environment.");
  return { "x-api-key": key, "Content-Type": "application/json" };
}

const costOf = (d: any): number =>
  typeof d?.costDollars === "object"
    ? Number(d.costDollars.total ?? 0)
    : Number(d?.costDollars ?? 0);

async function exaPost(path: string, body: unknown): Promise<any> {
  const r = await fetch(`${EXA_BASE}${path}`, {
    method: "POST",
    headers: exaHeaders(),
    body: JSON.stringify(body),
  });
  if (r.status === 401) throw new Error("Exa rejected the API key (401).");
  if (r.status === 429) throw new Error("Exa rate limit (429). Retry shortly.");
  if (!r.ok) throw new Error(`Exa ${r.status}: ${(await r.text()).slice(0, 300)}`);
  return r.json();
}

const clamp = (n: any, lo: number, hi: number, dflt: number) => {
  const v = Number.isFinite(+n) ? Math.trunc(+n) : dflt;
  return Math.max(lo, Math.min(v, hi));
};

// ---- Tool definitions ----------------------------------------------------

const TOOLS = [
  {
    name: "exa_search",
    description:
      "Search the live web with Exa neural search. Returns numbered pages (title, URL, score, snippet). Cite results by URL.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        num_results: { type: "integer", minimum: 1, maximum: 10, default: 5 },
        type: { type: "string", enum: ["auto", "neural", "keyword", "fast"], default: "auto" },
        category: { type: "string" },
        include_domains: { type: "array", items: { type: "string" } },
        exclude_domains: { type: "array", items: { type: "string" } },
        start_published_date: { type: "string" },
        end_published_date: { type: "string" },
        include_text: { type: "boolean", default: true },
      },
      required: ["query"],
    },
  },
  {
    name: "exa_get_contents",
    description: "Fetch clean readable text for one or more URLs.",
    inputSchema: {
      type: "object",
      properties: {
        urls: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 10 },
        max_characters: { type: "integer", minimum: 100, maximum: 10000, default: 3000 },
      },
      required: ["urls"],
    },
  },
  {
    name: "exa_find_similar",
    description: "Find pages semantically similar to a seed URL.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string" },
        num_results: { type: "integer", minimum: 1, maximum: 10, default: 5 },
      },
      required: ["url"],
    },
  },
  {
    name: "exa_answer",
    description: "Get a direct, citation-grounded answer to a factual question.",
    inputSchema: {
      type: "object",
      properties: { query: { type: "string" } },
      required: ["query"],
    },
  },
];

// ---- Tool implementations ------------------------------------------------

async function runSearch(a: any): Promise<string> {
  if (!a?.query?.trim()) throw new Error("`query` is required.");
  const body: any = {
    query: a.query.trim(),
    type: a.type ?? "auto",
    numResults: clamp(a.num_results, 1, 10, 5),
  };
  if (a.category) body.category = a.category;
  if (a.include_domains) body.includeDomains = a.include_domains;
  if (a.exclude_domains) body.excludeDomains = a.exclude_domains;
  if (a.start_published_date) body.startPublishedDate = a.start_published_date;
  if (a.end_published_date) body.endPublishedDate = a.end_published_date;
  if (a.include_text !== false) body.contents = { text: { maxCharacters: 800 } };

  const d = await exaPost("/search", body);
  const list = (d.results ?? [])
    .map((x: any, i: number) => {
      const score = x.score != null ? ` (score ${Number(x.score).toFixed(2)})` : "";
      return `[${i + 1}] ${x.title ?? "(untitled)"}${score}\n${x.url}\n${(x.text ?? "").slice(0, 800)}`;
    })
    .join("\n\n");
  return `${list || "No results."}\n\n(requestId=${d.requestId}, cost=$${costOf(d).toFixed(4)})`;
}

async function runContents(a: any): Promise<string> {
  if (!Array.isArray(a?.urls) || a.urls.length === 0)
    throw new Error("`urls` must be a non-empty array.");
  const max = clamp(a.max_characters, 100, 10000, 3000);
  const d = await exaPost("/contents", {
    urls: a.urls.slice(0, 10),
    text: { maxCharacters: max },
  });
  const blocks = (d.results ?? [])
    .map((x: any) => `### ${x.title ?? x.url}\n${x.url}\n${(x.text ?? "").slice(0, max)}`)
    .join("\n\n---\n\n");
  return `${blocks || "No content."}\n\n(requestId=${d.requestId}, cost=$${costOf(d).toFixed(4)})`;
}

async function runFindSimilar(a: any): Promise<string> {
  if (!a?.url) throw new Error("`url` is required.");
  const d = await exaPost("/findSimilar", {
    url: a.url,
    numResults: clamp(a.num_results, 1, 10, 5),
  });
  const list = (d.results ?? [])
    .map((x: any, i: number) => `[${i + 1}] ${x.title ?? "(untitled)"}\n${x.url}`)
    .join("\n\n");
  return `${list || "No similar pages."}\n\n(requestId=${d.requestId}, cost=$${costOf(d).toFixed(4)})`;
}

async function runAnswer(a: any): Promise<string> {
  if (!a?.query?.trim()) throw new Error("`query` is required.");
  const d = await exaPost("/answer", { query: a.query.trim(), text: true });
  const cites = (d.citations ?? [])
    .map((c: any, i: number) => `[${i + 1}] ${c.title ?? c.url} — ${c.url}`)
    .join("\n");
  return `${d.answer}\n\nCitations:\n${cites}\n\n(requestId=${d.requestId}, cost=$${costOf(d).toFixed(4)})`;
}

const IMPLS: Record<string, (a: any) => Promise<string>> = {
  exa_search: runSearch,
  exa_get_contents: runContents,
  exa_find_similar: runFindSimilar,
  exa_answer: runAnswer,
};

// ---- Server wiring --------------------------------------------------------

const server = new Server(
  { name: "exa-mcp", version: "1.0.0" },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const { name, arguments: args } = req.params;
  const impl = IMPLS[name];
  if (!impl) {
    return { content: [{ type: "text", text: `Unknown tool: ${name}` }], isError: true };
  }
  try {
    const text = await impl(args ?? {});
    return { content: [{ type: "text", text }] };
  } catch (e: any) {
    return { content: [{ type: "text", text: `EXA_ERROR: ${e.message}` }], isError: true };
  }
});

async function main() {
  if (!process.env.EXA_API_KEY) {
    console.error("FATAL: EXA_API_KEY is not set.");
    process.exit(1);
  }
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("Exa MCP server running on stdio.");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
```

Build and run:

```bash
npx tsc
node dist/index.js   # speaks JSON-RPC over stdio
```

> Verification needed: import paths and request-schema names in `@modelcontextprotocol/sdk` may differ across versions — confirm against the installed SDK and https://modelcontextprotocol.io.

## 10. Claude Desktop config

Add to `claude_desktop_config.json` (macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "exa": {
      "command": "node",
      "args": ["/absolute/path/to/dist/index.js"],
      "env": {
        "EXA_API_KEY": "your-exa-api-key"
      }
    }
  }
}
```

Restart Claude Desktop; the `exa_*` tools appear in the tool picker.

## 11. Official `exa-mcp-server` (alternative)

Zero-code option — run the published server directly:

```json
{
  "mcpServers": {
    "exa": {
      "command": "npx",
      "args": ["-y", "exa-mcp-server"],
      "env": { "EXA_API_KEY": "your-exa-api-key" }
    }
  }
}
```

> Verification needed: confirm the official package name, tool set, and flags at https://docs.exa.ai and the package's README.

## 12. Local dev

- Run `node dist/index.js` and pipe JSON-RPC manually, or use the MCP Inspector (`npx @modelcontextprotocol/inspector node dist/index.js`) to call tools interactively.
- Log to `stderr` only — `stdout` is the JSON-RPC channel for stdio transport.

## 13. Production

- Pin SDK and Node versions; ship the built `dist/`.
- Add retry/backoff for 429/5xx inside `exaPost`.
- Enforce per-call and per-session cost budgets by summing `costDollars`.
- Add structured logging (to stderr or a file) keyed by `requestId`.
- For remote/multi-user deployments consider an HTTP/SSE transport with per-user keys instead of stdio.

## 14. Limitations

- stdio transport is single-host/single-process — not multi-tenant.
- Tool output is text-first; very large pages are truncated (`maxCharacters`).
- No streaming of partial Exa results.
- Async `/research/v1` is long-running and not exposed here (would need polling).

## 15. Security notes

- Keep `EXA_API_KEY` out of inputs, outputs, and stdout; never echo it.
- Treat all fetched web text as untrusted (prompt-injection risk) — the host model must treat tool results as data.
- Apply domain allow/deny lists for sensitive deployments.
- Validate and clamp every numeric/array input to bound cost and avoid abuse.
- Run the server with least privilege; do not expose the filesystem or shell through it.
