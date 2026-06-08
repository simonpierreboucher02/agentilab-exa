# 07 — Production Deployment

This is a **stdio** MCP server: it reads JSON-RPC on stdin and writes it on stdout, with logs on stderr. Critically, **stdio MCP servers are spawned by the host** (Claude Desktop, an IDE, or your own MCP client). The host owns the process lifecycle. That shapes how you deploy.

## Deployment models

### 1. Co-located with the host (simplest)

Ship the built `dist/` next to the host and point the host config at `dist/index.js`. The host spawns and reaps the process; there is no long-running service to supervise yourself.

```json
{
  "mcpServers": {
    "exa": {
      "command": "node",
      "args": ["/opt/exa-mcp/dist/index.js"],
      "env": { "EXA_API_KEY": "${EXA_API_KEY}" }
    }
  }
}
```

Pros: minimal ops. Cons: tied to wherever the host runs.

### 2. Containerized

Package the server in a container image. The container still runs the stdio process; the host (or a thin launcher) spawns it (e.g. `docker run -i ...` as the `command`). The `-i` (interactive) flag is required so stdin/stdout stay connected.

```json
{
  "mcpServers": {
    "exa": {
      "command": "docker",
      "args": ["run", "--rm", "-i", "--env", "EXA_API_KEY", "exa-mcp:latest"],
      "env": { "EXA_API_KEY": "${EXA_API_KEY}" }
    }
  }
}
```

> Note: a stdio server is not a network service. There is no port to expose. "Long-lived" deployment means a supervised launcher that the host can spawn, not a daemon listening on a socket.

## Dockerfile example

```dockerfile
# syntax=docker/dockerfile:1
FROM node:20-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:20-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
# Install only production deps
COPY package*.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
# Run as non-root
USER node
# stdio server: keep stdin/stdout as the protocol channel; logs go to stderr
ENTRYPOINT ["node", "dist/index.js"]
```

Build and run:

```bash
docker build -t exa-mcp:latest .
docker run --rm -i --env EXA_API_KEY exa-mcp:latest
```

## Process supervision

Because the host spawns the process, your supervision job is mostly about the **host** and the **launcher**:

- Let the host restart the server on crash (most hosts re-spawn on the next call or reconnect).
- If you run a persistent launcher, use a supervisor (systemd, a container orchestrator, etc.) to restart on exit and to apply resource limits.
- Ensure the process exits cleanly on `SIGTERM`/`SIGINT` so the host can recycle it.

## Secrets injection

- Inject `EXA_API_KEY` from a secrets manager at launch (Vault, AWS/GCP Secret Manager, Doppler, 1Password CLI).
- For containers, pass it via `--env EXA_API_KEY` (value from the orchestrator's secret store) rather than baking it into the image.
- Never commit the key, never put it in the image layers, never echo it in logs (the server redacts it, but don't add new sinks).
- Rotate keys periodically and on any suspected exposure; restart the server to pick up the new value (config is read once at startup).

## Logging and monitoring

- **Logs to stderr.** Route stderr to your log pipeline. Keep stdout untouched (it is the protocol).
- **Set `LOG_LEVEL`** to `info` in production, `debug` only when diagnosing.
- **Track `costDollars`.** This is the single most important production metric for an Exa deployment. Emit a metric/log line per tool call with its `costDollars.total`, and alert on:
  - per-call cost above a threshold,
  - aggregate hourly/daily spend,
  - sudden volume spikes (possible abuse).
- Track error rates by class (`ExaAuthError`, `ExaRateLimitError`, etc. — see [05-error-handling.md](05-error-handling.md)) and timeout counts.

## Scaling

- Each host conversation typically gets its own spawned server process, so scaling is largely a function of how many hosts/sessions you run.
- The bottlenecks are **Exa rate limits** and **cost**, not local CPU. Tune `EXA_MAX_RETRIES` and `EXA_TIMEOUT_MS`, and apply host-level rate limiting.
- If many sessions run concurrently, ensure your Exa plan's rate limits and budget accommodate the aggregate; `429`s will otherwise climb.
- Keep `dist/` small and dependencies lean for fast spawn times.

## Pre-deployment checklist

- [ ] `npm run build` produces `dist/index.js`.
- [ ] `npm test` (offline) passes in CI.
- [ ] `EXA_API_KEY` is injected from a secret store, not committed.
- [ ] stderr is captured; stdout is left to the protocol.
- [ ] `costDollars` is logged/metered with alerts.
- [ ] Domain allow/deny strategy decided for untrusted-URL flows (see [04-security.md](04-security.md)).
- [ ] Clean shutdown on signals verified.

Next: [08-troubleshooting.md](08-troubleshooting.md).
