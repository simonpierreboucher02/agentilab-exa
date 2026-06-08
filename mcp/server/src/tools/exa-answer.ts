/**
 * Tool: exa_answer — search-grounded LLM answer with citations.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ExaClient } from "../exa-client.js";
import { toToolError } from "../errors.js";
import { validateInput } from "../utils/validation.js";
import { answerInputSchema, answerInputRawShape } from "../schemas/answer.schema.js";

const TOOL_NAME = "exa_answer";

const DESCRIPTION =
  "Get a direct, LLM-generated answer to a question, grounded in live web " +
  "search and returned with citations to the source results. Set 'text' to " +
  "true to include the full source text alongside each citation. Best for " +
  "factual questions where you want a synthesized answer plus references.";

/**
 * Handler usable directly in unit tests.
 */
export async function handleAnswer(client: ExaClient, args: unknown) {
  try {
    const input = validateInput(answerInputSchema, args, TOOL_NAME);
    const result = await client.answer(input);
    return {
      content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }],
    };
  } catch (err) {
    return toToolError(err);
  }
}

/**
 * Register this tool with an McpServer instance.
 */
export function register(server: McpServer, client: ExaClient): void {
  // registerTool signature may vary by SDK version; adjust if needed.
  server.registerTool(
    TOOL_NAME,
    { description: DESCRIPTION, inputSchema: answerInputRawShape },
    (args: unknown) => handleAnswer(client, args)
  );
}
