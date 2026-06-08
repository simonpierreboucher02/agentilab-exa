/**
 * Error types for the Exa MCP server and helpers to map HTTP responses and
 * arbitrary throwables into MCP tool error payloads.
 */

import { redactObject } from "./utils/sanitize.js";

/**
 * Base error for all Exa-related failures.
 */
export class ExaError extends Error {
  status?: number;
  code: string;
  tag?: string;
  details?: unknown;

  constructor(
    message: string,
    options: { status?: number; code?: string; tag?: string; details?: unknown } = {}
  ) {
    super(message);
    this.name = new.target.name;
    this.status = options.status;
    this.code = options.code ?? "EXA_ERROR";
    this.tag = options.tag;
    this.details = options.details;
    // Restore prototype chain for instanceof across transpilation targets.
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/** 401 — invalid or missing API key. Never retried. */
export class ExaAuthError extends ExaError {
  constructor(message: string, options: { status?: number; tag?: string; details?: unknown } = {}) {
    super(message, { ...options, code: "EXA_AUTH_ERROR" });
  }
}

/** 400 — invalid request body / validation error. Never retried. */
export class ExaValidationError extends ExaError {
  constructor(message: string, options: { status?: number; tag?: string; details?: unknown } = {}) {
    super(message, { ...options, code: "EXA_VALIDATION_ERROR" });
  }
}

/** 429 — rate limited. Retryable. */
export class ExaRateLimitError extends ExaError {
  constructor(message: string, options: { status?: number; tag?: string; details?: unknown } = {}) {
    super(message, { ...options, code: "EXA_RATE_LIMIT_ERROR" });
  }
}

/** Request exceeded the configured timeout. Retryable. */
export class ExaTimeoutError extends ExaError {
  constructor(message: string, options: { details?: unknown } = {}) {
    super(message, { ...options, code: "EXA_TIMEOUT_ERROR" });
  }
}

/** 5xx — server-side failure. Retryable. */
export class ExaServerError extends ExaError {
  constructor(message: string, options: { status?: number; tag?: string; details?: unknown } = {}) {
    super(message, { ...options, code: "EXA_SERVER_ERROR" });
  }
}

/**
 * Best-effort extraction of a human-readable error message and tag from an
 * Exa error response body.
 */
function extractBody(body: unknown): { error?: string; tag?: string } {
  if (body && typeof body === "object") {
    const b = body as Record<string, unknown>;
    const error = typeof b.error === "string" ? b.error : undefined;
    const tag = typeof b.tag === "string" ? b.tag : undefined;
    return { error, tag };
  }
  return {};
}

/**
 * Map a non-2xx HTTP response to the appropriate ExaError subclass.
 *
 * Inspects the response body `tag` field first (INVALID_API_KEY,
 * INVALID_REQUEST_BODY), then falls back to status-code classification.
 */
export function mapHttpError(status: number, body: unknown): ExaError {
  const { error, tag } = extractBody(body);

  if (tag === "INVALID_API_KEY") {
    return new ExaAuthError(error ?? "Invalid API key", { status, tag, details: body });
  }
  if (tag === "INVALID_REQUEST_BODY") {
    return new ExaValidationError(error ?? "Invalid request body", { status, tag, details: body });
  }

  if (status === 401 || status === 403) {
    return new ExaAuthError(error ?? "Authentication failed", { status, tag, details: body });
  }
  if (status === 400 || status === 422) {
    return new ExaValidationError(error ?? "Invalid request", { status, tag, details: body });
  }
  if (status === 429) {
    return new ExaRateLimitError(error ?? "Rate limit exceeded", { status, tag, details: body });
  }
  if (status >= 500) {
    return new ExaServerError(error ?? `Exa server error (HTTP ${status})`, {
      status,
      tag,
      details: body,
    });
  }

  return new ExaError(error ?? `Unexpected Exa API error (HTTP ${status})`, {
    status,
    code: "EXA_HTTP_ERROR",
    tag,
    details: body,
  });
}

/**
 * Convert any thrown value into a redacted MCP tool error payload.
 *
 * The resulting `text` is safe to surface to clients and never contains the
 * API key (details are passed through redactObject).
 */
export function toToolError(err: unknown): {
  isError: true;
  content: Array<{ type: "text"; text: string }>;
} {
  let payload: Record<string, unknown>;

  if (err instanceof ExaError) {
    payload = {
      error: err.message,
      code: err.code,
      ...(err.status !== undefined ? { status: err.status } : {}),
      ...(err.tag !== undefined ? { tag: err.tag } : {}),
      ...(err.details !== undefined ? { details: err.details } : {}),
    };
  } else if (err instanceof Error) {
    payload = { error: err.message, code: "UNKNOWN_ERROR" };
  } else {
    payload = { error: "An unknown error occurred", code: "UNKNOWN_ERROR", details: err };
  }

  const redacted = redactObject(payload);

  return {
    isError: true,
    content: [
      {
        type: "text",
        text: JSON.stringify(redacted, null, 2),
      },
    ],
  };
}
