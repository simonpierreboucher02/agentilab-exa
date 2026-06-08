/**
 * Thin HTTP client for the Exa API.
 *
 * Each public method POSTs to a single Exa endpoint, applying a per-request
 * timeout and retry policy (retry on 429/5xx/timeout, never on 401/400).
 *
 * Verification needed: exact response shapes are typed loosely (unknown-ish)
 * because Exa may add/rename fields; tools/schemas validate the parts they use.
 */

import type { Config } from "./config.js";
import { ExaError, ExaServerError, ExaRateLimitError, ExaTimeoutError, mapHttpError } from "./errors.js";
import { logger } from "./logger.js";
import { withTimeout } from "./utils/timeout.js";
import { withRetry } from "./utils/retry.js";

// ---------------------------------------------------------------------------
// Request/response parameter types (mirror the verified Exa API surface).
// ---------------------------------------------------------------------------

export interface ContentsOptions {
  text?: boolean | Record<string, unknown>;
  highlights?: boolean | Record<string, unknown>;
  summary?: boolean | Record<string, unknown>;
  livecrawl?: string;
}

export interface SearchParams {
  query: string;
  type?: "auto" | "neural" | "keyword" | "fast";
  category?: string;
  numResults?: number;
  includeDomains?: string[];
  excludeDomains?: string[];
  startPublishedDate?: string;
  endPublishedDate?: string;
  includeText?: string[];
  excludeText?: string[];
  contents?: ContentsOptions;
}

export interface ContentsParams {
  urls: string[];
  text?: boolean | Record<string, unknown>;
  highlights?: boolean | Record<string, unknown>;
  summary?: boolean | Record<string, unknown>;
  livecrawl?: string;
}

export interface FindSimilarParams {
  url: string;
  numResults?: number;
  includeDomains?: string[];
  excludeDomains?: string[];
  excludeSourceDomain?: boolean;
  contents?: ContentsOptions;
}

export interface AnswerParams {
  query: string;
  text?: boolean;
  stream?: boolean;
}

export interface ExaResult {
  id: string;
  title?: string | null;
  url: string;
  publishedDate?: string | null;
  author?: string | null;
  score?: number;
  text?: string;
  highlights?: string[];
  summary?: string;
  image?: string;
  favicon?: string;
}

export interface SearchResponse {
  requestId: string;
  resolvedSearchType?: string;
  results: ExaResult[];
  searchTime?: number;
  costDollars?: unknown;
}

export interface ContentsResponse {
  requestId: string;
  results: ExaResult[];
  costDollars?: unknown;
}

export interface FindSimilarResponse {
  requestId: string;
  results: ExaResult[];
  searchTime?: number;
  costDollars?: unknown;
}

export interface AnswerCitation {
  id: string;
  title?: string | null;
  url: string;
  text?: string;
}

export interface AnswerResponse {
  requestId: string;
  answer: string;
  citations: AnswerCitation[];
  costDollars?: unknown;
}

export class ExaClient {
  private readonly cfg: Config;

  constructor(cfg: Config) {
    this.cfg = cfg;
  }

  search(params: SearchParams): Promise<SearchResponse> {
    return this.post<SearchResponse>("/search", params);
  }

  getContents(params: ContentsParams): Promise<ContentsResponse> {
    return this.post<ContentsResponse>("/contents", params);
  }

  findSimilar(params: FindSimilarParams): Promise<FindSimilarResponse> {
    return this.post<FindSimilarResponse>("/findSimilar", params);
  }

  answer(params: AnswerParams): Promise<AnswerResponse> {
    // Verification needed: stream:true returns SSE, not JSON. This client
    // assumes non-streaming JSON, so force stream off.
    return this.post<AnswerResponse>("/answer", { ...params, stream: false });
  }

  /**
   * Shared POST helper: timeout-wrapped fetch + retry, JSON parse, error map.
   */
  private async post<T>(path: string, body: unknown): Promise<T> {
    const url = `${this.cfg.baseUrl}${path}`;
    const label = `exa POST ${path}`;

    const execute = async (): Promise<T> => {
      const response = await withTimeout(label, this.cfg.timeoutMs, (signal) =>
        fetch(url, {
          method: "POST",
          headers: {
            "x-api-key": this.cfg.apiKey,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify(body),
          signal,
        })
      );

      const rawText = await response.text();
      let parsed: unknown = undefined;
      if (rawText.length > 0) {
        try {
          parsed = JSON.parse(rawText);
        } catch {
          parsed = { error: rawText };
        }
      }

      if (!response.ok) {
        const err = mapHttpError(response.status, parsed);
        logger.warn("Exa API request failed", {
          path,
          status: response.status,
          code: err.code,
          tag: err.tag,
        });
        throw err;
      }

      logger.debug("Exa API request succeeded", { path, status: response.status });
      return parsed as T;
    };

    return withRetry(execute, {
      maxRetries: this.cfg.maxRetries,
      // Retry transient failures only.
      isRetryable: (err: unknown) =>
        err instanceof ExaRateLimitError ||
        err instanceof ExaServerError ||
        err instanceof ExaTimeoutError ||
        (err instanceof ExaError && err.status !== undefined && err.status >= 500),
    });
  }
}
