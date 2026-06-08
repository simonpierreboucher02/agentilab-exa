/**
 * Tool: exa_search — neural/keyword web search via Exa.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ExaClient } from "../exa-client.js";
import { toToolError } from "../errors.js";
import { validateInput } from "../utils/validation.js";
import { searchInputSchema, searchInputRawShape } from "../schemas/search.schema.js";

const TOOL_NAME = "exa_search";

const DESCRIPTION =
  "Search the web with Exa. Returns a ranked list of results with scores, " +
  "titles, URLs, and publish dates, plus optional cleaned text, highlights, " +
  "and summaries when requested via the 'contents' option. Leave 'type' as " +
  "'auto' (the default) to let Exa choose between neural and keyword search; " +
  "use 'neural' for semantic/conceptual queries, 'keyword' for exact matches, " +
  "and 'fast' for low-latency results. Supports domain and date filtering.";

/**
 * Handler usable directly in unit tests. Validates input, calls the client,
 * and returns an MCP tool result (success text or mapped error).
 */
export async function handleSearch(client: ExaClient, args: unknown) {
  try {
    const input = validateInput(searchInputSchema, args, TOOL_NAME);
    const result = await client.search(input);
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
    { description: DESCRIPTION, inputSchema: searchInputRawShape },
    (args: unknown) => handleSearch(client, args)
  );
}
