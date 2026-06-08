#!/usr/bin/env node
// MCP SDK import paths may differ by @modelcontextprotocol/sdk version;
// adjust if your installed version differs.

/**
 * Entry point for the Exa MCP server.
 *
 * Wires configuration, the Exa HTTP client, the MCP server, and the stdio
 * transport. All diagnostics go to stderr; stdout is the MCP protocol channel.
 */

import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import { loadConfig } from "./config.js";
import { ExaClient } from "./exa-client.js";
import { createServer } from "./server.js";
import { logger } from "./logger.js";

async function main(): Promise<void> {
  const cfg = loadConfig();
  const client = new ExaClient(cfg);
  const server = createServer(client);

  const transport = new StdioServerTransport();
  await server.connect(transport);

  logger.info("server started", { baseUrl: cfg.baseUrl, transport: "stdio" });
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  logger.error("Fatal error during startup", { error: message });
  process.exit(1);
});
