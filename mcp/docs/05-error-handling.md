# 05 — Error Handling

The server turns Exa API failures into a structured error hierarchy, decides what is retryable, and surfaces failures to the calling agent as MCP tool errors. This document describes the model end to end.

## Error model: the `ExaError` hierarchy

All errors raised inside the server derive from a base `ExaError` (defined in `errors.ts`). Exa returns a machine-readable `tag` on failures; the client maps that `tag` (and the HTTP status) to a specific subclass:

```
ExaError (base)
├── ExaAuthError          # 401, tag INVALID_API_KEY
├── ExaValidationError    # 400, tag INVALID_REQUEST_BODY
├── ExaRateLimitError     # 429
├── ExaServerError        # 5xx
├── ExaTimeoutError       # request aborted by AbortController
└── ExaNetworkError       # fetch/transport failure (DNS, connection reset)
```

Each `ExaError` carries: a stable `code`, an HTTP `status` (when applicable), the upstream `tag` (when present), and a human-readable, **key-redacted** message. The raw upstream payload is passed through `utils/sanitize.ts` before being attached, so the API key can never leak through an error.

> Verification needed: confirm the exact set of Exa `tag` values and their HTTP statuses with https://docs.exa.ai.

## Representative upstream error shapes

### 401 — invalid API key

```json
{
  "error": "Invalid API key",
  "tag": "INVALID_API_KEY"
}
```

Mapped to `ExaAuthError` (`status: 401`, `code: INVALID_API_KEY`). **Not retried** — retrying with the same key cannot succeed.

### 400 — invalid request body

```json
{
  "error": "Request body validation failed: 'query' is required",
  "tag": "INVALID_REQUEST_BODY"
}
```

Mapped to `ExaValidationError` (`status: 400`, `code: INVALID_REQUEST_BODY`). **Not retried** — the input must change. Most of these are caught earlier by the server's zod validation before the request is sent.

### 429 — rate limited

```json
{
  "error": "Rate limit exceeded",
  "tag": "RATE_LIMIT"
}
```

Mapped to `ExaRateLimitError` (`status: 429`). **Retried** with backoff up to `EXA_MAX_RETRIES`. If the server honors a `Retry-After` header, it waits accordingly.

> Verification needed: confirm the 429 `tag` value and `Retry-After` behavior with https://docs.exa.ai.

## Surfacing errors to agents

When a tool handler catches an `ExaError`, it converts it via `toToolError(...)` into an MCP tool result with `isError: true` and a concise, structured, key-redacted message:

```json
{
  "isError": true,
  "content": [
    {
      "type": "text",
      "text": "ExaAuthError (401, INVALID_API_KEY): the Exa API key was rejected. Check EXA_API_KEY."
    }
  ]
}
```

This means the model receives a clear, actionable error instead of an unhandled exception, and the host stays connected. The message never includes the key, headers, or raw secrets.

## Retry policy

| Condition | Retried? | Why |
|-----------|----------|-----|
| `429` (rate limit) | Yes | Transient; backoff may clear it. |
| `5xx` (server error) | Yes | Likely transient upstream issue. |
| Timeout (`AbortController`) | Configurable / typically no | A retry repeats the slow call; prefer raising `EXA_TIMEOUT_MS`. |
| Network/transport error | Sometimes | Treated like a transient failure; bounded by `EXA_MAX_RETRIES`. |
| `401 INVALID_API_KEY` | **No** | A retry cannot fix a bad key. |
| `400 INVALID_REQUEST_BODY` | **No** | The input must change. |

Retries are bounded by `EXA_MAX_RETRIES` (default `3`) and use exponential backoff (`utils/retry.ts`). The retry helper only retries the conditions above — never `401`/`400`.

## Timeouts

Each request is wrapped by `utils/timeout.ts`, which arms an `AbortController` for `EXA_TIMEOUT_MS` (default `30000`). On expiry the fetch is aborted and an `ExaTimeoutError` is raised. Long operations — `livecrawl: always`, large `numResults`, big content fetches — are the usual causes. Raise the timeout or reduce scope.

## How an agent should react

| Error | Recommended agent reaction |
|-------|----------------------------|
| `ExaAuthError` (401) | Stop calling Exa; report a configuration problem (key) to the user/operator. Do not retry. |
| `ExaValidationError` (400) | Re-read the tool schema, fix the arguments, and retry **once** with corrected input. |
| `ExaRateLimitError` (429) | The server already retried; if still failing, back off and try again later. Reduce call frequency / `numResults`. |
| `ExaServerError` (5xx) | Transient; the server retried. Try again later or report if persistent. |
| `ExaTimeoutError` | Reduce scope (lower `numResults`, avoid `livecrawl: always`) or ask the operator to raise `EXA_TIMEOUT_MS`. |
| `ExaNetworkError` | Connectivity issue; report it; retry sparingly. |

The guiding rule: **fix-and-retry** for `400`, **wait-and-retry** for `429`/`5xx`/timeouts, and **stop** for `401`.

Next: [06-agent-usage.md](06-agent-usage.md).
