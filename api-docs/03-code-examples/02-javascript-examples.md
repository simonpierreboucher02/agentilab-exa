# JavaScript Examples — Exa API

Complete Node.js examples using the built-in `fetch` (Node 18+), plus the official
`exa-js` SDK. Every example reads the key from `process.env.EXA_API_KEY`, handles
errors (`{ error, tag }`), retries on `429`/`5xx` with backoff, and applies a
request timeout via `AbortController`.

> **Requirements:** Node.js 18 or newer (global `fetch` and `AbortController`).
> Check with `node --version`.

## 1. A reusable, robust Exa client (native `fetch`)

Save as `exa-client.mjs`:

```javascript
// exa-client.mjs
// A dependency-free Exa API client for Node.js 18+.

const EXA_BASE_URL = "https://api.exa.ai";

// Read the key once at module load. Fail fast if it's missing.
const EXA_API_KEY = process.env.EXA_API_KEY;
if (!EXA_API_KEY) {
  throw new Error(
    "Missing EXA_API_KEY environment variable. " +
      "Set it with: export EXA_API_KEY=your-key"
  );
}

// A typed-ish error so callers can branch on Exa's `tag`.
export class ExaError extends Error {
  constructor(message, { status, tag, body } = {}) {
    super(message);
    this.name = "ExaError";
    this.status = status; // HTTP status code
    this.tag = tag;       // e.g. INVALID_API_KEY, INVALID_REQUEST_BODY
    this.body = body;     // full parsed response body, when available
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Low-level POST helper with timeout + retry/backoff.
 *
 * @param {string} path        e.g. "/search"
 * @param {object} payload     request body (will be JSON-stringified)
 * @param {object} [options]
 * @param {number} [options.timeoutMs=30000]
 * @param {number} [options.maxRetries=4]
 * @returns {Promise<object>}  parsed JSON response
 */
export async function exaPost(path, payload, options = {}) {
  const { timeoutMs = 30000, maxRetries = 4 } = options;
  let attempt = 0;
  let delay = 500; // initial backoff in ms

  while (true) {
    attempt += 1;

    // Per-attempt timeout using AbortController.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    let response;
    try {
      response = await fetch(`${EXA_BASE_URL}${path}`, {
        method: "POST",
        headers: {
          "x-api-key": EXA_API_KEY,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
    } catch (err) {
      clearTimeout(timer);
      // Network failure or timeout (AbortError). Retry if attempts remain.
      const isAbort = err.name === "AbortError";
      if (attempt <= maxRetries) {
        console.warn(
          `Request error (${isAbort ? "timeout" : err.message}). ` +
            `Retry ${attempt}/${maxRetries} in ${delay}ms...`
        );
        await sleep(delay);
        delay *= 2;
        continue;
      }
      throw new ExaError(
        isAbort ? `Request timed out after ${timeoutMs}ms` : err.message,
        { status: 0 }
      );
    } finally {
      clearTimeout(timer);
    }

    // Parse the body once (Exa returns JSON for both success and error).
    let body = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }

    if (response.ok) {
      return body;
    }

    // Retryable: 429 (rate limit) and 5xx (server errors).
    if ((response.status === 429 || response.status >= 500) && attempt <= maxRetries) {
      // Honor Retry-After header if present.
      const retryAfter = Number(response.headers.get("retry-after"));
      const wait = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : delay;
      console.warn(
        `HTTP ${response.status}. Retry ${attempt}/${maxRetries} in ${wait}ms...`
      );
      await sleep(wait);
      delay *= 2;
      continue;
    }

    // Non-retryable, or out of retries: throw with Exa's error fields.
    throw new ExaError(
      body?.error || `Exa request failed with HTTP ${response.status}`,
      { status: response.status, tag: body?.tag, body }
    );
  }
}
```

### High-level helpers

Append to `exa-client.mjs`:

```javascript
/** Search the web. */
export function search(query, opts = {}) {
  const {
    type = "auto",
    numResults = 5,
    contents = { text: true, highlights: true },
    ...rest
  } = opts;
  return exaPost("/search", { query, type, numResults, contents, ...rest });
}

/** Get a synthesized answer with citations. */
export function answer(query, opts = {}) {
  const { text = true, ...rest } = opts;
  return exaPost("/answer", { query, text, ...rest });
}

/** Fetch parsed contents for known URLs. */
export function getContents(urls, opts = {}) {
  const { text = true, ...rest } = opts;
  return exaPost("/contents", { urls, text, ...rest });
}

/** Find pages similar to a URL. */
export function findSimilar(url, opts = {}) {
  const { numResults = 5, ...rest } = opts;
  return exaPost("/findSimilar", { url, numResults, ...rest });
}
```

## 2. Using the client

Save as `run.mjs`:

```javascript
// run.mjs
import { search, answer, getContents, findSimilar, ExaError } from "./exa-client.mjs";

async function main() {
  try {
    // --- Search ---
    const searchRes = await search("best practices for prompt engineering", {
      type: "auto",
      numResults: 5,
    });
    console.log(`Resolved search type: ${searchRes.resolvedSearchType}`);
    console.log(`Cost: $${searchRes.costDollars?.total ?? searchRes.costDollars ?? "?"}`);
    for (const r of searchRes.results) {
      console.log(`- ${r.title}\n  ${r.url}`);
    }

    // --- Answer (with citations) ---
    const ans = await answer("What is Exa and how does neural search work?");
    console.log("\nANSWER:\n", ans.answer);
    console.log("\nCITATIONS:");
    for (const c of ans.citations ?? []) {
      console.log(`- ${c.title}: ${c.url}`);
    }

    // --- Contents ---
    const contents = await getContents(["https://exa.ai"]);
    console.log("\nFirst 200 chars of exa.ai:\n", contents.results[0]?.text?.slice(0, 200));

    // --- Find similar ---
    const similar = await findSimilar("https://arxiv.org/abs/1706.03762", { numResults: 3 });
    console.log("\nSimilar pages:");
    for (const r of similar.results) console.log(`- ${r.score?.toFixed(3)} ${r.url}`);
  } catch (err) {
    if (err instanceof ExaError) {
      // Branch on Exa's machine-readable tag.
      switch (err.tag) {
        case "INVALID_API_KEY":
          console.error("Your EXA_API_KEY is invalid. Check the Exa dashboard.");
          break;
        case "INVALID_REQUEST_BODY":
          console.error("Bad request:", err.message);
          break;
        default:
          console.error(`Exa error (HTTP ${err.status}):`, err.message);
      }
      process.exitCode = 1;
    } else {
      console.error("Unexpected error:", err);
      process.exitCode = 1;
    }
  }
}

main();
```

Run it:

```bash
export EXA_API_KEY="your-key"
node run.mjs
```

## 3. Demonstrating error cases

```javascript
// errors.mjs — shows what 401 and 400 look like.
import { ExaError } from "./exa-client.mjs";

const BASE = "https://api.exa.ai";

// 401: wrong key.
async function show401() {
  const res = await fetch(`${BASE}/search`, {
    method: "POST",
    headers: { "x-api-key": "wrong-key", "Content-Type": "application/json" },
    body: JSON.stringify({ query: "x", type: "auto", numResults: 1 }),
  });
  console.log("401 status:", res.status, "body:", await res.json());
  // -> { error: "Invalid API key", tag: "INVALID_API_KEY" }
}

// 400: missing query.
async function show400() {
  const res = await fetch(`${BASE}/search`, {
    method: "POST",
    headers: {
      "x-api-key": process.env.EXA_API_KEY ?? "",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ type: "auto", numResults: 1 }),
  });
  console.log("400 status:", res.status, "body:", await res.json());
  // -> { error: "Validation error: ...", tag: "INVALID_REQUEST_BODY" }
}

await show401();
await show400();
```

## 4. Using the official `exa-js` SDK

The SDK handles auth and JSON for you; you still control timeouts/retries at the
call site if you wrap it.

```bash
npm install exa-js
```

```javascript
// sdk.mjs
import Exa from "exa-js";

const exa = new Exa(process.env.EXA_API_KEY);

async function main() {
  // Search + contents in one call.
  const results = await exa.searchAndContents("AI agent frameworks 2025", {
    type: "auto",
    numResults: 5,
    text: true,
    highlights: true,
  });
  for (const r of results.results) {
    console.log(`- ${r.title}\n  ${r.url}`);
  }

  // Answer with citations.
  const ans = await exa.answer("What is Exa?", { text: true });
  console.log("\nAnswer:", ans.answer);
  for (const c of ans.citations ?? []) console.log("Cite:", c.url);

  // Contents for known URLs.
  const contents = await exa.getContents(["https://exa.ai"], { text: true });
  console.log("\nContent length:", contents.results[0]?.text?.length);

  // Find similar.
  const similar = await exa.findSimilar("https://exa.ai", { numResults: 3 });
  console.log("\nSimilar:", similar.results.map((r) => r.url));
}

main().catch((err) => {
  console.error("SDK error:", err?.message ?? err);
  process.exit(1);
});
```

Run with:

```bash
node sdk.mjs
```

> The SDK throws on HTTP errors; wrap calls in `try/catch` and inspect the error
> message for the `tag`. For full type definitions see the TypeScript page.
