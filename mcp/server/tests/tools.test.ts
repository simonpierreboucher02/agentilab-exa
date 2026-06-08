/**
 * Unit tests for the tool handlers.
 *
 * The ExaClient is mocked: handlers should validate args, call the appropriate
 * client method on success, and return { content: [{ type: "text", text }] }.
 * On invalid input the handler must surface a validation error via toToolError
 * (isError: true) WITHOUT calling the client, and must never leak the API key.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  handleSearch,
  handleGetContents,
  handleFindSimilar,
  handleAnswer,
} from "../src/tools.js";

const API_KEY = "secret-test-key-do-not-leak";

const SEARCH_RESPONSE = {
  requestId: "req-search",
  resolvedSearchType: "neural",
  results: [
    {
      id: "https://example.com/a",
      title: "A",
      url: "https://example.com/a",
      publishedDate: "2026-01-01",
      author: "Author",
      score: 0.9,
      text: "text",
    },
  ],
  searchTime: 100,
  costDollars: { total: 0.005, search: { neural: 0.005 } },
};

const CONTENTS_RESPONSE = {
  requestId: "req-contents",
  results: [{ id: "https://example.com/a", title: "A", url: "https://example.com/a", text: "text" }],
  costDollars: { total: 0.002 },
};

const FIND_SIMILAR_RESPONSE = {
  requestId: "req-similar",
  results: [{ id: "https://example.com/b", title: "B", url: "https://example.com/b", score: 0.8 }],
  searchTime: 90,
  costDollars: { total: 0.005 },
};

const ANSWER_RESPONSE = {
  requestId: "req-answer",
  answer: "An answer.",
  citations: [{ id: "https://example.com/a", title: "A", url: "https://example.com/a", text: "t" }],
  costDollars: { total: 0.01 },
};

/**
 * Build a mock ExaClient. The apiKey is stored only to assert it never leaks
 * into handler output; handlers should not read it directly.
 */
function makeMockClient() {
  return {
    apiKey: API_KEY,
    search: vi.fn().mockResolvedValue(SEARCH_RESPONSE),
    getContents: vi.fn().mockResolvedValue(CONTENTS_RESPONSE),
    findSimilar: vi.fn().mockResolvedValue(FIND_SIMILAR_RESPONSE),
    answer: vi.fn().mockResolvedValue(ANSWER_RESPONSE),
  };
}

let client: ReturnType<typeof makeMockClient>;

beforeEach(() => {
  client = makeMockClient();
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const asClient = () => client as any;

describe("handleSearch", () => {
  it("returns a text content block on success", async () => {
    const res = await handleSearch(asClient(), { query: "rag", type: "auto", numResults: 1 });

    expect(res.isError).toBeFalsy();
    expect(res.content[0].type).toBe("text");
    expect(client.search).toHaveBeenCalledTimes(1);
    expect(res.content[0].text).toContain("req-search");
  });

  it("surfaces a validation error (isError) without calling the client", async () => {
    const res = await handleSearch(asClient(), { numResults: 1 } as unknown as { query: string });

    expect(res.isError).toBe(true);
    expect(client.search).not.toHaveBeenCalled();
    expect(res.content[0].type).toBe("text");
  });
});

describe("handleGetContents", () => {
  it("returns a text content block on success", async () => {
    const res = await handleGetContents(asClient(), {
      urls: ["https://example.com/a"],
      text: true,
    });

    expect(res.isError).toBeFalsy();
    expect(client.getContents).toHaveBeenCalledTimes(1);
    expect(res.content[0].text).toContain("req-contents");
  });

  it("surfaces a validation error when urls is missing", async () => {
    const res = await handleGetContents(asClient(), {} as unknown as { urls: string[] });

    expect(res.isError).toBe(true);
    expect(client.getContents).not.toHaveBeenCalled();
  });
});

describe("handleFindSimilar", () => {
  it("returns a text content block on success", async () => {
    const res = await handleFindSimilar(asClient(), {
      url: "https://example.com/a",
      numResults: 1,
    });

    expect(res.isError).toBeFalsy();
    expect(client.findSimilar).toHaveBeenCalledTimes(1);
    expect(res.content[0].text).toContain("req-similar");
  });

  it("surfaces a validation error when url is missing", async () => {
    const res = await handleFindSimilar(asClient(), {} as unknown as { url: string });

    expect(res.isError).toBe(true);
    expect(client.findSimilar).not.toHaveBeenCalled();
  });
});

describe("handleAnswer", () => {
  it("returns a text content block on success", async () => {
    const res = await handleAnswer(asClient(), { query: "what is rag?" });

    expect(res.isError).toBeFalsy();
    expect(client.answer).toHaveBeenCalledTimes(1);
    expect(res.content[0].text).toContain("An answer.");
  });

  it("surfaces a validation error when query is missing", async () => {
    const res = await handleAnswer(asClient(), {} as unknown as { query: string });

    expect(res.isError).toBe(true);
    expect(client.answer).not.toHaveBeenCalled();
  });
});

describe("no API key leakage", () => {
  it("never emits the API key in any handler output", async () => {
    const results = await Promise.all([
      handleSearch(asClient(), { query: "rag" }),
      handleGetContents(asClient(), { urls: ["https://example.com/a"] }),
      handleFindSimilar(asClient(), { url: "https://example.com/a" }),
      handleAnswer(asClient(), { query: "what is rag?" }),
      // also an error path
      handleSearch(asClient(), {} as unknown as { query: string }),
    ]);

    for (const res of results) {
      const text = res.content.map((c) => c.text).join("\n");
      expect(text).not.toContain(API_KEY);
    }
  });
});
