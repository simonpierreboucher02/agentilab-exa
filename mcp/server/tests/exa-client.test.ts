/**
 * Unit tests for ExaClient.
 *
 * The global `fetch` is stubbed via vi.stubGlobal so no live network calls are
 * made. We verify response parsing, error mapping, retry-then-fail on 429,
 * timeout handling, and that the API key is sent as the x-api-key header but
 * never leaks into thrown error messages.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ExaClient } from "../src/exa-client.js";
import type { Config } from "../src/config.js";
import {
  ExaAuthError,
  ExaValidationError,
  ExaRateLimitError,
  ExaTimeoutError,
} from "../src/errors.js";

const API_KEY = "secret-test-key-do-not-leak";

function makeConfig(overrides: Partial<Config> = {}): Config {
  return {
    apiKey: API_KEY,
    baseUrl: "https://api.exa.ai",
    timeoutMs: 30000,
    maxRetries: 3,
    ...overrides,
  };
}

/** Build a Response-like object that ExaClient's `response.text()` can read. */
function jsonResponse(status: number, body: unknown): Response {
  const ok = status >= 200 && status < 300;
  return {
    ok,
    status,
    text: async () => JSON.stringify(body),
  } as unknown as Response;
}

const SEARCH_FIXTURE = {
  requestId: "req-search-1",
  resolvedSearchType: "neural",
  results: [
    {
      id: "https://example.com/a",
      title: "Result A",
      url: "https://example.com/a",
      publishedDate: "2026-01-01",
      author: "Author A",
      score: 0.95,
      text: "Body text A",
    },
  ],
  searchTime: 123.4,
  costDollars: { total: 0.005, search: { neural: 0.005 } },
};

const AUTH_ERROR_BODY = {
  requestId: "req-401",
  error: "Invalid API key",
  tag: "INVALID_API_KEY",
};

const VALIDATION_ERROR_BODY = {
  requestId: "req-400",
  error: 'Invalid request body | Validation error: Required at "query"',
  tag: "INVALID_REQUEST_BODY",
};

const RATE_LIMIT_BODY = {
  requestId: "req-429",
  error: "Rate limit exceeded",
  tag: "RATE_LIMIT",
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("ExaClient.search", () => {
  it("parses a successful search response including costDollars", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, SEARCH_FIXTURE));
    vi.stubGlobal("fetch", fetchMock);

    const client = new ExaClient(makeConfig());
    const res = await client.search({ query: "rag", type: "neural", numResults: 1 });

    expect(res.requestId).toBe("req-search-1");
    expect(res.resolvedSearchType).toBe("neural");
    expect(res.results).toHaveLength(1);
    expect(res.results[0].url).toBe("https://example.com/a");
    expect(res.results[0].score).toBe(0.95);
    expect(res.costDollars).toEqual({ total: 0.005, search: { neural: 0.005 } });

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("sends the x-api-key header and a JSON body", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, SEARCH_FIXTURE));
    vi.stubGlobal("fetch", fetchMock);

    const client = new ExaClient(makeConfig());
    await client.search({ query: "rag" });

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.exa.ai/search");
    expect(init.method).toBe("POST");
    const headers = init.headers as Record<string, string>;
    expect(headers["x-api-key"]).toBe(API_KEY);
    expect(headers["Content-Type"]).toBe("application/json");
    expect(JSON.parse(init.body as string)).toMatchObject({ query: "rag" });
  });
});

describe("ExaClient error mapping", () => {
  it("maps 401 to ExaAuthError and does not retry", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(401, AUTH_ERROR_BODY));
    vi.stubGlobal("fetch", fetchMock);

    const client = new ExaClient(makeConfig());

    await expect(client.search({ query: "x" })).rejects.toBeInstanceOf(ExaAuthError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("maps 400 to ExaValidationError and does not retry", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(400, VALIDATION_ERROR_BODY));
    vi.stubGlobal("fetch", fetchMock);

    const client = new ExaClient(makeConfig());

    await expect(client.search({ query: "" })).rejects.toBeInstanceOf(ExaValidationError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("retries on 429 and throws ExaRateLimitError after maxRetries", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(429, RATE_LIMIT_BODY));
    vi.stubGlobal("fetch", fetchMock);

    // maxRetries: 2 => 1 initial attempt + 2 retries = 3 total fetch calls.
    const client = new ExaClient(makeConfig({ maxRetries: 2 }));

    await expect(client.search({ query: "x" })).rejects.toBeInstanceOf(ExaRateLimitError);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});

describe("ExaClient timeout", () => {
  it("rejects with ExaTimeoutError when fetch never settles within the timeout", async () => {
    vi.useFakeTimers();

    // fetch that never resolves -> the timeout path must fire.
    const fetchMock = vi.fn(
      (_url: string, init: { signal?: AbortSignal }) =>
        new Promise<Response>((_, reject) => {
          init.signal?.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError"))
          );
        })
    );
    vi.stubGlobal("fetch", fetchMock);

    // No retries so the timeout error surfaces directly.
    const client = new ExaClient(makeConfig({ timeoutMs: 50, maxRetries: 0 }));

    const promise = client.search({ query: "x" });
    // Attach a rejection expectation before advancing timers.
    const assertion = expect(promise).rejects.toBeInstanceOf(ExaTimeoutError);

    await vi.advanceTimersByTimeAsync(60);
    await assertion;
  });
});

describe("ExaClient redaction", () => {
  it("never includes the API key in a thrown error message", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(401, AUTH_ERROR_BODY));
    vi.stubGlobal("fetch", fetchMock);

    const client = new ExaClient(makeConfig());

    let caught: unknown;
    try {
      await client.search({ query: "x" });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(ExaAuthError);
    const serialized = `${(caught as Error).message} ${JSON.stringify(
      (caught as Error).stack ?? ""
    )}`;
    expect(serialized).not.toContain(API_KEY);
  });
});
