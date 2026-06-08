# TypeScript Examples — Exa API

A fully typed Exa client: request/response interfaces, a client class with
retry + timeout, typed error handling, and the official `exa-js` SDK with types.

> **Requirements:** TypeScript 5+, Node.js 18+. For a quick run use
> [`tsx`](https://github.com/privatenumber/tsx): `npx tsx file.ts`.

## 1. Type definitions

Save as `exa-types.ts`:

```typescript
// exa-types.ts — request and response shapes for the Exa API.

export type SearchType = "auto" | "neural" | "keyword";

/** Options controlling what content is returned with each result. */
export interface ContentsOptions {
  text?: boolean;
  highlights?: boolean;
  summary?: boolean;
}

/** POST /search request body. */
export interface SearchRequest {
  query: string;
  type?: SearchType;
  numResults?: number;
  category?: string;
  includeDomains?: string[];
  excludeDomains?: string[];
  startPublishedDate?: string; // ISO 8601
  endPublishedDate?: string; // ISO 8601
  contents?: ContentsOptions;
}

/** A single search/contents result. */
export interface ExaResult {
  id: string;
  title: string | null;
  url: string;
  publishedDate?: string | null;
  author?: string | null;
  text?: string;
  highlights?: string[];
  summary?: string;
  image?: string | null;
  favicon?: string | null;
  score?: number;
}

/** Cost breakdown returned by Exa (shape may vary; total is the useful field). */
export interface CostDollars {
  total: number;
  [key: string]: unknown;
}

/** POST /search response. */
export interface SearchResponse {
  requestId: string;
  resolvedSearchType: SearchType;
  results: ExaResult[];
  searchTime?: number;
  costDollars: CostDollars | number;
}

/** POST /contents request body. */
export interface ContentsRequest {
  urls: string[];
  text?: boolean;
  highlights?: boolean;
  summary?: boolean;
}

/** POST /contents response. */
export interface ContentsResponse {
  requestId: string;
  results: ExaResult[];
  costDollars: CostDollars | number;
}

/** POST /findSimilar request body. */
export interface FindSimilarRequest {
  url: string;
  numResults?: number;
  includeDomains?: string[];
  excludeDomains?: string[];
}

/** POST /findSimilar response. */
export interface FindSimilarResponse {
  requestId: string;
  results: ExaResult[];
  searchTime?: number;
  costDollars: CostDollars | number;
}

/** A citation backing an answer. */
export interface Citation {
  id: string;
  title: string | null;
  url: string;
  publishedDate?: string | null;
  author?: string | null;
  text?: string;
}

/** POST /answer request body. */
export interface AnswerRequest {
  query: string;
  text?: boolean;
}

/** POST /answer response. */
export interface AnswerResponse {
  requestId: string;
  answer: string;
  citations: Citation[];
  costDollars: CostDollars | number;
}

/** Error envelope returned by Exa for 4xx/5xx. */
export interface ExaErrorBody {
  error: string;
  tag?: string;
}
```

## 2. A typed client class

Save as `exa-client.ts`:

```typescript
// exa-client.ts
import type {
  AnswerRequest,
  AnswerResponse,
  ContentsRequest,
  ContentsResponse,
  ExaErrorBody,
  FindSimilarRequest,
  FindSimilarResponse,
  SearchRequest,
  SearchResponse,
} from "./exa-types.js";

const EXA_BASE_URL = "https://api.exa.ai";

/** Typed error carrying Exa's HTTP status and machine-readable tag. */
export class ExaError extends Error {
  readonly status: number;
  readonly tag?: string;
  readonly body?: ExaErrorBody | null;

  constructor(
    message: string,
    opts: { status: number; tag?: string; body?: ExaErrorBody | null }
  ) {
    super(message);
    this.name = "ExaError";
    this.status = opts.status;
    this.tag = opts.tag;
    this.body = opts.body;
  }
}

export interface ExaClientOptions {
  apiKey?: string;
  baseUrl?: string;
  timeoutMs?: number;
  maxRetries?: number;
}

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

export class ExaClient {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;

  constructor(options: ExaClientOptions = {}) {
    const apiKey = options.apiKey ?? process.env.EXA_API_KEY;
    if (!apiKey) {
      throw new Error(
        "Missing Exa API key. Pass { apiKey } or set EXA_API_KEY."
      );
    }
    this.apiKey = apiKey;
    this.baseUrl = options.baseUrl ?? EXA_BASE_URL;
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.maxRetries = options.maxRetries ?? 4;
  }

  /** Generic typed POST with timeout + retry/backoff. */
  private async post<TReq extends object, TRes>(
    path: string,
    payload: TReq
  ): Promise<TRes> {
    let attempt = 0;
    let delay = 500;

    // eslint-disable-next-line no-constant-condition
    while (true) {
      attempt += 1;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);

      let response: Response;
      try {
        response = await fetch(`${this.baseUrl}${path}`, {
          method: "POST",
          headers: {
            "x-api-key": this.apiKey,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });
      } catch (err) {
        clearTimeout(timer);
        const isAbort = err instanceof Error && err.name === "AbortError";
        if (attempt <= this.maxRetries) {
          await sleep(delay);
          delay *= 2;
          continue;
        }
        throw new ExaError(
          isAbort ? `Request timed out after ${this.timeoutMs}ms` : String(err),
          { status: 0 }
        );
      } finally {
        clearTimeout(timer);
      }

      let body: unknown = null;
      try {
        body = await response.json();
      } catch {
        body = null;
      }

      if (response.ok) {
        return body as TRes;
      }

      if (
        (response.status === 429 || response.status >= 500) &&
        attempt <= this.maxRetries
      ) {
        const retryAfter = Number(response.headers.get("retry-after"));
        const wait =
          Number.isFinite(retryAfter) && retryAfter > 0
            ? retryAfter * 1000
            : delay;
        await sleep(wait);
        delay *= 2;
        continue;
      }

      const errBody = body as ExaErrorBody | null;
      throw new ExaError(
        errBody?.error ?? `Exa request failed (HTTP ${response.status})`,
        { status: response.status, tag: errBody?.tag, body: errBody }
      );
    }
  }

  search(req: SearchRequest): Promise<SearchResponse> {
    return this.post<SearchRequest, SearchResponse>("/search", {
      type: "auto",
      numResults: 5,
      ...req,
    });
  }

  contents(req: ContentsRequest): Promise<ContentsResponse> {
    return this.post<ContentsRequest, ContentsResponse>("/contents", {
      text: true,
      ...req,
    });
  }

  findSimilar(req: FindSimilarRequest): Promise<FindSimilarResponse> {
    return this.post<FindSimilarRequest, FindSimilarResponse>("/findSimilar", {
      numResults: 5,
      ...req,
    });
  }

  answer(req: AnswerRequest): Promise<AnswerResponse> {
    return this.post<AnswerRequest, AnswerResponse>("/answer", {
      text: true,
      ...req,
    });
  }
}
```

## 3. Using the typed client

Save as `main.ts`:

```typescript
// main.ts
import { ExaClient, ExaError } from "./exa-client.js";

async function main(): Promise<void> {
  const exa = new ExaClient(); // reads EXA_API_KEY from env

  try {
    const res = await exa.search({
      query: "type-safe API clients in TypeScript",
      type: "auto",
      numResults: 5,
      contents: { text: true, highlights: true },
    });

    console.log(`Search type: ${res.resolvedSearchType}`);
    res.results.forEach((r) => console.log(`- ${r.title ?? "(untitled)"} :: ${r.url}`));

    const ans = await exa.answer({ query: "What is Exa?" });
    console.log("\nAnswer:", ans.answer);
    ans.citations.forEach((c) => console.log(`  cite: ${c.url}`));
  } catch (err) {
    if (err instanceof ExaError) {
      if (err.tag === "INVALID_API_KEY") {
        console.error("Invalid EXA_API_KEY.");
      } else if (err.tag === "INVALID_REQUEST_BODY") {
        console.error("Validation failed:", err.message);
      } else {
        console.error(`Exa error (HTTP ${err.status}):`, err.message);
      }
      process.exitCode = 1;
      return;
    }
    throw err; // unexpected
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
```

Run:

```bash
export EXA_API_KEY="your-key"
npx tsx main.ts
```

## 4. Official `exa-js` SDK with types

`exa-js` ships its own type declarations.

```bash
npm install exa-js
npm install --save-dev typescript tsx @types/node
```

```typescript
// sdk.ts
import Exa from "exa-js";

const apiKey = process.env.EXA_API_KEY;
if (!apiKey) throw new Error("Set EXA_API_KEY");

const exa = new Exa(apiKey);

async function main(): Promise<void> {
  // The SDK infers result types from the options you pass.
  const results = await exa.searchAndContents("vector databases", {
    type: "auto",
    numResults: 5,
    text: true,
    highlights: true,
  });

  for (const r of results.results) {
    // r.text and r.highlights are typed because we requested them.
    console.log(r.title, r.url, r.text?.slice(0, 80));
  }

  const ans = await exa.answer("What is Exa?", { text: true });
  console.log(ans.answer);
  ans.citations?.forEach((c) => console.log(c.url));
}

main().catch((err: unknown) => {
  console.error("SDK error:", err instanceof Error ? err.message : err);
  process.exit(1);
});
```

> Verification needed: exact exported type names from `exa-js` (e.g.
> `SearchResponse`) may differ by SDK version — confirm with https://docs.exa.ai

### Minimal `tsconfig.json`

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "outDir": "dist"
  }
}
```
