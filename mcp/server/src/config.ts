/**
 * Runtime configuration for the Exa MCP server.
 *
 * Environment variables are read ONLY in this module (loadConfig). All other
 * modules must receive configuration through the returned Config object.
 */

export type Config = {
  apiKey: string;
  baseUrl: string;
  timeoutMs: number;
  maxRetries: number;
};

const DEFAULT_BASE_URL = "https://api.exa.ai";
const DEFAULT_TIMEOUT_MS = 30000;
const DEFAULT_MAX_RETRIES = 3;

/**
 * Parse a non-negative integer environment variable, falling back to a default
 * when the variable is unset, empty, or not a valid number.
 */
function parseIntEnv(name: string, value: string | undefined, fallback: number): number {
  if (value === undefined || value.trim() === "") {
    return fallback;
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed < 0) {
    throw new Error(
      `Invalid value for ${name}: "${value}". Expected a non-negative integer.`
    );
  }
  return parsed;
}

/**
 * Load and validate configuration from the process environment.
 *
 * @throws Error if EXA_API_KEY is missing.
 */
export function loadConfig(): Config {
  const apiKey = process.env.EXA_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      "Missing required environment variable EXA_API_KEY. " +
        "Set it to your Exa API key (see .env.example)."
    );
  }

  const baseUrlRaw = process.env.EXA_API_BASE_URL?.trim();
  const baseUrl = baseUrlRaw && baseUrlRaw !== "" ? baseUrlRaw : DEFAULT_BASE_URL;

  const timeoutMs = parseIntEnv("EXA_TIMEOUT_MS", process.env.EXA_TIMEOUT_MS, DEFAULT_TIMEOUT_MS);
  const maxRetries = parseIntEnv("EXA_MAX_RETRIES", process.env.EXA_MAX_RETRIES, DEFAULT_MAX_RETRIES);

  return {
    apiKey,
    // Normalize: strip a single trailing slash so path joins are predictable.
    baseUrl: baseUrl.replace(/\/+$/, ""),
    timeoutMs,
    maxRetries,
  };
}
