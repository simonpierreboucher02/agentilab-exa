// MCP SDK import paths may differ by @modelcontextprotocol/sdk version;
// adjust if your installed version differs.

/**
 * Assembles the MCP server and registers every Exa tool.
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import type { ExaClient } from "./exa-client.js";
import { register as registerSearch } from "./tools/exa-search.js";
import { register as registerGetContents } from "./tools/exa-get-contents.js";
import { register as registerFindSimilar } from "./tools/exa-find-similar.js";
import { register as registerAnswer } from "./tools/exa-answer.js";

/**
 * Create and configure the Exa MCP server.
 *
 * @param client connected ExaClient used by all tool handlers.
 */
export function createServer(client: ExaClient): McpServer {
  const server = new McpServer({
    name: "exa-mcp",
    version: "1.0.0",
  });

  registerSearch(server, client);
  registerGetContents(server, client);
  registerFindSimilar(server, client);
  registerAnswer(server, client);

  return server;
}
