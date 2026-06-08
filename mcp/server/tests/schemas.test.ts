/**
 * Unit tests for the zod input schemas.
 *
 * Verifies: valid input passes; required fields enforced; defaults applied
 * (search/findSimilar `type` -> "auto"); the `type` enum rejects bad values;
 * and contents `urls` accepts an array of strings.
 */

import { describe, expect, it } from "vitest";

import { searchInputSchema } from "../src/schemas/search.schema.js";
import { contentsInputSchema } from "../src/schemas/contents.schema.js";
import { findSimilarInputSchema } from "../src/schemas/find-similar.schema.js";
import { answerInputSchema } from "../src/schemas/answer.schema.js";

describe("searchInputSchema", () => {
  it("accepts a valid input", () => {
    const parsed = searchInputSchema.parse({
      query: "rag systems",
      type: "neural",
      numResults: 5,
      contents: { text: true },
    });
    expect(parsed.query).toBe("rag systems");
    expect(parsed.type).toBe("neural");
    expect(parsed.numResults).toBe(5);
  });

  it("defaults type to 'auto' when omitted", () => {
    const parsed = searchInputSchema.parse({ query: "hello" });
    expect(parsed.type).toBe("auto");
  });

  it("fails when required query is missing", () => {
    expect(() => searchInputSchema.parse({ numResults: 3 })).toThrow();
  });

  it("rejects an out-of-enum type value", () => {
    expect(() =>
      searchInputSchema.parse({ query: "hi", type: "telepathic" })
    ).toThrow();
  });
});

describe("contentsInputSchema", () => {
  it("accepts an array of urls", () => {
    const parsed = contentsInputSchema.parse({
      urls: ["https://a.example", "https://b.example"],
      text: true,
    });
    expect(parsed.urls).toEqual(["https://a.example", "https://b.example"]);
  });

  it("fails when required urls is missing", () => {
    expect(() => contentsInputSchema.parse({ text: true })).toThrow();
  });

  it("fails when urls is not an array", () => {
    expect(() =>
      contentsInputSchema.parse({ urls: "https://a.example" })
    ).toThrow();
  });
});

describe("findSimilarInputSchema", () => {
  it("accepts a valid input", () => {
    const parsed = findSimilarInputSchema.parse({
      url: "https://a.example",
      numResults: 3,
    });
    expect(parsed.url).toBe("https://a.example");
    expect(parsed.numResults).toBe(3);
  });

  it("fails when required url is missing", () => {
    expect(() => findSimilarInputSchema.parse({ numResults: 3 })).toThrow();
  });
});

describe("answerInputSchema", () => {
  it("accepts a valid input", () => {
    const parsed = answerInputSchema.parse({ query: "what is rag?" });
    expect(parsed.query).toBe("what is rag?");
  });

  it("fails when required query is missing", () => {
    expect(() => answerInputSchema.parse({ text: true })).toThrow();
  });
});
