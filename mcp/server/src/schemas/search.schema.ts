/**
 * Zod schema for the Exa `/search` endpoint input.
 *
 * Exports the schema, a raw shape (plain object of Zod fields) for use as a
 * `registerTool` inputSchema, and the inferred TypeScript type.
 */

import { z } from "zod";

/**
 * Per-result content options. Maps to the Exa `contents` object.
 */
const contentsOptionsRawShape = {
  text: z
    .boolean()
    .optional()
    .describe("Include cleaned full text of each result."),
  highlights: z
    .boolean()
    .optional()
    .describe("Include relevant highlighted snippets for each result."),
  summary: z
    .boolean()
    .optional()
    .describe("Include an LLM-generated summary of each result."),
  livecrawl: z
    .enum(["never", "fallback", "always", "auto"])
    .optional()
    .describe(
      "Live-crawl policy: 'never' (cache only), 'fallback' (crawl if cache missing), 'always', or 'auto'."
    ),
};

const contentsOptionsSchema = z
  .object(contentsOptionsRawShape)
  .describe("Options controlling which contents are returned for each result.");

export const searchInputRawShape = {
  query: z.string().min(1).describe("The search query string."),
  type: z
    .enum(["auto", "neural", "keyword", "fast"])
    .default("auto")
    .describe(
      "Search mode. 'auto' (default) lets Exa choose; 'neural' for semantic, 'keyword' for exact, 'fast' for low-latency."
    ),
  category: z
    .string()
    .optional()
    // Verification needed: exact list of supported categories (e.g. "company", "research paper", "news", "pdf", "github", "tweet").
    .describe(
      "Optional focus category for results, e.g. 'company', 'research paper', 'news', 'pdf', 'github', 'tweet'."
    ),
  numResults: z
    .number()
    .int()
    .positive()
    // Verification needed: maximum value for numResults.
    .optional()
    .describe("Number of results to return (default 10)."),
  includeDomains: z
    .array(z.string())
    .optional()
    .describe("Only return results from these domains."),
  excludeDomains: z
    .array(z.string())
    .optional()
    .describe("Exclude results from these domains."),
  startPublishedDate: z
    .string()
    .optional()
    .describe("Only include results published on/after this ISO 8601 date."),
  endPublishedDate: z
    .string()
    .optional()
    .describe("Only include results published on/before this ISO 8601 date."),
  includeText: z
    .array(z.string())
    .optional()
    // Verification needed: length limits and max count for includeText phrases.
    .describe("Only include results whose page text contains these phrases."),
  excludeText: z
    .array(z.string())
    .optional()
    // Verification needed: length limits and max count for excludeText phrases.
    .describe("Exclude results whose page text contains these phrases."),
  contents: contentsOptionsSchema
    .optional()
    .describe("Controls which contents (text/highlights/summary) are returned per result."),
};

export const searchInputSchema = z
  .object(searchInputRawShape)
  .describe("Input parameters for an Exa web search.");

export type SearchInput = z.infer<typeof searchInputSchema>;
