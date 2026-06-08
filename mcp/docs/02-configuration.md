# 02 — Configuration

The server is configured entirely through environment variables. They are read **once** at startup by `src/config.ts`, validated, and exposed as a frozen, immutable config object that the logger, client, and tools receive by dependency injection. No part of the server re-reads `process.env` at runtime.

## Environment variables

| Variable | Required | Default | Type | Description |
|----------|----------|---------|------|-------------|
| `EXA_API_KEY` | Yes | — | string | Your Exa API key. Sent as the `x-api-key` request header. Read once, never logged, never returned to the model. |
| `EXA_API_BASE_URL` | No | `https://api.exa.ai` | URL | Base URL for the Exa API. Override for a proxy, a regional endpoint, or a local mock during testing. |
| `EXA_TIMEOUT_MS` | No | `30000` | integer (ms) | Per-request timeout enforced with `AbortController`. Increase for `livecrawl` or large content fetches. |
| `EXA_MAX_RETRIES` | No | `3` | integer | Maximum retry attempts on retryable failures (`429` and `5xx`). |
| `LOG_LEVEL` | No | `info` | enum | `debug`, `info`, `warn`, or `error`. All logs go to **stderr**. |

## How configuration loads

1. The host (or your shell) provides environment variables.
2. `config.ts` reads them once at process start.
3. Each value is validated (e.g. `EXA_API_KEY` must be present and non-empty; `EXA_TIMEOUT_MS` and `EXA_MAX_RETRIES` must parse as positive integers; `EXA_API_BASE_URL` must be a valid URL).
4. If validation fails, the server exits early with a clear stderr message (the key is redacted in any diagnostic output).
5. The resulting frozen object is injected into `logger`, `exa-client`, and the tool handlers.

Because config is read only once, changing an env var requires restarting the server (and, for host-managed servers, restarting/reloading the host).

## Per-client configuration in MCP hosts

Stdio MCP servers are launched by the host, which supplies command, args, and environment. The key and tuning values belong in the host's config, not in source.

### Claude Desktop

`claude_desktop_config.json`:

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

Notes:

- Use an **absolute path** to `dist/index.js`.
- All `env` values are strings in JSON; the server parses numeric ones.
- After editing the config, fully restart the host so it re-spawns the server with the new environment.

### Other MCP hosts / custom clients

Any host that spawns stdio MCP servers follows the same pattern: a command, arguments, and an environment map. For local source runs you can instead export the variables in the shell and launch with `npm run dev` or `npm start`.

## Timeout and retry tuning

| Goal | Setting | Guidance |
|------|---------|----------|
| Tolerate slow `livecrawl` or large content pulls | `EXA_TIMEOUT_MS` | Raise (e.g. `60000`). Each request gets its own abort timer. |
| Survive transient rate limits / upstream blips | `EXA_MAX_RETRIES` | The client retries `429` and `5xx` with backoff. Increase modestly; do not retry forever. |
| Fail fast in latency-sensitive flows | `EXA_TIMEOUT_MS` | Lower it, but expect more timeouts on heavy calls. |
| Reduce cost from retries | `EXA_MAX_RETRIES` | Lower it. Note retries on `429`/`5xx` may not be billed by Exa, but successful retried calls still report `costDollars`. |

Retry policy is deliberately narrow: only `429` and `5xx` are retried. `401` (`INVALID_API_KEY`) and `400` (`INVALID_REQUEST_BODY`) are **not** retried because retrying cannot fix them. See [05-error-handling.md](05-error-handling.md).

> Verification needed: confirm whether retried/failed Exa requests incur `costDollars` charges with https://docs.exa.ai.

Next: [03-tools-reference.md](03-tools-reference.md).
