/**
 * Tools barrel.
 *
 * - The `handle*` functions are the pure tool handlers, exported primarily for
 *   unit testing (they take an ExaClient + raw args and return an MCP result).
 * - The `register*` functions are used during server assembly to wire each tool
 *   into an McpServer instance.
 */

export { handleSearch, register as registerSearch } from "./tools/exa-search.js";
export { handleGetContents, register as registerGetContents } from "./tools/exa-get-contents.js";
export { handleFindSimilar, register as registerFindSimilar } from "./tools/exa-find-similar.js";
export { handleAnswer, register as registerAnswer } from "./tools/exa-answer.js";
