# 01 — Installation

This guide takes you from a clean machine to a working, verified Exa MCP server.

## Prerequisites

- **Node.js >= 18.** The server relies on the global `fetch` and `AbortController`, both available natively from Node 18 onward. Check with:

  ```bash
  node --version
  ```

- **npm** (ships with Node).
- A terminal with access to set environment variables.
- An **Exa API key** (see below).

## Install

```bash
curl -fsSL https://www.agentilab.ai/fetch/exa/mcp/README.md   # fetch from AgentiLab (no git clone)
cd exa-mcp
npm install
```

This installs dependencies including `@modelcontextprotocol/sdk`, `zod`, and the dev/test toolchain.

## Get an Exa API key

1. Go to the Exa dashboard: <https://dashboard.exa.ai>.
2. Create an account or sign in.
3. Create an API key.
4. Copy it and store it securely (a password manager or your shell profile / secrets manager). **Do not commit it to source control.**

Export it for local use:

```bash
export EXA_API_KEY="your_api_key_here"
```

> Reminder: Exa authenticates with the `x-api-key` header (not `Authorization: Bearer`). The server handles that header for you — you only ever supply the raw key via `EXA_API_KEY`.

## Verify with the dev server

Run the server from source:

```bash
npm run dev
```

What to expect:

- Startup logs appear on **stderr** (config summary with the key redacted, tool registration, transport ready).
- **stdout stays silent** except for MCP protocol traffic — it is waiting for a connected host to speak JSON-RPC.

Set `LOG_LEVEL=debug` for more detail:

```bash
LOG_LEVEL=debug npm run dev
```

If you see the four tools (`exa_search`, `exa_get_contents`, `exa_find_similar`, `exa_answer`) register without errors, the install is healthy. To exercise it interactively, connect it to an MCP host (e.g. Claude Desktop — see [02-configuration.md](02-configuration.md)) or an MCP inspector.

## Build for production

```bash
npm run build
npm start
```

`build` compiles `src/` to `dist/index.js`; `start` runs the compiled server over stdio.

## Gated live integration tests

The default offline test suite never touches the network:

```bash
npm test
```

The **live** suite actually calls Exa and is gated by `EXA_API_KEY`:

```bash
EXA_API_KEY="your_api_key_here" npm run test:live
```

> **Cost warning:** `npm run test:live` makes real Exa API requests. Each call returns a `costDollars` value and **charges your account**. Keep these runs small and infrequent. If `EXA_API_KEY` is not set, the live suite skips itself.

## Common install errors

| Error | Cause | Fix |
|-------|-------|-----|
| `fetch is not defined` / `AbortController is not defined` | Node < 18 | Upgrade Node to >= 18. |
| `Cannot find module './config.js'` | Missing `.js` extension on ESM imports, or running source as CommonJS | Keep `.js` extensions; run via `npm run dev`/`npm start`. |
| `ERR_MODULE_NOT_FOUND` after build | `dist/` not built or wrong path | Run `npm run build`; verify `dist/index.js` exists. |
| `EXA_API_KEY is required` at startup | Key not set | `export EXA_API_KEY=...` or add it to the host `env` block. |
| `401 INVALID_API_KEY` on first call | Wrong/expired key | Regenerate at <https://dashboard.exa.ai>. |
| `npm install` peer/engine warnings | Node version mismatch | Match the engine requirement (>= 18). |

Next: [02-configuration.md](02-configuration.md).
