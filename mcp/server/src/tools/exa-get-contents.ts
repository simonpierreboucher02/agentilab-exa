/**
 * Tool: exa_get_contents — fetch cleaned contents for known URLs.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ExaClient } from "../exa-client.js";
import { toToolError } from "../errors.js";
import { validateInput } from "../utils/validation.js";
import { contentsInputSchema, contentsInputRawShape } from "../schemas/contents.schema.js";

const TOOL_NAME = "exa_get_contents";

const DESCRIPTION =
  "Fetch clean, readable contents for one or more known URLs using Exa. " +
  "Returns the requested artifacts per URL: full text, relevant highlights, " +
  "and/or an LLM summary. Use the 'livecrawl' option to control whether Exa " +
  "serves cached content or crawls the page live. Prefer this over scraping " +
  "when you already have the URLs you care about.";

/**
 * Handler usable directly in unit tests.
 */
export async function handleGetContents(client: ExaClient, args: unknown) {
  try {
    const input = validateInput(contentsInputSchema, args, TOOL_NAME);
    const result = await client.getContents(input);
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
    { description: DESCRIPTION, inputSchema: contentsInputRawShape },
    (args: unknown) => handleGetContents(client, args)
  );
}
