# Research Endpoint (Beta, Async)

> **Beta.** This endpoint and its response shapes may change. Confirm details with https://docs.exa.ai

## Name & Purpose

The **Research** endpoint runs a long-form, autonomous research task. You submit free-form `instructions`; Exa performs multi-step search, reading, and synthesis, then returns a structured result. Because the work can take a while, the endpoint is **asynchronous**: you create a research job, then poll for its status and result.

Use it to:

- Generate multi-source research reports from a prompt.
- Produce structured data extracted across many pages (via `outputSchema`).
- Offload deep research that exceeds a single `/answer` call.

## HTTP Method & Path

```
POST   https://api.exa.ai/research/v1          # create a research job
GET    https://api.exa.ai/research/v1/{researchId}   # poll status / fetch result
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
| `Content-Type` | `application/json` | Yes (for POST) |
| `Accept` | `application/json` | Recommended |

## Lifecycle

```mermaid
sequenceDiagram
    participant Client
    participant Exa as Exa API
    Client->>Exa: POST /research/v1 { instructions, model, outputSchema }
    Exa-->>Client: 201 { researchId, status: "running" }
    loop Poll until terminal
        Client->>Exa: GET /research/v1/{researchId}
        Exa-->>Client: 200 { status: "running" }
    end
    Exa-->>Client: 200 { status: "completed", ...result }
    Note over Client,Exa: On failure -> status "failed" (terminal)
```

State transitions:

```
running ──> completed   (success, result available)
running ──> failed      (terminal, no usable result)
```

> Verification needed: the complete set of `status` values and the exact terminal-result shape (where the report/structured output is located in the GET response). Confirm with https://docs.exa.ai

## Create Request Body Schema

```jsonc
{
  "instructions": "Research the competitive landscape for AI search engines in 2025; list top 5 with funding and key differentiators.", // REQUIRED
  "model": "exa-research",
  "outputSchema": {                  // optional JSON schema for structured result
    "type": "object",
    "properties": {
      "companies": {
        "type": "array",
        "items": {
          "type": "object",
          "properties": {
            "name": { "type": "string" },
            "funding": { "type": "string" },
            "differentiator": { "type": "string" }
          }
        }
      }
    }
  }
}
```

## Parameter Table (POST)

| Name | Type | Required | Default | Description |
|---|---|---|---|---|
| `instructions` | string | **Yes** | — | Free-form description of the research task. |
| `model` | string | No | `"exa-research"` | Research model to use. |
| `outputSchema` | object (JSON schema) | No | — | Coerce the result into structured JSON. |

> Verification needed: full set of valid `model` values and whether `model` is required. Confirm with https://docs.exa.ai

## Create Response (201)

```jsonc
{
  "researchId": "string",
  "createdAt": "2026-05-31T12:00:00.000Z",
  "model": "exa-research",
  "instructions": "Research the competitive landscape...",
  "status": "running"
}
```

## Poll Response (GET)

```jsonc
{
  "researchId": "string",
  "createdAt": "2026-05-31T12:00:00.000Z",
  "model": "exa-research",
  "instructions": "Research the competitive landscape...",
  "status": "running"        // -> "completed" | "failed"
  // On completion, the report / structured output and citations are included.
  // Verification needed: exact field name(s) for the result payload.
}
```

> Verification needed: exact GET response shape on completion (result/report field, citations, costDollars). Confirm with https://docs.exa.ai

## Example: Create (201)

```json
{
  "researchId": "rsr_7f2a9c1e4b6d8f0a",
  "createdAt": "2026-05-31T12:00:00.000Z",
  "model": "exa-research",
  "instructions": "Research the competitive landscape for AI search engines in 2025.",
  "status": "running"
}
```

## Example: Poll while running (200)

```json
{
  "researchId": "rsr_7f2a9c1e4b6d8f0a",
  "createdAt": "2026-05-31T12:00:00.000Z",
  "model": "exa-research",
  "status": "running"
}
```

## Example: Error Response

```json
{
  "requestId": "1b2c3d4e5f60718293a4b5c6d7e8f901",
  "error": "Validation error: Required at \"instructions\"",
  "tag": "INVALID_REQUEST_BODY"
}
```

## curl

```bash
# 1) Create
RESP=$(curl -s -X POST https://api.exa.ai/research/v1 \
  -H "x-api-key: $EXA_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "instructions": "Top 5 AI search engines in 2025 with funding and differentiators.",
    "model": "exa-research"
  }')
echo "$RESP"
RID=$(echo "$RESP" | python3 -c 'import sys,json;print(json.load(sys.stdin)["researchId"])')

# 2) Poll
curl -s https://api.exa.ai/research/v1/"$RID" \
  -H "x-api-key: $EXA_API_KEY"
```

## JavaScript (fetch) — create + poll

```javascript
const base = "https://api.exa.ai/research/v1";
const headers = {
  "x-api-key": process.env.EXA_API_KEY,
  "Content-Type": "application/json",
};

// 1) Create
const createRes = await fetch(base, {
  method: "POST",
  headers,
  body: JSON.stringify({
    instructions: "Top 5 AI search engines in 2025 with funding and differentiators.",
    model: "exa-research",
  }),
});
if (!createRes.ok) {
  const err = await createRes.json();
  throw new Error(`create failed (${createRes.status}): ${err.tag} - ${err.error}`);
}
const { researchId } = await createRes.json();

// 2) Poll
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let job;
for (let i = 0; i < 120; i++) {           // ~10 min budget at 5s interval
  const r = await fetch(`${base}/${researchId}`, { headers });
  job = await r.json();
  if (job.status === "completed" || job.status === "failed") break;
  await sleep(5000);
}
console.log(job.status, job);
```

## Python (requests) — create + poll

```python
import os, time, requests

base = "https://api.exa.ai/research/v1"
headers = {
    "x-api-key": os.environ["EXA_API_KEY"],
    "Content-Type": "application/json",
}

# 1) Create
create = requests.post(
    base,
    headers=headers,
    json={
        "instructions": "Top 5 AI search engines in 2025 with funding and differentiators.",
        "model": "exa-research",
    },
    timeout=30,
)
create.raise_for_status()
research_id = create.json()["researchId"]

# 2) Poll
job = None
for _ in range(120):  # ~10 min at 5s interval
    r = requests.get(f"{base}/{research_id}", headers=headers, timeout=30)
    r.raise_for_status()
    job = r.json()
    if job["status"] in ("completed", "failed"):
        break
    time.sleep(5)

print(job["status"], job)
```

### Python SDK (`exa-py`)

```python
from exa_py import Exa
exa = Exa(os.environ["EXA_API_KEY"])

# The SDK exposes research(); confirm exact method signature / polling helpers.
# Verification needed: confirm with https://docs.exa.ai
result = exa.research(
    instructions="Top 5 AI search engines in 2025 with funding and differentiators.",
    model="exa-research",
)
```

## TypeScript Types

```typescript
interface ResearchCreateRequest {
  instructions: string;
  model?: string;                 // e.g. "exa-research"
  outputSchema?: Record<string, unknown>;
}

type ResearchStatus = "running" | "completed" | "failed"; // Verification needed

interface ResearchJob {
  researchId: string;
  createdAt: string;
  model: string;
  instructions: string;
  status: ResearchStatus;
  // result payload fields on completion: Verification needed
}
```

## Common Mistakes

| Mistake | Fix |
|---|---|
| Treating the POST as synchronous. | It returns `201` with `status: "running"`; you must poll the GET endpoint. |
| Polling too aggressively. | Use a sensible interval (e.g. 3-5s) with backoff to avoid `429`. |
| No timeout/budget on polling. | Cap total poll time; handle `failed` and never-completing cases. |
| Omitting `instructions`. | Required; otherwise `400 INVALID_REQUEST_BODY`. |
| Assuming a fixed result shape. | Beta: validate the result and use `outputSchema` for predictable structure. |

## Best Practices

- Persist `researchId` so you can resume polling across process restarts.
- Poll with backoff (e.g. 3s, then increasing) and a hard timeout.
- Use `outputSchema` to get machine-parseable results.
- Prefer webhooks/queues if available rather than tight polling loops.
- Run research jobs from a background worker, not a request handler.

## Production Notes

- This is **beta**: pin behavior with tests and validate responses defensively.
- Store job state (id, status, timestamps) in your own datastore.
- Log `researchId` and any `costDollars` returned on completion.
- Handle `failed` status with user-facing messaging and optional re-submission.
- Retry transient `429`/`5xx` on the create call; do not retry `400`/`401`.

## Security Notes

- Keep `EXA_API_KEY` server-side; never expose it to clients.
- Validate/limit user-supplied `instructions` to prevent abuse and runaway cost.
- Treat generated reports as untrusted content; sanitize before rendering.
- Apply per-user quotas since research jobs can be expensive.
