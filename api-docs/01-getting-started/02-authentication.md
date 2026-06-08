# Authentication

This page explains exactly how to authenticate every request to the Exa API, with working examples in curl, JavaScript, and Python. It also covers the error you get when authentication fails and the most common mistakes that cause it.

## Summary

Exa authenticates requests with an API key sent in the **`x-api-key`** HTTP header. The base URL is `https://api.exa.ai` and all endpoints are `POST` with `Content-Type: application/json`. An `Authorization: Bearer <key>` header is also accepted, but `x-api-key` is the canonical method. A bad or missing key returns HTTP `401` with a JSON body containing `error` and `tag` fields.

## Core concept: the `x-api-key` header

Every request must include two headers:

| Header | Value | Required |
|---|---|---|
| `x-api-key` | `your_api_key_here` | Yes (canonical) |
| `Content-Type` | `application/json` | Yes for POST bodies |

Exa reads the key from `x-api-key` and uses it to authorize the request, attribute usage to your account, and apply rate limits.

### Bearer is also accepted

For convenience, Exa also accepts the standard `Authorization: Bearer <key>` header:

```
Authorization: Bearer your_api_key_here
```

Both forms work. Prefer `x-api-key` because it is what the official docs, SDKs, and most examples use — being consistent avoids confusion. Do **not** send the key in a query string or in the request body.

## When it matters

Authentication is on the critical path of every single call. You will think about it most when:

- Setting up a new environment and wiring in the key.
- Debugging a `401` error.
- Reviewing security (making sure the key is never exposed to a browser or mobile client).

## Full examples

### curl

```bash
export EXA_API_KEY="your_api_key_here"

curl -s -X POST https://api.exa.ai/search \
  -H "x-api-key: $EXA_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"query":"latest research on LLMs","numResults":3,"type":"auto","contents":{"text":true}}'
```

The equivalent using the Bearer header (also valid):

```bash
curl -s -X POST https://api.exa.ai/search \
  -H "Authorization: Bearer $EXA_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"query":"latest research on LLMs","numResults":3}'
```

### JavaScript (fetch)

Run this on a **server**, never in browser code. Read the key from the environment so it is never bundled into client-side JavaScript.

```javascript
const response = await fetch("https://api.exa.ai/search", {
  method: "POST",
  headers: {
    "x-api-key": process.env.EXA_API_KEY,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    query: "latest research on LLMs",
    numResults: 3,
    type: "auto",
    contents: { text: true },
  }),
});

if (!response.ok) {
  const error = await response.json();
  throw new Error(`Exa request failed: ${response.status} ${error.tag} - ${error.error}`);
}

const data = await response.json();
console.log(data.results.length, "results, cost $" + data.costDollars.total);
```

### Python (requests)

```python
import os
import requests

resp = requests.post(
    "https://api.exa.ai/search",
    headers={
        "x-api-key": os.environ["EXA_API_KEY"],
        "Content-Type": "application/json",
    },
    json={
        "query": "latest research on LLMs",
        "numResults": 3,
        "type": "auto",
        "contents": {"text": True},
    },
    timeout=30,
)

if resp.status_code != 200:
    err = resp.json()
    raise RuntimeError(f"Exa request failed: {resp.status_code} {err.get('tag')} - {err.get('error')}")

data = resp.json()
print(len(data["results"]), "results, cost $", data["costDollars"]["total"])
```

## The 401 error shape

When authentication fails, Exa returns HTTP `401` with this body:

```json
{
  "requestId": "...",
  "error": "Invalid API key",
  "tag": "INVALID_API_KEY"
}
```

Always branch on the `tag` field rather than parsing the human-readable `error` string, because `error` text can change while `tag` is stable. Handle `INVALID_API_KEY` by alerting an operator — it almost always means a configuration problem (missing env var, wrong key, revoked key), not something the caller can retry.

For comparison, a malformed request body returns HTTP `400`:

```json
{
  "requestId": "...",
  "error": "Invalid request body | Validation error: ...",
  "tag": "INVALID_REQUEST_BODY"
}
```

## Common mistakes

| Mistake | Why it fails | Fix |
|---|---|---|
| Sending only `Authorization: Bearer` and assuming `x-api-key` is wrong | Both work, but mixing mental models causes typos | Standardize on `x-api-key` |
| Wrong header name (`api-key`, `X-Api-Key` casing typos in strict clients, `apikey`) | Server does not see the key → 401 | Use exactly `x-api-key` |
| Putting the key in the URL query string | Not read by Exa; also leaks in logs | Always use the header |
| Forgetting `Content-Type: application/json` | Body not parsed → 400 | Always set it on POST |
| Trailing newline/space copied with the key | 401 `INVALID_API_KEY` | Trim the key |
| Reading key from a missing env var (sends `undefined`/empty) | 401 | Validate the env var at startup |

## Best practices

- **Never expose the key client-side.** Do not embed it in browser JavaScript, mobile apps, or any code shipped to users. Route Exa calls through your own backend (see [06-production-setup.md](./06-production-setup.md)).
- Validate that `EXA_API_KEY` is present at process startup and fail fast with a clear message if it is missing.
- Use the official SDKs where possible — they set the header for you.
- Rotate keys regularly and on suspected exposure.
- Use distinct keys per environment so a leak is contained.

## Production notes

In production the key should come from a secret manager and be injected as an environment variable, not stored in code or in a committed `.env`. Treat any key that ever appears in client-side code, a public repo, a log line, or a screenshot as compromised — revoke and rotate it. Centralize Exa calls behind a single internal service so the key lives in exactly one place. See the [production patterns](../05-production-patterns/) section for proxy and secret-management patterns.

## Next steps

- [Your first request](./03-first-request.md) — make a real call and read the response.
- [Environment variables](./04-environment-variables.md) — manage `EXA_API_KEY` cleanly.
