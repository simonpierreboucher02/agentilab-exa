/**
 * Live integration test for the Exa MCP server.
 *
 * !!! THIS MAKES REAL, BILLED API CALLS !!!
 * Every successful Exa request returns a `costDollars` figure and is charged to
 * the API key in process.env.EXA_API_KEY. This script is intentionally EXCLUDED
 * from `npm test` (which runs vitest against mocked fetch) and is only run on
 * demand via `npm run test:live`. Keep request counts and numResults minimal.
 *
 * Behavior:
 *   - If EXA_API_KEY is unset, print a skip notice and exit 0.
 *   - Otherwise build loadConfig() + new ExaClient(cfg) and run cheap assertions
 *     through the tool handlers, plus a validation-error check and a bad-key
 *     check. Track pass/fail, print a summary, and exit 1 if anything failed.
 */

import { loadConfig } from "../src/config.js";
import { ExaClient } from "../src/exa-client.js";
import {
  handleSearch,
  handleGetContents,
  handleFindSimilar,
  handleAnswer,
} from "../src/tools.js";

type ToolResult = {
  content: Array<{ type: "text"; text: string }>;
  isError?: boolean;
};

let passed = 0;
let failed = 0;

function record(name: string, ok: boolean, detail?: string): void {
  if (ok) {
    passed += 1;
    console.log(`  PASS  ${name}`);
  } else {
    failed += 1;
    console.error(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

/** Parse the single text block of a tool result back into an object. */
function decode(res: ToolResult): unknown {
  const text = res.content?.[0]?.text ?? "";
  try {
    return JSON.parse(text);
  } catch {
    return { _raw: text };
  }
}

async function check(name: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
    record(name, true);
  } catch (err) {
    record(name, false, err instanceof Error ? err.message : String(err));
  }
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

async function main(): Promise<void> {
  if (!process.env.EXA_API_KEY || process.env.EXA_API_KEY.trim() === "") {
    console.log(
      "[live-integration] SKIPPED: EXA_API_KEY is not set. " +
        "Set it to run live, billed tests (see .env.example)."
    );
    process.exit(0);
  }

  console.log(
    "[live-integration] EXA_API_KEY detected. Running live tests — " +
      "these make REAL, BILLED requests (see costDollars in each response)."
  );

  const cfg = loadConfig();
  const client = new ExaClient(cfg);

  // 1. exa_search — keyword, single result.
  await check("exa_search returns results + costDollars", async () => {
    const res = (await handleSearch(client, {
      query: "model context protocol",
      type: "keyword",
      numResults: 1,
    })) as ToolResult;
    assert(!res.isError, `search returned isError: ${res.content?.[0]?.text}`);
    const body = decode(res) as { results?: unknown[]; costDollars?: unknown };
    assert(Array.isArray(body.results) && body.results.length > 0, "no results");
    assert(body.costDollars !== undefined, "missing costDollars");
  });

  // 2. exa_answer — short query.
  let citationUrl: string | undefined;
  await check("exa_answer returns answer string + citations", async () => {
    const res = (await handleAnswer(client, {
      query: "What is the Model Context Protocol?",
    })) as ToolResult;
    assert(!res.isError, `answer returned isError: ${res.content?.[0]?.text}`);
    const body = decode(res) as {
      answer?: unknown;
      citations?: Array<{ url?: string }>;
    };
    assert(typeof body.answer === "string" && body.answer.length > 0, "missing answer");
    assert(Array.isArray(body.citations), "missing citations");
    citationUrl = body.citations?.[0]?.url;
  });

  // 3. exa_get_contents — one URL (reuse a citation URL if available).
  await check("exa_get_contents returns text for a url", async () => {
    const url = citationUrl ?? "https://modelcontextprotocol.io";
    const res = (await handleGetContents(client, {
      urls: [url],
      text: true,
    })) as ToolResult;
    assert(!res.isError, `getContents returned isError: ${res.content?.[0]?.text}`);
    const body = decode(res) as { results?: Array<{ text?: string }> };
    assert(Array.isArray(body.results) && body.results.length > 0, "no results");
  });

  // 4. exa_find_similar — one URL, expect scored results.
  await check("exa_find_similar returns results with score", async () => {
    // Use a stable, well-indexed seed URL so findSimilar reliably returns
    // neighbours (citation URLs from /answer can be sparse or unindexed).
    const url = "https://en.wikipedia.org/wiki/Large_language_model";
    const res = (await handleFindSimilar(client, {
      url,
      numResults: 3,
    })) as ToolResult;
    assert(!res.isError, `findSimilar returned isError: ${res.content?.[0]?.text}`);
    const body = decode(res) as { results?: Array<{ score?: number }> };
    assert(Array.isArray(body.results) && body.results.length > 0, "no results");
    assert(typeof body.results[0].score === "number", "result missing score");
  });

  // 5. Validation error path — missing query must surface isError, no API call.
  await check("handleSearch surfaces validation error for missing query", async () => {
    const res = (await handleSearch(
      client,
      {} as unknown as { query: string }
    )) as ToolResult;
    assert(res.isError === true, "expected isError true for missing query");
  });

  // 6. Bad-key path — invalid key, no retries; must error and never echo the key.
  await check("bad API key yields isError with key redacted", async () => {
    const badClient = new ExaClient({
      ...cfg,
      apiKey: "invalid",
      maxRetries: 0,
    });
    const res = (await handleSearch(badClient, {
      query: "model context protocol",
      type: "keyword",
      numResults: 1,
    })) as ToolResult;
    assert(res.isError === true, "expected isError for invalid key");
    const text = res.content?.[0]?.text ?? "";
    assert(!text.includes("invalid"), "raw bad key leaked into error output");
  });

  console.log("");
  console.log(`[live-integration] Summary: ${passed} passed, ${failed} failed.`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error("[live-integration] Unexpected failure:", err);
  process.exit(1);
});
