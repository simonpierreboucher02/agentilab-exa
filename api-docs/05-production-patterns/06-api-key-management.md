# API Key Management

How to store, separate, rotate, and protect Exa API keys (`x-api-key` for `https://api.exa.ai`) in production: secret managers, per-environment keys, rotation, least privilege, leaked-key detection, `.gitignore`, and pre-commit secret scanning.

## Summary

The Exa API key is a single bearer secret: whoever holds it can spend your money. Manage it like any production credential — load it from a secret manager (never hardcode), use distinct keys per environment (dev/staging/prod), rotate on a schedule and immediately on suspected exposure, scope access to the minimum, and put automated guards in place (`.gitignore`, pre-commit scanning, secret-scanning alerts) so a key never lands in source control. The cardinal rule: the key lives in the environment/secret store, **never in code, logs, or the frontend**.

## Why it matters

- **Direct financial exposure.** A leaked Exa key can be used by anyone to run up unlimited usage-based cost.
- **Blast radius.** Sharing one key across all environments means a single leak compromises everything and forces a disruptive rotation.
- **Detection lag.** Keys committed to Git or printed in logs often sit exposed for a long time before discovery.

## Loading keys — never hardcode

Read the key from the environment or a secret manager at runtime. Never embed it in source, config files committed to VCS, container images, or frontend bundles.

```python
import os
EXA_API_KEY = os.environ["EXA_API_KEY"]   # fail fast if missing; never a default literal
```

```ts
const EXA_API_KEY = process.env.EXA_API_KEY;
if (!EXA_API_KEY) throw new Error("EXA_API_KEY is not set");
```

Local development: use a `.env` file that is **gitignored** (load via `python-dotenv` / `dotenv`). Never commit `.env`.

## Secret managers

Use a managed secret store in production rather than plain environment variables baked into deploy configs.

| Tool | How to use |
|------|------------|
| **AWS Secrets Manager** | Store as `prod/exa/api_key`; fetch at startup via SDK; rotate via Lambda |
| **GCP Secret Manager** | Store as `exa-api-key-prod`; `gcloud secrets versions access`; IAM-scoped |
| **HashiCorp Vault** | KV path `secret/exa/prod`; dynamic lease + audit log; auto-renew |
| **Doppler** | Project/config per env; injects as env at runtime; built-in rotation/sync |
| **Kubernetes Secrets** | Mount as env/volume; encrypt at rest (KMS); restrict RBAC |
| **Azure Key Vault** | Store as secret; access via managed identity |

Example — AWS Secrets Manager (Python):

```python
import boto3, json

def load_exa_key() -> str:
    client = boto3.client("secretsmanager")
    resp = client.get_secret_value(SecretId="prod/exa/api_key")
    return json.loads(resp["SecretString"])["EXA_API_KEY"]

EXA_API_KEY = load_exa_key()
```

Example — GCP Secret Manager (Node):

```ts
import { SecretManagerServiceClient } from "@google-cloud/secret-manager";

async function loadExaKey(): Promise<string> {
  const client = new SecretManagerServiceClient();
  const [v] = await client.accessSecretVersion({
    name: "projects/my-proj/secrets/exa-api-key-prod/versions/latest",
  });
  return v.payload!.data!.toString();
}
```

Cache the fetched secret in memory; refetch on rotation (e.g., on a timer or on the first `401 INVALID_API_KEY` after a known rotation).

## Environment separation (dev / staging / prod)

Use a **different Exa key per environment**. This isolates blast radius and lets you attribute and cap cost per environment.

| Environment | Secret name | Notes |
|-------------|-------------|-------|
| dev | `dev/exa/api_key` | Lowest budget; developers' machines |
| staging | `staging/exa/api_key` | Mirrors prod; CI integration tests |
| prod | `prod/exa/api_key` | Tight access; full monitoring/alerts |

- Never use the prod key in dev/CI.
- Scope each environment's cost budget and alerts separately (see `03-cost-control.md`).
- If Exa supports multiple keys per account, mint one per environment (and ideally per service). `> Verification needed: confirm multiple-key support at https://docs.exa.ai`.

## Rotation

Rotate keys on a schedule (e.g., every 90 days) and **immediately** on any suspected exposure. Aim for zero-downtime rotation: provision the new key, deploy, then revoke the old one.

### Rotation checklist

- [ ] Generate a new Exa key in the Exa dashboard (keep the old one active for now).
- [ ] Store the new key in the secret manager as a new version.
- [ ] Roll out the new key to all services (the manager's "latest" version, or a deploy).
- [ ] Verify production traffic succeeds on the new key (watch for `INVALID_API_KEY` errors → 0).
- [ ] Revoke/delete the old key in the Exa dashboard.
- [ ] Confirm no `401 INVALID_API_KEY` spike after revocation (would indicate a missed service).
- [ ] Record the rotation (date, who, reason) in your audit log.
- [ ] If rotation was due to a leak: invalidate the old key first, then investigate scope of exposure and review usage/billing for anomalies.

```mermaid
flowchart LR
    A[Create new key] --> B[Store new version in secret manager]
    B --> C[Deploy / point latest to new key]
    C --> D{401 errors == 0?}
    D -- yes --> E[Revoke old key]
    D -- no --> C
    E --> F[Audit log + verify]
```

## Least privilege

- Restrict who can read the prod secret (IAM/RBAC policy on the secret path).
- Services read the key; humans should rarely need direct access — prefer break-glass with audit.
- Separate keys per service where practical so revoking one doesn't disrupt others.
- Enable audit logging on the secret store (who accessed the key, when).

## Leaked-key detection

- **GitHub secret scanning / push protection** — enable on all repos; blocks commits containing detected secrets.
- **Monitor Exa billing/usage** for anomalies (sudden spikes → possible leak; tie into cost alerts from `03-cost-control.md`).
- **Watch for `INVALID_API_KEY` (401)** in logs in unexpected places — could indicate a key in use somewhere it shouldn't be, or a botched rotation.
- **Scan logs/artifacts** to ensure the key never appears (it must always be redacted — see `04-observability-and-logging.md`).
- If a key is exposed: **revoke it immediately**, rotate, and audit usage.

## `.gitignore` and pre-commit secret scanning

Add to `.gitignore`:

```gitignore
.env
.env.*
!.env.example
*.pem
*.key
secrets/
.envrc
```

Commit a `.env.example` with **placeholder** values (no real key) so contributors know what to set:

```dotenv
# .env.example
EXA_API_KEY=your-exa-api-key-here
```

Pre-commit secret scanning with `gitleaks`:

```yaml
# .pre-commit-config.yaml
repos:
  - repo: https://github.com/gitleaks/gitleaks
    rev: v8.18.0
    hooks:
      - id: gitleaks
```

```bash
pip install pre-commit
pre-commit install            # runs gitleaks on every commit
gitleaks detect --source .    # scan full history once
```

Other options: `detect-secrets` (Yelp), `trufflehog`, and CI jobs that fail the build if a secret is detected.

## Common mistakes

- **Hardcoding the key** in source, Dockerfiles, or committed config.
- **Committing `.env`** with a real key (then it's in Git history forever — must rotate even after deletion).
- **One key across all environments** — a dev leak takes down prod.
- **Never rotating** — long-lived keys maximize exposure window.
- **Logging the key** — redact all secret-named fields.
- **Shipping the key to the frontend** — see `05-security-best-practices.md`.
- **No push protection / pre-commit scanning** — relies on humans never making a mistake.
- **Deleting a leaked key from a file but not revoking it** — it's still valid until revoked in the dashboard.

## Best-practice checklist

- [ ] Key loaded from secret manager / env at runtime; never hardcoded.
- [ ] Distinct keys per environment (dev/staging/prod) with separate budgets.
- [ ] Secret-store access scoped via IAM/RBAC with audit logging.
- [ ] Scheduled rotation + immediate rotation on suspected leak (zero-downtime procedure).
- [ ] `.gitignore` covers `.env`/secrets; `.env.example` holds placeholders only.
- [ ] Pre-commit secret scanning (gitleaks/detect-secrets) + repo push protection enabled.
- [ ] Billing/usage anomaly alerts and `INVALID_API_KEY` monitoring in place.
- [ ] Key never appears in logs (redaction verified).

## AI-agent notes

- Agents should receive the Exa key only via the runtime environment of the backend they run in — never pass the key through prompts, tool arguments, or agent memory where it could be logged or echoed.
- If an agent platform persists conversation/tool logs, ensure the key is injected at the HTTP layer, outside anything the agent or its transcripts can capture.
- For multi-tenant agent platforms, prefer per-tenant or per-service keys so usage is attributable and a single tenant's incident can be contained by revoking one key.
