# Local Development Setup

This page sets up a working local project for the Exa API in both Python and Node.js, with a minimal runnable script in each and a connectivity test that handles errors gracefully.

## Summary

For Python, create a virtual environment, install `exa-py` and `python-dotenv`, store your key in `.env`, and run a starter script. For Node, run `npm init`, install `exa-js` and `dotenv`, do the same. Both starter scripts read `EXA_API_KEY` from the environment, make one `/search` call, print results and cost, and handle authentication and request errors.

## When it matters

A clean local setup lets you iterate quickly, keeps your key out of source control, and mirrors how the code will run in production (key from the environment, errors handled, costs logged).

## Prerequisites

- An Exa API key from [https://dashboard.exa.ai](https://dashboard.exa.ai).
- Python 3.9+ **or** Node.js 18+ installed.
- Your key available as `EXA_API_KEY` (see [04-environment-variables.md](./04-environment-variables.md)).

---

## Python setup

### 1. Create the project and a virtual environment

```bash
mkdir exa-python-demo && cd exa-python-demo
python -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\activate
```

### 2. Install dependencies

```bash
pip install exa-py python-dotenv
```

### 3. Create your `.env` and `.gitignore`

```bash
# .env
EXA_API_KEY=your_api_key_here
```

```gitignore
# .gitignore
.venv/
.env
__pycache__/
```

### 4. Minimal runnable script

Save as `main.py`:

```python
import os
from dotenv import load_dotenv
from exa_py import Exa

load_dotenv()

api_key = os.environ.get("EXA_API_KEY")
if not api_key:
    raise SystemExit("EXA_API_KEY is not set. Copy .env.example to .env and add your key.")

exa = Exa(api_key)

try:
    result = exa.search_and_contents(
        "latest research on LLMs",
        num_results=3,
        type="auto",
        text=True,
    )
except Exception as e:
    # The SDK raises on HTTP errors (e.g. 401 INVALID_API_KEY, 400 INVALID_REQUEST_BODY)
    raise SystemExit(f"Exa request failed: {e}")

print(f"Search type used: {result.resolved_search_type}")
for r in result.results:
    print(f"- {r.title}\n  {r.url}")

# Cost is available on the response object
print(f"Cost: ${result.cost_dollars.total}")
```

### 5. Run it

```bash
python main.py
```

You should see three titles, their URLs, and the cost of the call.

---

## Node.js setup

### 1. Create the project

```bash
mkdir exa-node-demo && cd exa-node-demo
npm init -y
```

Enable ES modules by adding `"type": "module"` to `package.json`.

### 2. Install dependencies

```bash
npm i exa-js dotenv
```

### 3. Create your `.env` and `.gitignore`

```bash
# .env
EXA_API_KEY=your_api_key_here
```

```gitignore
# .gitignore
node_modules/
.env
```

### 4. Minimal runnable script

Save as `index.js`:

```javascript
import "dotenv/config";
import Exa from "exa-js";

const apiKey = process.env.EXA_API_KEY;
if (!apiKey) {
  console.error("EXA_API_KEY is not set. Copy .env.example to .env and add your key.");
  process.exit(1);
}

const exa = new Exa(apiKey);

try {
  const result = await exa.searchAndContents("latest research on LLMs", {
    numResults: 3,
    type: "auto",
    text: true,
  });

  console.log("Search type used:", result.resolvedSearchType);
  for (const r of result.results) {
    console.log(`- ${r.title}\n  ${r.url}`);
  }
  console.log(`Cost: $${result.costDollars.total}`);
} catch (err) {
  // The SDK throws on HTTP errors (e.g. 401 INVALID_API_KEY, 400 INVALID_REQUEST_BODY)
  console.error("Exa request failed:", err.message);
  process.exit(1);
}
```

### 5. Run it

```bash
node index.js
```

---

## Connectivity and error-handling test

To verify your setup handles failures correctly, temporarily set a bad key and confirm you get a clean, specific error rather than a crash.

```bash
EXA_API_KEY="not-a-real-key" python main.py
# Expect a controlled failure message referencing an invalid API key (401 INVALID_API_KEY)
```

A raw HTTP smoke test independent of the SDKs:

```bash
curl -s -o /dev/null -w "%{http_code}\n" -X POST https://api.exa.ai/search \
  -H "x-api-key: $EXA_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"query":"ping","numResults":1}'
# 200 = working key; 401 = invalid key; 400 = bad body
```

### Mapping errors

| Status | `tag` | Likely cause | Action |
|---|---|---|---|
| 200 | — | Success | Proceed |
| 401 | `INVALID_API_KEY` | Missing/wrong/revoked key | Fix `EXA_API_KEY` |
| 400 | `INVALID_REQUEST_BODY` | Malformed JSON or bad fields | Fix the request body |

> Verification needed: confirm the exact exception types/attributes the SDKs expose for these errors at [https://docs.exa.ai](https://docs.exa.ai).

## Common mistakes

| Mistake | Symptom | Fix |
|---|---|---|
| Forgetting to activate the venv | Wrong/missing `exa-py` | `source .venv/bin/activate` |
| Missing `"type": "module"` in Node | `import` syntax error | Add it to `package.json` |
| No `load_dotenv()` / `dotenv/config` | Key not loaded → 401 | Load the env before reading it |
| Committing `.env` | Key leak | Gitignore it first |
| No try/except around the call | Crash on transient errors | Wrap and handle |

## Best practices

- Keep `.venv`/`node_modules` and `.env` out of git.
- Validate `EXA_API_KEY` at startup and fail fast.
- Always wrap calls in error handling and surface the `tag`.
- Log `costDollars.total` even in development to build cost intuition.
- Pin dependency versions for reproducible setups.

## Production notes

Local development uses a `.env` file; production should load the key from a secret manager and run Exa calls only on the backend. Add timeouts and retries before deploying. See [06-production-setup.md](./06-production-setup.md) and the [production patterns](../05-production-patterns/) section.

## Next steps

- [Production setup](./06-production-setup.md) — harden this for deployment.
- [Your first request](./03-first-request.md) — response field reference.
