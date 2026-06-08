# Serverless Functions — Exa API Proxy

Three serverless deployments of an Exa proxy: a **Vercel / Next.js Route
Handler**, a **Cloudflare Worker**, and an **AWS Lambda** handler. Each reads the
key from environment/secrets, handles errors with Exa's `{ error, tag }`, sets
CORS headers, and returns clean JSON.

> The key never reaches the browser — it lives in the platform's secret store.

## Shared concerns

- **Cold starts.** The first invocation after idle is slower as the runtime spins
  up. Keep handlers small; avoid heavy top-level imports.
- **Timeouts.** Each platform has a max execution time (Vercel Hobby ~10s,
  Cloudflare Workers ~30s wall, Lambda configurable up to 15 min). Exa `/answer`
  can take longer than `/search`; set timeouts accordingly and surface `504` on
  upstream timeout.
- **CORS.** Browsers require `Access-Control-Allow-*` headers and a response to
  the `OPTIONS` preflight.

---

## 1. Vercel / Next.js Route Handler (App Router)

File: `app/api/exa/route.ts`

Set the secret in Vercel: **Project → Settings → Environment Variables →
`EXA_API_KEY`**. (Locally: put it in `.env.local`.)

```typescript
// app/api/exa/route.ts
// Next.js App Router Route Handler. Runs on the server; key stays secret.

const EXA_BASE_URL = "https://api.exa.ai";

// Edge runtime gives low cold-start latency. Use "nodejs" if you need Node APIs.
export const runtime = "edge";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*", // tighten to your domain in production
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...CORS_HEADERS },
  });
}

// Preflight.
export async function OPTIONS(): Promise<Response> {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function POST(req: Request): Promise<Response> {
  const apiKey = process.env.EXA_API_KEY;
  if (!apiKey) return json({ error: "Server misconfigured", tag: "NO_KEY" }, 500);

  let body: { action?: string; query?: string; numResults?: number };
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON body", tag: "INVALID_REQUEST_BODY" }, 400);
  }

  const action = body.action === "answer" ? "answer" : "search";
  if (typeof body.query !== "string" || !body.query.trim()) {
    return json({ error: "`query` is required", tag: "INVALID_REQUEST_BODY" }, 400);
  }

  const path = action === "answer" ? "/answer" : "/search";
  const payload =
    action === "answer"
      ? { query: body.query.trim(), text: true }
      : {
          query: body.query.trim(),
          type: "auto",
          numResults: Math.min(Math.max(Number(body.numResults) || 5, 1), 25),
          contents: { text: true, highlights: true },
        };

  // Timeout via AbortController (keep below the platform limit).
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9_000);

  try {
    const upstream = await fetch(`${EXA_BASE_URL}${path}`, {
      method: "POST",
      headers: { "x-api-key": apiKey, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const data = await upstream.json().catch(() => null);
    if (!upstream.ok) {
      return json(
        { error: data?.error ?? "Exa request failed", tag: data?.tag },
        upstream.status
      );
    }
    return json(data, 200);
  } catch (err) {
    const isAbort = err instanceof Error && err.name === "AbortError";
    return json(
      { error: isAbort ? "Upstream timeout" : "Upstream error", tag: "UPSTREAM_ERROR" },
      isAbort ? 504 : 502
    );
  } finally {
    clearTimeout(timer);
  }
}
```

Call it from the browser:

```javascript
const res = await fetch("/api/exa", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ action: "search", query: "exa api", numResults: 5 }),
});
console.log(await res.json());
```

---

## 2. Cloudflare Worker

File: `src/worker.js`. Set the secret with the Wrangler CLI:

```bash
npx wrangler secret put EXA_API_KEY
```

```javascript
// src/worker.js — Cloudflare Worker proxy for Exa.
const EXA_BASE_URL = "https://api.exa.ai";

const CORS = {
  "Access-Control-Allow-Origin": "*", // restrict in production
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...CORS },
  });
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS });
    }
    if (request.method !== "POST") {
      return json({ error: "Method not allowed" }, 405);
    }
    // Secrets are injected on `env`, not process.env, in Workers.
    const apiKey = env.EXA_API_KEY;
    if (!apiKey) return json({ error: "Server misconfigured", tag: "NO_KEY" }, 500);

    let body;
    try {
      body = await request.json();
    } catch {
      return json({ error: "Invalid JSON body", tag: "INVALID_REQUEST_BODY" }, 400);
    }
    if (typeof body.query !== "string" || !body.query.trim()) {
      return json({ error: "`query` is required", tag: "INVALID_REQUEST_BODY" }, 400);
    }

    const isAnswer = body.action === "answer";
    const path = isAnswer ? "/answer" : "/search";
    const payload = isAnswer
      ? { query: body.query.trim(), text: true }
      : {
          query: body.query.trim(),
          type: "auto",
          numResults: Math.min(Math.max(Number(body.numResults) || 5, 1), 25),
          contents: { text: true, highlights: true },
        };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25_000);
    try {
      const upstream = await fetch(`${EXA_BASE_URL}${path}`, {
        method: "POST",
        headers: { "x-api-key": apiKey, "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      const data = await upstream.json().catch(() => null);
      if (!upstream.ok) {
        return json({ error: data?.error ?? "Exa request failed", tag: data?.tag }, upstream.status);
      }
      return json(data, 200);
    } catch (err) {
      const isAbort = err.name === "AbortError";
      return json(
        { error: isAbort ? "Upstream timeout" : "Upstream error", tag: "UPSTREAM_ERROR" },
        isAbort ? 504 : 502
      );
    } finally {
      clearTimeout(timer);
    }
  },
};
```

Minimal `wrangler.toml`:

```toml
name = "exa-proxy"
main = "src/worker.js"
compatibility_date = "2024-09-01"
```

Deploy:

```bash
npx wrangler deploy
```

---

## 3. AWS Lambda (Node.js 18+ runtime)

File: `index.mjs`. Designed for an API Gateway **HTTP API** (payload v2) or a
Lambda Function URL. Set `EXA_API_KEY` as a Lambda environment variable (ideally
sourced from AWS Secrets Manager / SSM at deploy time).

```javascript
// index.mjs — AWS Lambda handler proxying Exa.
const EXA_BASE_URL = "https://api.exa.ai";

const CORS = {
  "Access-Control-Allow-Origin": "*", // restrict in production
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

function reply(statusCode, bodyObj) {
  return {
    statusCode,
    headers: { "Content-Type": "application/json", ...CORS },
    body: JSON.stringify(bodyObj),
  };
}

export const handler = async (event) => {
  const method = event?.requestContext?.http?.method ?? event?.httpMethod;

  // Preflight.
  if (method === "OPTIONS") {
    return { statusCode: 204, headers: CORS, body: "" };
  }
  if (method !== "POST") {
    return reply(405, { error: "Method not allowed" });
  }

  const apiKey = process.env.EXA_API_KEY;
  if (!apiKey) return reply(500, { error: "Server misconfigured", tag: "NO_KEY" });

  let body;
  try {
    body = JSON.parse(event.body ?? "{}");
  } catch {
    return reply(400, { error: "Invalid JSON body", tag: "INVALID_REQUEST_BODY" });
  }
  if (typeof body.query !== "string" || !body.query.trim()) {
    return reply(400, { error: "`query` is required", tag: "INVALID_REQUEST_BODY" });
  }

  const isAnswer = body.action === "answer";
  const path = isAnswer ? "/answer" : "/search";
  const payload = isAnswer
    ? { query: body.query.trim(), text: true }
    : {
        query: body.query.trim(),
        type: "auto",
        numResults: Math.min(Math.max(Number(body.numResults) || 5, 1), 25),
        contents: { text: true, highlights: true },
      };

  const controller = new AbortController();
  // Keep below the Lambda timeout you configured (e.g. 30s).
  const timer = setTimeout(() => controller.abort(), 25_000);

  try {
    const upstream = await fetch(`${EXA_BASE_URL}${path}`, {
      method: "POST",
      headers: { "x-api-key": apiKey, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const data = await upstream.json().catch(() => null);
    if (!upstream.ok) {
      return reply(upstream.status, {
        error: data?.error ?? "Exa request failed",
        tag: data?.tag,
      });
    }
    return reply(200, data);
  } catch (err) {
    const isAbort = err.name === "AbortError";
    return reply(isAbort ? 504 : 502, {
      error: isAbort ? "Upstream timeout" : "Upstream error",
      tag: "UPSTREAM_ERROR",
    });
  } finally {
    clearTimeout(timer);
  }
};
```

> The Lambda Node.js 18+ runtime includes global `fetch`. On older runtimes,
> bundle `node-fetch` or upgrade the runtime.

### Configure the Lambda timeout

Set the function timeout slightly **above** the in-code AbortController timeout so
your handler returns a clean `504` rather than the platform killing it:

```
In-code AbortController:  25s
Lambda function timeout:  30s
API Gateway timeout:      29s (HTTP API max)
```

---

## Platform comparison

| Concern        | Vercel / Next.js        | Cloudflare Worker        | AWS Lambda                  |
|----------------|-------------------------|--------------------------|-----------------------------|
| Secret source  | Env var (dashboard)     | `env.` (wrangler secret) | Env var / Secrets Manager   |
| Global `fetch` | Yes (edge & node)       | Yes                      | Yes (Node 18+)              |
| Cold start     | Low (edge)              | Very low                 | Moderate (provisioned opt.) |
| Max timeout    | Plan-dependent (~10s+)  | ~30s wall                | Up to 15 min                |

> Verification needed: exact platform timeout limits change over time — confirm
> with each provider's current docs and with https://docs.exa.ai for Exa-side
> latency expectations.
