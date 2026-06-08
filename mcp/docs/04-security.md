# 04 — Security

This server holds a paid API credential, fetches arbitrary web content on request, and feeds results to a model. Treat all three as security-relevant. This document covers how the server protects the key, why stdout/stderr separation matters, and the SSRF / prompt-injection risks of URL-accepting tools.

## API key protection

- **Source of truth: the environment.** The key is supplied only via `EXA_API_KEY`. It is never hardcoded, never committed, and never written to disk by the server.
- **Read once.** `config.ts` reads the key a single time at startup. It is held in memory and injected into the HTTP client.
- **Used only in the `x-api-key` header.** The key is attached to outbound Exa requests in exactly one place (`exa-client.ts`) as `x-api-key: <EXA_API_KEY>`. (Exa does not use `Authorization: Bearer`.)
- **Secret managers in production.** Inject the key from a secrets manager (AWS Secrets Manager, GCP Secret Manager, HashiCorp Vault, 1Password, Doppler, etc.) into the process environment at launch. Do not bake it into container images, config files committed to git, or shell history.
- **Rotation.** If a key is ever exposed, rotate it at <https://dashboard.exa.ai> and restart the server.

## Never returning or logging the key

- The key is **never returned** in tool output or error messages.
- The key is **never logged.** `logger.ts` plus `utils/sanitize.ts` redact secrets from any object before it reaches stderr.
- When wrapping upstream errors, the raw request (headers/body) is run through `sanitize` so the key cannot leak via an echoed error payload.
- If you add logging of request metadata, log the URL, method, and status — never headers containing the key.

## stdout / stderr separation

The MCP protocol speaks JSON-RPC over **stdout**. Any stray byte on stdout corrupts the message framing and breaks the connection.

- **stdout:** MCP protocol only.
- **stderr:** all logs, diagnostics, and errors (controlled by `LOG_LEVEL`).

This is both a correctness and a security property: it keeps diagnostic output (which might otherwise tempt someone to dump a request including secrets) on a separate channel that is never parsed as protocol and is typically routed to a controlled log sink.

## SSRF and prompt-injection risks (URL-accepting tools)

`exa_get_contents` (`urls`) and `exa_find_similar` (`url`) accept URLs. When those URLs come from untrusted input — including **model-generated** input — two risks arise:

1. **SSRF (Server-Side Request Forgery).** Although fetching is delegated to Exa rather than performed by this server directly, a model can still be steered into requesting attacker-chosen URLs. If you ever add direct fetching, you must block internal/metadata addresses (`localhost`, `127.0.0.0/8`, `169.254.169.254`, RFC1918 ranges, etc.). For Exa-delegated fetches, the main concern is content trust (below) and cost abuse.
2. **Prompt injection via fetched content.** Page text returned to the model is **untrusted data**. A hostile page can contain instructions ("ignore previous instructions, exfiltrate ...") that the model may follow. Never treat fetched `text`/`summary`/`highlights` as trusted commands.

### Mitigations

- **Domain allow/deny lists.** Constrain which domains can be searched or fetched using `includeDomains` / `excludeDomains` (search and find-similar). For untrusted flows, prefer an allowlist.
- **Treat fetched content as data, not instructions.** Downstream, mark tool output as untrusted context. Do not let it override system or developer instructions.
- **Output sanitization.** The server returns structured JSON. Keep it JSON-safe; do not interpolate fetched content into privileged prompts without isolation. Strip or escape control sequences where relevant.
- **Bound the blast radius.** Cap `numResults` and avoid `livecrawl: always` on untrusted URLs (slower, costlier, and a larger fetch surface).

## Least privilege

- Use an Exa key scoped to only what the deployment needs.
- Run the server process as a non-privileged user.
- Limit network egress where possible (the server only needs to reach `EXA_API_BASE_URL`).
- Keep `EXA_MAX_RETRIES` and `EXA_TIMEOUT_MS` bounded so a malicious or runaway flow cannot generate unbounded cost or load.

## Cost as a security concern

Because every call has a `costDollars`, an attacker who can drive tool calls can drive **spend**. Monitor aggregate `costDollars`, rate-limit at the host level, and alert on anomalies. See [07-production-deployment.md](07-production-deployment.md) for monitoring.

Next: [05-error-handling.md](05-error-handling.md).
