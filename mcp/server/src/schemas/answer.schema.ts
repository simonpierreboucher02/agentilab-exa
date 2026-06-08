/**
 * Zod schema for the Exa `/answer` endpoint input.
 */

import { z } from "zod";

export const answerInputRawShape = {
  query: z
    .string()
    .min(1)
    .describe("The question to answer using Exa's search-grounded LLM."),
  text: z
    .boolean()
    .optional()
    .describe("If true, include the full source text of cited results."),
  stream: z
    .boolean()
    .optional()
    .describe("If true, stream the answer (default false). Non-streaming is recommended for tools."),
};

export const answerInputSchema = z
  .object(answerInputRawShape)
  .describe("Input parameters for an Exa answer (LLM response with citations).");

export type AnswerInput = z.infer<typeof answerInputSchema>;
