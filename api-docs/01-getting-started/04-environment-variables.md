# Environment Variables

This page shows how to store and load your Exa API key as the environment variable `EXA_API_KEY` so it never appears in source code, plus how to manage separate keys per environment and keep secrets out of version control.

## Summary

Store your key in the environment variable `EXA_API_KEY`. Load it from a `.env` file in development (via `python-dotenv` or Node's `dotenv`) or from shell exports, and from a secret manager in production. Commit a `.env.example` (no real values) and add `.env` to `.gitignore`. Use a different key for each environment.

## Core concept: keep secrets out of code

A secret in source code is a secret you have lost control of — it lands in git history, code review tools, backups, and CI logs. The standard fix is to read the secret from the process environment at runtime:

- **Code** references `EXA_API_KEY` by name only.
- **The value** is supplied by the environment (a `.env` file in dev, a secret manager in prod).

This means the same code runs in every environment; only the injected value changes.

## When it matters

- The moment you write your first script — never inline the key.
- Whenever you have more than one environment (local, staging, prod).
- Before pushing to any remote repository.

## The `.env` file

Create a file named `.env` in your project root:

```bash
# .env  (NEVER commit this file)
EXA_API_KEY=your_api_key_here
```

### `.env.example` (commit this one)

Commit a template with the variable names but no real values so teammates know what to set:

```bash
# .env.example  (safe to commit)
# Copy this file to .env and fill in your real key from https://dashboard.exa.ai
EXA_API_KEY=your_api_key_here
```

## Add `.env` to `.gitignore`

This is the single most important step. Add these lines to `.gitignore` **before** your first commit:

```gitignore
# Secrets
.env
.env.local
.env.*.local

# Keep the template
!.env.example
```

If a `.env` was ever committed, removing it later is not enough — the key remains in git history and must be treated as compromised and rotated.

## Loading the key

### Shell export (quick, no file)

```bash
export EXA_API_KEY="your_api_key_here"
# Now any process started from this shell can read it
python my_script.py
```

To persist across sessions, add the export to `~/.zshrc` or `~/.bashrc` — but a `.env` file scoped to the project is usually cleaner and avoids polluting your global shell.

### Python — python-dotenv

```bash
pip install python-dotenv
```

```python
import os
from dotenv import load_dotenv
from exa_py import Exa

load_dotenv()  # reads .env into the environment

api_key = os.environ.get("EXA_API_KEY")
if not api_key:
    raise RuntimeError("EXA_API_KEY is not set. Copy .env.example to .env and add your key.")

exa = Exa(api_key)
```

### Node.js — dotenv

```bash
npm i dotenv
```

```javascript
import "dotenv/config"; // loads .env into process.env
import Exa from "exa-js";

const apiKey = process.env.EXA_API_KEY;
if (!apiKey) {
  throw new Error("EXA_API_KEY is not set. Copy .env.example to .env and add your key.");
}

const exa = new Exa(apiKey);
```

> Modern Node (v20.6+) can also load a file with `node --env-file=.env script.js`, avoiding the `dotenv` dependency. Use whichever fits your toolchain.

## Per-environment keys

Create a separate key in the [dashboard](https://dashboard.exa.ai) for each environment, and inject the right one per deployment:

| Environment | Variable source | Example key name |
|---|---|---|
| Local dev | `.env` file (gitignored) | `local-dev` |
| CI / tests | CI secret store | `ci-tests` |
| Staging | Secret manager / host env | `staging` |
| Production | Secret manager / host env | `prod-backend` |

Benefits:

- A leaked dev key cannot touch production spend.
- You can revoke or rotate one environment without breaking the others.
- Dashboard usage can be attributed per environment.

You can also use distinctly named variables per environment if you prefer (for example `EXA_API_KEY` everywhere but with different injected values), or environment-specific files like `.env.staging` and `.env.production` selected at build/deploy time.

## Common mistakes

| Mistake | Consequence | Fix |
|---|---|---|
| Committing `.env` | Key leaks into git history | Gitignore it before first commit; rotate if leaked |
| No validation when var is missing | App sends empty key → 401 | Check at startup and fail fast |
| Reusing one key everywhere | Hard to revoke/track | One key per environment |
| Putting real values in `.env.example` | Defeats the template's purpose | Use placeholders only |
| Hardcoding key as a "temporary" test | It is never temporary | Always use the env var |

## Best practices

- Add `.env` to `.gitignore` **first**, then create `.env`.
- Commit `.env.example` so onboarding is one copy-and-fill step.
- Validate `EXA_API_KEY` at startup; fail with a clear, actionable message.
- Use a separate key per environment.
- In production, prefer a secret manager over a `.env` file on disk.

## Production notes

`.env` files are fine for local development but are not a production secret strategy. In production, load `EXA_API_KEY` from a secret manager (AWS Secrets Manager, GCP Secret Manager, HashiCorp Vault, or your host's secret store) and inject it as an environment variable at runtime. Restrict read access, enable rotation, and never write the resolved value to logs. See [06-production-setup.md](./06-production-setup.md) and the [production patterns](../05-production-patterns/) section.

## Next steps

- [Local development setup](./05-local-development-setup.md) — wire this into a runnable project.
- [Production setup](./06-production-setup.md) — secret managers and proxies.
