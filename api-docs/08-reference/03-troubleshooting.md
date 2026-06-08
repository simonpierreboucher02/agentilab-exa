# Troubleshooting

Symptom → cause → fix for common Exa API problems, plus diagnostic `curl` commands. Set your key first:

```bash
export EXA_API_KEY="sk-..."   # never commit this
```

> Verification needed: confirm error tags, limits, and parameter names against https://docs.exa.ai.

---

## 1. Quick reference table

| Symptom | Likely cause | Fix |
|---------|--------------|-----|
| `401 INVALID_API_KEY` | Missing/wrong/expired key, or header not sent | Verify `EXA_API_KEY` is loaded; send header `x-api-key: <key>` (not `Authorization`); check key is active in dashboard. |
| `400 INVALID_REQUEST_BODY` (`Validation error ... at "query"`) | Required field missing or wrong type (e.g. no `query`, wrong `type` value, malformed JSON) | Send valid JSON with a non-empty `query`; use `type` ∈ {`neural`,`keyword`,`auto`}; set `content-type: application/json`. |
| `429` rate limited | Too many requests / too fast | Retry with exponential backoff (bounded); reduce concurrency; spread load. |
| Empty `results` | Query too narrow, filters too strict, or wrong search type | Loosen category/date/domain filters; increase `numResults`; switch `neural`↔`keyword` or use `auto`. |
| Request times out | Slow upstream, large `numResults`, livecrawl, or network | Increase client timeout; lower `numResults`; retry; avoid unnecessary livecrawl. |
| Low-quality / off-topic results | Wrong search type for the query intent | Use `neural` for conceptual, `keyword` for exact terms; try `auto`; check `resolvedSearchType`. |
| No `text` in results | Contents not requested | Add `contents: {text: true}` to `/search`, or call `/contents` with the URLs. |
| CORS error in browser | Calling Exa directly from frontend JS | Call from your backend; never expose the key client-side. |
| `ModuleNotFoundError` / import error | SDK not installed or wrong import name | `pip install exa-py` / `npm i exa-js`; import accordingly. |
| Key "works locally, not in CI" | Env var not loaded in CI | Add `EXA_API_KEY` to CI secrets and expose it to the job's env. |

---

## 2. 401 — INVALID_API_KEY

**Diagnose:**

```bash
curl -s -o /dev/null -w "%{http_code}\n" https://api.exa.ai/search \
  -H "x-api-key: $EXA_API_KEY" -H "content-type: application/json" \
  -d '{"query":"test","type":"keyword","numResults":1}'
```

`401` → the key is the problem. Common mistakes:
- The variable is empty: `echo "${EXA_API_KEY:+set}"` should print `set`.
- Using `Authorization: Bearer` instead of the `x-api-key` header.
- Key revoked/expired — regenerate at https://dashboard.exa.ai.

Expected error body:

```json
{"requestId":"...","error":"Invalid API key","tag":"INVALID_API_KEY"}
```

---

## 3. 400 — INVALID_REQUEST_BODY

**Diagnose** (intentionally omit `query` to see the error):

```bash
curl -s https://api.exa.ai/search \
  -H "x-api-key: $EXA_API_KEY" -H "content-type: application/json" \
  -d '{"type":"keyword"}'
```

Expected:

```json
{"requestId":"...","error":"Invalid request body: Validation error: Required at \"query\"","tag":"INVALID_REQUEST_BODY"}
```

Fixes:
- Include a non-empty `query`.
- Ensure the body is valid JSON and `content-type: application/json` is set.
- Use only allowed `type` values and well-typed fields (`numResults` is a number, etc.).

---

## 4. 429 — Rate limited

**Diagnose:** if rapid calls return `429`, you're over the limit.

Fix — bounded exponential backoff:

```bash
for i in 1 2 3; do
  code=$(curl -s -o /tmp/exa.json -w "%{http_code}" https://api.exa.ai/search \
    -H "x-api-key: $EXA_API_KEY" -H "content-type: application/json" \
    -d '{"query":"test","type":"keyword","numResults":1}')
  [ "$code" = "200" ] && { echo ok; break; }
  echo "got $code, retry $i"; sleep $((2 ** i))
done
```

In code, retry on `429` with backoff and a max attempt count (see `07-testing/03-unit-tests.md`). Verification needed: published rate limits — https://docs.exa.ai.

---

## 5. Empty results

**Diagnose:** broaden the query and remove filters:

```bash
curl -s https://api.exa.ai/search \
  -H "x-api-key: $EXA_API_KEY" -H "content-type: application/json" \
  -d '{"query":"artificial intelligence","type":"auto","numResults":5}' | python -m json.tool
```

If this returns results but your real query doesn't:
- Your filters (category/date/domain) are too strict — relax them.
- Your search `type` mismatches intent — try the other type or `auto`.
- The content may not be indexed yet — consider livecrawl for fresh pages.

---

## 6. Timeouts

- Raise the client timeout (e.g. 30–60s) for `/answer`, `/contents`, and livecrawl calls, which are slower than plain `/search`.
- Lower `numResults` and avoid requesting contents you don't use.
- Add a bounded retry on timeout (see unit tests).

```bash
curl -s --max-time 60 https://api.exa.ai/answer \
  -H "x-api-key: $EXA_API_KEY" -H "content-type: application/json" \
  -d '{"query":"What is the capital of France?"}'
```

---

## 7. Low-quality results

- Match `type` to intent: `neural` for concepts, `keyword` for exact entities, `auto` to let Exa decide.
- Inspect `resolvedSearchType` to see what ran.
- Use `category`/date filters to constrain the domain of results.
- Refine the query wording; for "more like this", use `/findSimilar` from a known-good URL.

---

## 8. Missing `text` (need `contents`)

By default `/search` omits page text. Request it:

```bash
curl -s https://api.exa.ai/search \
  -H "x-api-key: $EXA_API_KEY" -H "content-type: application/json" \
  -d '{"query":"transformer architecture","type":"auto","numResults":2,"contents":{"text":true,"highlights":true,"summary":true}}'
```

Or fetch content for known URLs:

```bash
curl -s https://api.exa.ai/contents \
  -H "x-api-key: $EXA_API_KEY" -H "content-type: application/json" \
  -d '{"ids":["https://en.wikipedia.org/wiki/Transformer_(deep_learning_architecture)"],"text":true}'
```

> Verification needed: exact `contents` option keys (`text`/`highlights`/`summary`) — see https://docs.exa.ai.

---

## 9. CORS (calling from the browser)

Browsers block cross-origin requests to `api.exa.ai`, and exposing your key client-side is a security hole. **Fix:** proxy through your own backend.

Minimal backend proxy (Express):

```js
app.post("/api/search", async (req, res) => {
  const r = await fetch("https://api.exa.ai/search", {
    method: "POST",
    headers: { "x-api-key": process.env.EXA_API_KEY, "content-type": "application/json" },
    body: JSON.stringify({ query: req.body.query, type: "auto", numResults: 5 }),
  });
  res.status(r.status).json(await r.json());
});
```

The browser calls your `/api/search`; the key never leaves the server.

---

## 10. SDK import errors

Python:

```bash
pip install exa-py
python -c "from exa_py import Exa; print('ok')"
```

JS/TS:

```bash
npm i exa-js
node -e "import('exa-js').then(m => console.log(Object.keys(m)))"
```

If imports still fail: check the virtualenv/node_modules is active, the package name is `exa-py`/`exa-js` (not `exa`), and your bundler resolves ESM/CJS correctly. Verification needed: exact export names — see https://docs.exa.ai.

---

## 11. Key not loaded from env

Symptom: `401` only in some environments, or "EXA_API_KEY is not set".

```bash
# Is it set in this shell?
[ -n "$EXA_API_KEY" ] && echo "set (${#EXA_API_KEY} chars)" || echo "NOT set"
```

Fixes:
- Load a `.env` (`python-dotenv` / `dotenv`) before constructing the client.
- In CI, add `EXA_API_KEY` to repository secrets and map it to the job's `env`.
- Restart the process after changing env vars — they're read at startup.

---

## 12. Always capture `requestId`

Every response includes `requestId`. Log it with the endpoint, status, and `tag`. When contacting support, include `requestId` so Exa can trace the exact call.
