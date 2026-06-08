# Answer Endpoint

## Name & Purpose

The **Answer** endpoint takes a question and returns a generated answer grounded in live web search results, with inline citation markers (`[1]`, `[2]`) and a list of cited sources. It combines retrieval and generation in a single call. Use it to:

- Build RAG-style Q&A without orchestrating search + LLM yourself.
- Produce cited answers for chat assistants.
- Stream tokens to a UI as they are generated.
- Get structured output via `outputSchema`.

## HTTP Method & Path

```
POST https://api.exa.ai/answer
```

## Authentication

```
x-api-key: <EXA_API_KEY>
```

A `Bearer` token in `Authorization` is also accepted. Never hardcode the key.

## Request Headers

| Header | Value | Required |
|---|---|---|
| `x-api-key` | `<EXA_API_KEY>` | Yes (or `Authorization: Bearer <EXA_API_KEY>`) |
| `Content-Type` | `application/json` | Yes |
| `Accept` | `application/json` (or `text/event-stream` for streaming) | Recommended |

## Request Body Schema

```jsonc
{
  "query": "What are the main differences between RAG and fine-tuning?", // REQUIRED
  "text": true,                       // include source full text in citations
  "stream": false,                    // stream the answer tokens
  "model": "exa",                     // "exa" | "exa-pro"
  "systemPrompt": "Answer concisely for a technical audience.",
  "outputSchema": { /* JSON schema for structured answer */ }
}
```

## Parameter Table

| Name | Type | Required | Default | Description |
|---|---|---|---|---|
| `query` | string | **Yes** | — | The question to answer. |
| `text` | boolean | No | `false` | If `true`, include each citation's full source `text`. |
| `stream` | boolean | No | `false` | If `true`, stream the response (Server-Sent Events). |
| `model` | string enum | No | `"exa"` | `exa` (default) or `exa-pro` (higher quality). |
| `systemPrompt` | string | No | — | Steer tone/format of the generated answer. |
| `outputSchema` | object (JSON schema) | No | — | Coerce `answer` into structured JSON. |

> Verification needed: the exact set of `model` values, the default model, and the precise behavior/format of `systemPrompt` and `outputSchema`. Confirm with https://docs.exa.ai

## Response Schema (non-streaming)

```jsonc
{
  "requestId": "string",
  "answer": "RAG retrieves context at query time [1], while fine-tuning bakes knowledge into weights [2].",
  "citations": [
    {
      "id": "https://example.com/rag",   // equals the URL
      "title": "string | null",
      "url": "https://example.com/rag",
      "publishedDate": "2024-03-01T00:00:00.000Z",
      "author": "string | null",
      "image": "https://.../og.png",
      "favicon": "https://.../favicon.ico",
      "text": "string"                    // only if request had text: true
    }
  ],
  "costDollars": { "total": 0.01 }
}
```

The `answer` string contains bracketed markers like `[1]` that index into the `citations` array (1-based).

## Streaming Response

When `stream: true`, the response is a stream (Server-Sent Events). Consume chunks incrementally; the final assembled message includes the full `answer` and `citations`.

> Verification needed: the exact streamed event/chunk format (field names, delta shape, terminal event). Confirm with https://docs.exa.ai

## Example Success Response

```json
{
  "requestId": "d7e8f90a1b2c3d4e5f60718293a4b5c6",
  "answer": "Retrieval-augmented generation (RAG) injects external documents at inference time [1], whereas fine-tuning updates model weights on a training corpus [2]. RAG is easier to keep current; fine-tuning can be cheaper at inference [2].",
  "citations": [
    {
      "id": "https://exa.ai/blog/rag-vs-finetuning",
      "title": "RAG vs Fine-tuning",
      "url": "https://exa.ai/blog/rag-vs-finetuning",
      "publishedDate": "2024-03-01T00:00:00.000Z",
      "author": "Exa Team",
      "image": "https://exa.ai/og/rag.png",
      "favicon": "https://exa.ai/favicon.ico"
    },
    {
      "id": "https://arxiv.org/abs/2312.99999",
      "title": "A Survey of Adaptation Methods",
      "url": "https://arxiv.org/abs/2312.99999",
      "publishedDate": "2023-12-20T00:00:00.000Z",
      "author": "R. Kumar",
      "image": "https://arxiv.org/static/og.png",
      "favicon": "https://arxiv.org/favicon.ico"
    }
  ],
  "costDollars": { "total": 0.01 }
}
```

## Example Error Response

```json
{
  "requestId": "0a1b2c3d4e5f60718293a4b5c6d7e8f9",
  "error": "Validation error: Required at \"query\"",
  "tag": "INVALID_REQUEST_BODY"
}
```

## curl

```bash
# Non-streaming
curl -X POST https://api.exa.ai/answer \
  -H "x-api-key: $EXA_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "query": "What are the main differences between RAG and fine-tuning?",
    "text": true,
    "model": "exa"
  }'

# Streaming (SSE)
curl -N -X POST https://api.exa.ai/answer \
  -H "x-api-key: $EXA_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{ "query": "Summarize todays AI news", "stream": true }'
```

## JavaScript (fetch)

```javascript
// Non-streaming
const res = await fetch("https://api.exa.ai/answer", {
  method: "POST",
  headers: {
    "x-api-key": process.env.EXA_API_KEY,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    query: "What are the main differences between RAG and fine-tuning?",
    text: true,
    model: "exa",
  }),
});

if (!res.ok) {
  const err = await res.json();
  throw new Error(`Exa answer failed (${res.status}): ${err.tag} - ${err.error}`);
}

const data = await res.json();
console.log(data.answer);
data.citations.forEach((c, i) => console.log(`[${i + 1}]`, c.title, c.url));
```

```javascript
// Streaming with the SDK is simplest:
import Exa from "exa-js";
const exa = new Exa(process.env.EXA_API_KEY);
for await (const chunk of exa.streamAnswer("Summarize todays AI news")) {
  process.stdout.write(chunk.content ?? "");
}
```

## Python (requests)

```python
import os
import requests

resp = requests.post(
    "https://api.exa.ai/answer",
    headers={
        "x-api-key": os.environ["EXA_API_KEY"],
        "Content-Type": "application/json",
    },
    json={
        "query": "What are the main differences between RAG and fine-tuning?",
        "text": True,
        "model": "exa",
    },
    timeout=60,
)
resp.raise_for_status()
data = resp.json()
print(data["answer"])
for i, c in enumerate(data["citations"], start=1):
    print(f"[{i}]", c["title"], c["url"])
```

### Python SDK (`exa-py`)

```python
from exa_py import Exa
exa = Exa(os.environ["EXA_API_KEY"])

# Non-streaming
result = exa.answer("What are the main differences between RAG and fine-tuning?", text=True)
print(result.answer)

# Streaming
for chunk in exa.stream_answer("Summarize todays AI news"):
    print(chunk, end="", flush=True)
```

## TypeScript Types

```typescript
interface AnswerRequest {
  query: string;
  text?: boolean;
  stream?: boolean;
  model?: "exa" | "exa-pro";
  systemPrompt?: string;
  outputSchema?: Record<string, unknown>;
}

interface AnswerCitation {
  id: string;
  title: string | null;
  url: string;
  publishedDate?: string;
  author?: string | null;
  image?: string;
  favicon?: string;
  text?: string;
}

interface AnswerResponse {
  requestId: string;
  answer: string;            // contains [1][2] markers indexing citations
  citations: AnswerCitation[];
  costDollars: { total: number };
}
```

## Common Mistakes

| Mistake | Fix |
|---|---|
| Omitting `query`. | Required; otherwise `400 INVALID_REQUEST_BODY`. |
| Parsing a streamed response as a single JSON body. | When `stream: true` read the SSE stream incrementally. |
| Expecting citation `text` without `text: true`. | Source full text is only included when requested. |
| Assuming `[1]` is 0-based. | Citation markers are 1-based indexes into `citations`. |
| Using a short client timeout. | Answer generation can take several seconds; allow 60s. |

## Best Practices

- Render the `answer` with clickable citations by mapping `[n]` to `citations[n-1]`.
- Use `model: "exa-pro"` for higher-quality answers on complex questions.
- Use `stream: true` for chat UIs to reduce perceived latency.
- Provide a `systemPrompt` to control format (e.g. "answer in bullet points").
- Set `text: true` only when you actually need source text (it increases payload/cost).

## Production Notes

- Use a longer timeout (60s) than for plain search.
- Log `requestId` and `costDollars.total`.
- For streaming, handle disconnects and reassemble the final answer/citations from the terminal event.
- Retry `429`/`5xx` with backoff; do not retry `400`/`401`.

## Security Notes

- Keep `EXA_API_KEY` server-side; do not call `/answer` from untrusted browsers.
- Treat generated answers as untrusted text; do not execute or eval them.
- Display citations so users can verify claims; the model can still err.
- Sanitize any rendered citation content.
