# Node.js + Express Backend Proxy — Exa API

A complete Express server that proxies Exa. **Your `EXA_API_KEY` stays on the
server** — clients never see it. The server validates input, rate-limits callers,
caches identical requests in memory, and returns clean JSON.

## Why a proxy?

- **Secret safety.** The API key lives only in the server environment.
- **Control.** You enforce input validation, quotas, and per-IP rate limits.
- **Cost.** Caching avoids paying Exa twice for identical queries.

## Project layout

```
exa-backend/
├── package.json
├── .env            # EXA_API_KEY=... (never commit this)
└── server.mjs
```

## `package.json`

```json
{
  "name": "exa-backend",
  "version": "1.0.0",
  "type": "module",
  "scripts": {
    "start": "node server.mjs",
    "dev": "node --watch server.mjs"
  },
  "dependencies": {
    "cors": "^2.8.5",
    "dotenv": "^16.4.5",
    "express": "^4.19.2",
    "express-rate-limit": "^7.4.0"
  }
}
```

Install:

```bash
npm install
```

## `.env`

```bash
EXA_API_KEY=your-exa-api-key-here
PORT=3000
# Comma-separated list of allowed browser origins for CORS.
ALLOWED_ORIGINS=http://localhost:5173,http://localhost:3000
```

## `server.mjs`

```javascript
// server.mjs — Express proxy for the Exa API.
import "dotenv/config";
import express from "express";
import cors from "cors";
import rateLimit from "express-rate-limit";

const EXA_BASE_URL = "https://api.exa.ai";
const EXA_API_KEY = process.env.EXA_API_KEY;
const PORT = Number(process.env.PORT) || 3000;
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

if (!EXA_API_KEY) {
  console.error("FATAL: EXA_API_KEY is not set. Add it to .env.");
  process.exit(1);
}

const app = express();
app.use(express.json({ limit: "32kb" })); // cap body size

// CORS: only allow the origins you trust.
app.use(
  cors({
    origin: ALLOWED_ORIGINS.length ? ALLOWED_ORIGINS : false,
    methods: ["POST"],
  })
);

// Rate limit: 30 requests / minute / IP.
app.use(
  rateLimit({
    windowMs: 60_000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many requests, slow down.", tag: "RATE_LIMITED" },
  })
);

// --- Tiny in-memory TTL cache -------------------------------------------------
const cache = new Map(); // key -> { value, expires }
const CACHE_TTL_MS = 5 * 60_000; // 5 minutes

function cacheGet(key) {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expires) {
    cache.delete(key);
    return null;
  }
  return hit.value;
}

function cacheSet(key, value) {
  cache.set(key, { value, expires: Date.now() + CACHE_TTL_MS });
  // Bound the cache size.
  if (cache.size > 1000) {
    const oldest = cache.keys().next().value;
    cache.delete(oldest);
  }
}

// --- Shared call to Exa with timeout -----------------------------------------
async function callExa(path, payload, timeoutMs = 30_000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(`${EXA_BASE_URL}${path}`, {
      method: "POST",
      headers: {
        "x-api-key": EXA_API_KEY,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    let body = null;
    try {
      body = await resp.json();
    } catch {
      body = null;
    }
    return { ok: resp.ok, status: resp.status, body };
  } finally {
    clearTimeout(timer);
  }
}

// --- Routes -------------------------------------------------------------------

// Health check.
app.get("/health", (_req, res) => res.json({ status: "ok" }));

/**
 * POST /api/search
 * Body: { query: string, type?, numResults?, contents? }
 */
app.post("/api/search", async (req, res) => {
  const { query, type = "auto", numResults = 5, contents } = req.body ?? {};

  // Validate.
  if (typeof query !== "string" || query.trim().length === 0) {
    return res.status(400).json({ error: "`query` is required", tag: "INVALID_REQUEST_BODY" });
  }
  const n = Number(numResults);
  if (!Number.isInteger(n) || n < 1 || n > 25) {
    return res.status(400).json({ error: "`numResults` must be 1-25", tag: "INVALID_REQUEST_BODY" });
  }
  if (!["auto", "neural", "keyword"].includes(type)) {
    return res.status(400).json({ error: "`type` must be auto|neural|keyword", tag: "INVALID_REQUEST_BODY" });
  }

  const payload = {
    query: query.trim(),
    type,
    numResults: n,
    contents: contents ?? { text: true, highlights: true },
  };

  const cacheKey = `search:${JSON.stringify(payload)}`;
  const cached = cacheGet(cacheKey);
  if (cached) return res.json({ ...cached, cached: true });

  try {
    const { ok, status, body } = await callExa("/search", payload);
    if (!ok) {
      return res.status(status).json({
        error: body?.error ?? "Exa search failed",
        tag: body?.tag,
      });
    }
    // Return a trimmed, client-friendly shape.
    const clean = {
      resolvedSearchType: body.resolvedSearchType,
      results: (body.results ?? []).map((r) => ({
        title: r.title,
        url: r.url,
        publishedDate: r.publishedDate,
        author: r.author,
        text: r.text,
        highlights: r.highlights,
        score: r.score,
      })),
      costDollars: body.costDollars,
    };
    cacheSet(cacheKey, clean);
    return res.json({ ...clean, cached: false });
  } catch (err) {
    const isAbort = err.name === "AbortError";
    return res.status(isAbort ? 504 : 502).json({
      error: isAbort ? "Upstream timeout" : "Upstream error",
      tag: "UPSTREAM_ERROR",
    });
  }
});

/**
 * POST /api/answer
 * Body: { query: string }
 */
app.post("/api/answer", async (req, res) => {
  const { query } = req.body ?? {};
  if (typeof query !== "string" || query.trim().length === 0) {
    return res.status(400).json({ error: "`query` is required", tag: "INVALID_REQUEST_BODY" });
  }

  const payload = { query: query.trim(), text: true };
  const cacheKey = `answer:${payload.query}`;
  const cached = cacheGet(cacheKey);
  if (cached) return res.json({ ...cached, cached: true });

  try {
    const { ok, status, body } = await callExa("/answer", payload, 60_000);
    if (!ok) {
      return res.status(status).json({
        error: body?.error ?? "Exa answer failed",
        tag: body?.tag,
      });
    }
    const clean = {
      answer: body.answer,
      citations: (body.citations ?? []).map((c) => ({
        title: c.title,
        url: c.url,
      })),
      costDollars: body.costDollars,
    };
    cacheSet(cacheKey, clean);
    return res.json({ ...clean, cached: false });
  } catch (err) {
    const isAbort = err.name === "AbortError";
    return res.status(isAbort ? 504 : 502).json({
      error: isAbort ? "Upstream timeout" : "Upstream error",
      tag: "UPSTREAM_ERROR",
    });
  }
});

// 404 fallback.
app.use((_req, res) => res.status(404).json({ error: "Not found" }));

app.listen(PORT, () => {
  console.log(`Exa proxy listening on http://localhost:${PORT}`);
});
```

## Run it

```bash
npm install
npm start
```

## Test it

```bash
# Search
curl -s -X POST http://localhost:3000/api/search \
  -H "Content-Type: application/json" \
  -d '{"query":"exa api","numResults":3}' | jq '.results[].url'

# Answer
curl -s -X POST http://localhost:3000/api/answer \
  -H "Content-Type: application/json" \
  -d '{"query":"What is Exa?"}' | jq '.answer'

# Validation error (no query)
curl -s -X POST http://localhost:3000/api/search \
  -H "Content-Type: application/json" -d '{}' | jq '.'
```

## Production notes

- Replace the in-memory cache and rate limiter with Redis if you run multiple
  instances (in-memory state is per-process).
- Put the server behind HTTPS (a reverse proxy or platform TLS).
- Never log the `EXA_API_KEY`. Keep `.env` out of version control (`.gitignore`).
- Consider request-level auth (your own API keys / sessions) so only your app can
  call the proxy.
