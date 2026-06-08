# Error Codes

The Exa API returns standard HTTP status codes. Error responses share a consistent JSON shape with a machine-readable `tag` you should branch on.

## Error JSON Shape

```jsonc
{
  "requestId": "string",
  "error": "Human-readable message",
  "tag": "MACHINE_READABLE_TAG"
}
```

- Branch your error handling on `tag`, not on the human-readable `error` string (which may change).
- Always log `requestId` for support.

## HTTP Status Code Table

| HTTP | Meaning | Typical `tag` | Cause | Action |
|---|---|---|---|---|
| `400` | Bad Request | `INVALID_REQUEST_BODY` | Missing/invalid field, malformed JSON. | Fix the request. Do **not** retry as-is. |
| `401` | Unauthorized | `INVALID_API_KEY` | Missing/invalid/revoked key. | Fix credentials. Do **not** retry as-is. |
| `402` | Payment Required | `>VN` | Insufficient funds / plan limit on balance. | Add funds / upgrade. > Verification needed |
| `403` | Forbidden | `>VN` | Key lacks permission for the resource/feature. | Check key scope/plan. > Verification needed |
| `404` | Not Found | `>VN` | Unknown path or `researchId`. | Fix the URL/ID. > Verification needed |
| `422` | Unprocessable Entity | `>VN` | Semantically invalid params. | Fix the request. > Verification needed |
| `429` | Too Many Requests | `>VN` | Rate limit exceeded. | Back off and retry. > Verification needed |
| `500` | Internal Server Error | `>VN` | Server-side error. | Retry with backoff. |
| `503` | Service Unavailable | `>VN` | Temporary outage/overload. | Retry with backoff. |

> Verification needed: exact `tag` values for `402`, `403`, `404`, `422`, `429`, and `5xx`, and whether `429` returns `Retry-After`. Confirm with https://docs.exa.ai

## Verified Error Shapes

### 401 — Invalid API key

```json
{
  "requestId": "0a1b2c3d4e5f60718293a4b5c6d7e8f9",
  "error": "Invalid API key",
  "tag": "INVALID_API_KEY"
}
```

### 400 — Invalid request body

```json
{
  "requestId": "f0e1d2c3b4a5968778695a4b3c2d1e0f",
  "error": "Validation error: Required at \"query\"",
  "tag": "INVALID_REQUEST_BODY"
}
```

The `error` message for `INVALID_REQUEST_BODY` typically includes the failing field, e.g. `Validation error: <detail> at "<field>"`, or a generic `Invalid request body`.

## Detecting and Parsing Errors by `tag`

### JavaScript

```javascript
async function exaPost(path, body) {
  const res = await fetch(`https://api.exa.ai${path}`, {
    method: "POST",
    headers: {
      "x-api-key": process.env.EXA_API_KEY,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });

  if (res.ok) return res.json();

  let err = { error: res.statusText, tag: "UNKNOWN" };
  try { err = await res.json(); } catch { /* non-JSON error */ }

  switch (err.tag) {
    case "INVALID_API_KEY":
      throw new Error("Fix credentials: " + err.error);   // do not retry
    case "INVALID_REQUEST_BODY":
      throw new Error("Fix request: " + err.error);        // do not retry
    default:
      // 429 / 5xx -> caller may retry with backoff
      const e = new Error(`Exa ${res.status} (${err.tag}): ${err.error}`);
      e.status = res.status;
      e.tag = err.tag;
      e.retryable = res.status === 429 || res.status >= 500;
      throw e;
  }
}
```

### Python

```python
import os, requests

class ExaError(Exception):
    def __init__(self, status, tag, message, request_id=None):
        super().__init__(f"Exa {status} ({tag}): {message}")
        self.status = status
        self.tag = tag
        self.request_id = request_id
        self.retryable = status == 429 or status >= 500

def exa_post(path, body):
    res = requests.post(
        f"https://api.exa.ai{path}",
        headers={
            "x-api-key": os.environ["EXA_API_KEY"],
            "Content-Type": "application/json",
        },
        json=body,
        timeout=30,
    )
    if res.ok:
        return res.json()

    try:
        payload = res.json()
    except ValueError:
        payload = {"error": res.text, "tag": "UNKNOWN"}

    raise ExaError(
        res.status_code,
        payload.get("tag", "UNKNOWN"),
        payload.get("error", "Unknown error"),
        payload.get("requestId"),
    )
```

## Handling Strategy per Code

| Situation | Strategy |
|---|---|
| `400 INVALID_REQUEST_BODY` | Log the field from `error`, fix the payload, surface a clear message. Never retry unchanged. |
| `401 INVALID_API_KEY` | Check `EXA_API_KEY` env var / rotation; alert ops. Never retry unchanged. |
| `402` (payment) | Add funds / upgrade plan; pause sending. > Verification needed on tag. |
| `403` (forbidden) | Verify key scope/feature access. Do not retry unchanged. |
| `404` | Fix path or `researchId`. Do not retry unchanged. |
| `429` (rate limit) | Exponential backoff + jitter; respect `Retry-After` if present. |
| `5xx` | Exponential backoff + jitter; cap attempts; circuit-break on sustained failures. |

### Retry with backoff (Python)

```python
import time, random

def with_retry(fn, max_attempts=5):
    for attempt in range(max_attempts):
        try:
            return fn()
        except ExaError as e:
            if not e.retryable or attempt == max_attempts - 1:
                raise
            sleep = min(2 ** attempt, 30) + random.uniform(0, 0.5)
            time.sleep(sleep)
```

## curl Reproductions

### Reproduce 401 (bad key)

```bash
curl -i -X POST https://api.exa.ai/search \
  -H "x-api-key: this-is-not-a-valid-key" \
  -H "Content-Type: application/json" \
  -d '{ "query": "test" }'
# -> HTTP/1.1 401
# {"requestId":"...","error":"Invalid API key","tag":"INVALID_API_KEY"}
```

### Reproduce 400 (missing required field)

```bash
curl -i -X POST https://api.exa.ai/search \
  -H "x-api-key: $EXA_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{}'
# -> HTTP/1.1 400
# {"requestId":"...","error":"Validation error: Required at \"query\"","tag":"INVALID_REQUEST_BODY"}
```

## TypeScript Error Type

```typescript
interface ExaErrorResponse {
  requestId: string;
  error: string;
  tag:
    | "INVALID_API_KEY"
    | "INVALID_REQUEST_BODY"
    | string;  // other tags: Verification needed
}
```

## Best Practices

- Branch on `tag`; treat `error` text as display-only.
- Distinguish **fix** errors (`400`/`401`/`403`/`404`) from **retry** errors (`429`/`5xx`).
- Use exponential backoff with jitter and a max attempt cap.
- Always capture and log `requestId`.
- Surface actionable messages to users (e.g. "search query is required").

## Security Notes

- Do not leak the raw `error` (which may include request detail) to untrusted end users; map to safe messages.
- On `401`, never log the API key itself.
- Alert on spikes of `401`/`403` (possible key compromise or misconfiguration).
