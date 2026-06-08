/**
 * Input validation helper bridging Zod schemas and ExaValidationError.
 */

import type { ZodType } from "zod";
import { ExaValidationError } from "../errors.js";

/**
 * Validate `input` against `schema`, returning the parsed/typed value.
 *
 * On failure, throws an ExaValidationError with a readable message that lists
 * each offending field path and its issue.
 *
 * @param schema   Zod schema to validate against.
 * @param input    Raw, untrusted input.
 * @param toolName Name of the tool/operation (used in the error message).
 */
export function validateInput<T>(schema: ZodType<T>, input: unknown, toolName: string): T {
  const result = schema.safeParse(input);
  if (result.success) {
    return result.data;
  }

  const issues = result.error.issues.map((issue) => {
    const path = issue.path.length > 0 ? issue.path.join(".") : "(root)";
    return `  - ${path}: ${issue.message}`;
  });

  const message =
    `Invalid input for tool "${toolName}":\n` + issues.join("\n");

  throw new ExaValidationError(message, { details: { toolName, issues: result.error.issues } });
}
