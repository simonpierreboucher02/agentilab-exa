# 08 — Troubleshooting

A symptom → cause → fix reference for the Exa MCP server, plus diagnostic commands. For the underlying error model see [05-error-handling.md](05-error-handling.md).

## Symptom → cause → fix

| Symptom | Likely cause | Fix |
|---------|--------------|-----|
| Host does not detect / list the server | Server not built, wrong path, or non-zero exit at startup | Run `npm run build`; use an **absolute** path to `dist/index.js`; check host logs and the server's stderr. |
| Server starts then immediately exits | Missing/invalid config (e.g. `EXA_API_KEY` absent, bad `EXA_API_BASE_URL`) | Read the stderr startup error; set the required env vars in the host `env` block. |
| `401 INVALID_API_KEY` on every call | Missing, wrong, or expired key | Verify `EXA_API_KEY`; regenerate at <https://dashboard.exa.ai>. Remember Exa uses `x-api-key`, not Bearer. Not retried by design. |
| `400 INVALID_REQUEST_BODY` | Invalid tool arguments (empty `query`, malformed URL, bad date) | Re-read [03-tools-reference.md](03-tools-reference.md) and fix the arguments. |
| `429` errors | Rate limit exceeded | The server retries with backoff (`EXA_MAX_RETRIES`); reduce call frequency / `numResults`; check your Exa plan limits. |
| Frequent timeouts | Slow upstream, `livecrawl: always`, or large `numResults` | Raise `EXA_TIMEOUT_MS`; lower `numResults`; avoid `livecrawl: always`. |
| Empty `results` | Over-narrow query, restrictive `includeDomains`/date filters, or niche topic | Loosen filters; broaden the query; try `type: neural` vs `keyword`. |
| Results have no body text | `text` not requested | Pass `contents: { text: true }` in `exa_search`, or call `exa_get_contents` with `text: true`. Try `livecrawl: fallback` if a page has no cached text. |
| Protocol errors / garbled JSON-RPC / host disconnects | **stdout pollution** — something wrote to stdout | Ensure only the MCP transport writes to stdout; all logging must go through `logger.ts` to stderr. Remove stray `console.log`. |
| `ERR_MODULE_NOT_FOUND` / `Cannot find module './x.js'` | Missing `.js` import extensions or CommonJS/ESM mismatch | Keep `.js` extensions on relative imports; run with `npm run dev`/`npm start`; confirm `"type": "module"` and `NodeNext` resolution. |
| `fetch is not defined` / `AbortController is not defined` | Node < 18 | Upgrade to Node >= 18. |
| Build errors (`tsc` fails) | Type errors, `any`, missing extensions | Run `npm run build` and fix reported errors; honor the no-`any`, zod-first conventions. |
| `npm run test:live` does nothing | `EXA_API_KEY` not set | The live suite is gated; export the key to run it (it costs real money via `costDollars`). |
| Unexpected charges / cost spikes | Large `numResults`, `livecrawl: always`, runaway loops, or abuse | Monitor `costDollars`; cap `numResults`; add host-level rate limiting (see [07-production-deployment.md](07-production-deployment.md)). |

## Diagnostic commands

Check Node version (must be >= 18):

```bash
node --version
```

Run the server from source with verbose logging (watch stderr for config + tool registration):

```bash
LOG_LEVEL=debug npm run dev
```

Confirm the build artifact exists:

```bash
npm run build && ls -l dist/index.js
```

Run the offline test suite (must pass without network):

```bash
npm test
```

Run the gated live suite (real Exa calls — costs money):

```bash
EXA_API_KEY="your_api_key_here" npm run test:live
```

Verify connectivity to the Exa API and that the key/header work (note the `x-api-key` header, not Bearer):

```bash
curl -sS -X POST "$EXA_API_BASE_URL/search" \
  -H "x-api-key: $EXA_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"query":"test","numResults":1}' | head -c 500
```

A `401` from that curl confirms a key problem independent of the MCP layer; a `200` with `costDollars` confirms the credential and endpoint are good.

## Isolating the layer

When something fails, narrow it down in this order:

1. **Config** — does the server start cleanly with the env vars set? (stderr)
2. **Credential/endpoint** — does the raw `curl` above succeed?
3. **Tool input** — does the JSON match the schema in [03-tools-reference.md](03-tools-reference.md)?
4. **Protocol** — is anything writing to stdout? (most "mysterious" disconnects are stdout pollution.)
5. **Host** — is the path absolute, the build present, and the host restarted after config changes?

If all five check out and the failure persists, capture stderr at `LOG_LEVEL=debug` and the exact tool arguments (with the key redacted) when filing a bug.
