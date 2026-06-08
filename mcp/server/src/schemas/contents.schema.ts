/**
 * Zod schema for the Exa `/contents` endpoint input.
 */

import { z } from "zod";

export const contentsInputRawShape = {
  urls: z
    .array(z.string().url())
    .min(1)
    .describe("One or more URLs to fetch contents for."),
  text: z
    .boolean()
    .optional()
    .describe("Include cleaned full text for each URL."),
  highlights: z
    .boolean()
    .optional()
    .describe("Include relevant highlighted snippets for each URL."),
  summary: z
    .boolean()
    .optional()
    .describe("Include an LLM-generated summary for each URL."),
  livecrawl: z
    .enum(["never", "fallback", "always", "auto"])
    .optional()
    .describe(
      "Live-crawl policy: 'never' (cache only), 'fallback' (crawl if cache missing), 'always', or 'auto'."
    ),
};

export const contentsInputSchema = z
  .object(contentsInputRawShape)
  .describe("Input parameters for fetching contents of known URLs from Exa.");

export type ContentsInput = z.infer<typeof contentsInputSchema>;
