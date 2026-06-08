/**
 * Secret redaction utilities.
 *
 * Used by the logger and error formatting so that API keys, bearer tokens, and
 * other credentials never leak into logs or tool error payloads.
 */

const REDACTED = "[REDACTED]";

/** Field names whose values should always be masked, regardless of content. */
const SENSITIVE_KEY_RE = /(api[-_]?key|x-api-key|authorization|token|secret|password)/i;

// Pattern fragments applied to free-form strings.
const PATTERNS: Array<{ re: RegExp; replace: string }> = [
  // Bearer tokens: "Bearer abc.def-123"
  { re: /\bBearer\s+[A-Za-z0-9._\-+/=]+/gi, replace: `Bearer ${REDACTED}` },
  // x-api-key / api_key / apikey style "key: value" or "key=value" assignments.
  {
    re: /\b(x-api-key|api[-_]?key)\b\s*[:=]\s*["']?[A-Za-z0-9._\-]+["']?/gi,
    replace: `$1: ${REDACTED}`,
  },
  // UUID-like identifiers (e.g. Exa keys are often UUID-shaped).
  {
    re: /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi,
    replace: REDACTED,
  },
];

/**
 * Mask secrets found inside a free-form string.
 */
export function redact(input: string): string {
  if (typeof input !== "string" || input.length === 0) {
    return input;
  }
  let out = input;
  for (const { re, replace } of PATTERNS) {
    out = out.replace(re, replace);
  }
  return out;
}

/**
 * Deep-clone `obj`, redacting:
 *  - every string value (free-form secrets via `redact`), and
 *  - any field whose key matches the sensitive-key pattern (masked wholesale).
 *
 * Circular references are replaced with the string "[Circular]".
 */
export function redactObject<T>(obj: T): T {
  return cloneRedact(obj, new WeakSet<object>()) as T;
}

function cloneRedact(value: unknown, seen: WeakSet<object>): unknown {
  if (typeof value === "string") {
    return redact(value);
  }

  if (value === null || typeof value !== "object") {
    return value;
  }

  if (seen.has(value as object)) {
    return "[Circular]";
  }
  seen.add(value as object);

  if (Array.isArray(value)) {
    const arr = value.map((item) => cloneRedact(item, seen));
    seen.delete(value as object);
    return arr;
  }

  // Preserve a few well-known non-plain objects as readable values.
  if (value instanceof Date) {
    seen.delete(value as object);
    return value.toISOString();
  }
  if (value instanceof Error) {
    seen.delete(value as object);
    return { name: value.name, message: redact(value.message) };
  }

  const result: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEY_RE.test(key)) {
      result[key] = REDACTED;
    } else {
      result[key] = cloneRedact(val, seen);
    }
  }

  seen.delete(value as object);
  return result;
}
