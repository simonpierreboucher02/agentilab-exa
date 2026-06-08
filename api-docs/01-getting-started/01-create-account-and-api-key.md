# Create an Account and Get Your API Key

This guide walks you through creating an Exa account, locating your API key, understanding how billing works, and running a first smoke test against the live API. By the end you will have a working key and a confirmed connection to `https://api.exa.ai`.

## Summary

The [Exa API](https://exa.ai) is a neural web search engine. Every request is authenticated with an API key that you create in the [Exa dashboard](https://dashboard.exa.ai). Exa uses **usage-based pricing**: every API response includes a `costDollars` object so you can see exactly what each call cost. This page covers account creation, key management, billing basics, and verification.

## Core concept: the API key

An API key is a secret string that identifies and authorizes your account on every request. Exa sends it in the HTTP header `x-api-key`. The key:

- Maps every request to your account for billing and rate limiting.
- Is a **secret** — anyone holding it can spend your credits. Treat it like a password.
- Can be rotated or revoked from the dashboard at any time.

## When it matters

You need a key before you can make a single call. You will also revisit key management when you:

- Move from local development to production (use separate keys per environment).
- Suspect a key has leaked (rotate immediately).
- Want to track or cap spend per team or project (use distinct keys).

## Step 1 — Create your account

1. Open [https://dashboard.exa.ai](https://dashboard.exa.ai) in your browser.
2. Sign up with your email address or a supported single sign-on provider (such as Google).
3. Verify your email if prompted.
4. Complete any onboarding questions to reach the dashboard home.

## Step 2 — Find your API key

1. In the dashboard, open the **API Keys** section (commonly under a settings or developer area).
2. Click **Create API Key** (or copy the default key that was generated for you).
3. Give the key a descriptive name, for example `local-dev` or `prod-backend`, so you can tell keys apart later.
4. Copy the key immediately and store it somewhere safe. Secrets are often shown in full only once.

> Verification needed: confirm the exact dashboard navigation labels with [https://docs.exa.ai](https://docs.exa.ai).

A typical Exa key is a long opaque string. In this documentation we always represent it as `your_api_key_here` or read it from an environment variable like `EXA_API_KEY`. **Never paste a real key into source code, docs, or chat.**

## Step 3 — Understand free credits and billing

Exa uses **usage-based pricing**. You are charged per request based on the search type and the content you request (text, highlights, summaries, and so on).

| Concept | What it means |
|---|---|
| Free credits | New accounts typically receive starter credits to test the API. |
| Usage-based billing | After free credits, you pay per request according to your plan. |
| `costDollars` | Every API response includes the exact cost of that call. |
| Spend tracking | The dashboard shows aggregate usage and remaining credits. |

> Verification needed: confirm the exact free credit amount and per-request prices at [https://docs.exa.ai](https://docs.exa.ai) and your dashboard billing page. Do not rely on a hardcoded dollar figure here.

## Step 4 — Check your spend

You can monitor cost in two complementary ways.

**1. In the dashboard.** The dashboard's usage/billing page shows aggregate spend, remaining credits, and usage over time.

**2. In every response.** Each API response contains a `costDollars` object. Inspect it programmatically to track spend in real time:

```json
{
  "requestId": "abc-123",
  "resolvedSearchType": "neural",
  "results": [],
  "searchTime": 412.5,
  "costDollars": {
    "total": 0.005,
    "search": { "neural": 0.005 }
  }
}
```

Logging `costDollars.total` for every call lets you build your own per-feature or per-customer cost reports without waiting for the dashboard to aggregate.

## Step 5 — Smoke test with curl

Before writing any code, confirm the key works. Export the key into your shell so it never appears in your command history as plain text:

```bash
export EXA_API_KEY="your_api_key_here"

curl -s -X POST https://api.exa.ai/search \
  -H "x-api-key: $EXA_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"query":"latest research on LLMs","numResults":3,"type":"auto","contents":{"text":true}}'
```

A successful response is JSON containing a `requestId`, a `results` array, a `searchTime`, and a `costDollars` object. If you see results, your key works.

If instead you receive:

```json
{ "requestId": "...", "error": "Invalid API key", "tag": "INVALID_API_KEY" }
```

then the key is missing, mistyped, or revoked. See the [Authentication](./02-authentication.md) page for a full breakdown.

## Common mistakes

| Mistake | Symptom | Fix |
|---|---|---|
| Pasting the key into code | Key leaks via version control | Use environment variables (see [04-environment-variables.md](./04-environment-variables.md)) |
| Copying extra whitespace | 401 `INVALID_API_KEY` | Re-copy the key cleanly |
| Using a revoked key | 401 `INVALID_API_KEY` | Create a fresh key in the dashboard |
| Sharing one key everywhere | Hard to track or revoke | Create one key per environment/project |
| Ignoring `costDollars` | Surprise bills | Log cost on every call |

## Best practices

- Create **separate keys** for local, staging, and production.
- Name keys clearly so you know what each one is for.
- Rotate keys on a schedule and immediately if one leaks.
- Store keys in a secret manager in production, not in plain `.env` files committed to git.
- Log `costDollars.total` to monitor spend continuously.

## Production notes

In production, never read the key from a file checked into source control. Use your platform's secret manager (AWS Secrets Manager, GCP Secret Manager, Vault, or your hosting provider's secret store), inject the key as an environment variable at runtime, and restrict who can view it. Set up billing alerts and aggregate `costDollars` from your logs so a runaway loop cannot quietly burn through credits. See [06-production-setup.md](./06-production-setup.md) and the [production patterns](../05-production-patterns/) section for details.

## Next steps

- [Authentication](./02-authentication.md) — the `x-api-key` header in depth.
- [Your first request](./03-first-request.md) — full curl and SDK examples.
- [Environment variables](./04-environment-variables.md) — managing `EXA_API_KEY` safely.
