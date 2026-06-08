/**
 * Tool: exa_find_similar — find pages semantically similar to a URL.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ExaClient } from "../exa-client.js";
import { toToolError } from "../errors.js";
import { validateInput } from "../utils/validation.js";
import {
  findSimilarInputSchema,
  findSimilarInputRawShape,
} from "../schemas/find-similar.schema.js";

const TOOL_NAME = "exa_find_similar";

const DESCRIPTION =
  "Find web pages that are semantically similar to a given URL using Exa. " +
  "Useful for discovering related articles, competitors, or alternative " +
  "sources. Set 'excludeSourceDomain' to true to avoid results from the same " +
  "site, and use domain/date filters to narrow the results.";

/**
 * Handler usable directly in unit tests.
 */
export async function handleFindSimilar(client: ExaClient, args: unknown) {
  try {
    const input = validateInput(findSimilarInputSchema, args, TOOL_NAME);
    const result = await client.findSimilar(input);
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
    { description: DESCRIPTION, inputSchema: findSimilarInputRawShape },
    (args: unknown) => handleFindSimilar(client, args)
  );
}
