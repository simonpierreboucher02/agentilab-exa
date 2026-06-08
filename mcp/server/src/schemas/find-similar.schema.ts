/**
 * Zod schema for the Exa `/findSimilar` endpoint input.
 */

import { z } from "zod";

export const findSimilarInputRawShape = {
  url: z
    .string()
    .url()
    .describe("The URL to find semantically similar pages to."),
  numResults: z
    .number()
    .int()
    .positive()
    // Verification needed: maximum value for numResults.
    .optional()
    .describe("Number of similar results to return (default 10)."),
  includeDomains: z
    .array(z.string())
    .optional()
    .describe("Only return results from these domains."),
  excludeDomains: z
    .array(z.string())
    .optional()
    .describe("Exclude results from these domains."),
  excludeSourceDomain: z
    .boolean()
    .optional()
    .describe("If true, exclude results from the same domain as the source URL."),
  startPublishedDate: z
    .string()
    .optional()
    .describe("Only include results published on/after this ISO 8601 date."),
  endPublishedDate: z
    .string()
    .optional()
    .describe("Only include results published on/before this ISO 8601 date."),
};

export const findSimilarInputSchema = z
  .object(findSimilarInputRawShape)
  .describe("Input parameters for finding pages similar to a given URL.");

export type FindSimilarInput = z.infer<typeof findSimilarInputSchema>;
