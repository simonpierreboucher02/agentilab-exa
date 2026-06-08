# Links & Resources

Curated links for working with the Exa API. URLs marked **Verification needed** should be confirmed before relying on them — repo paths and product URLs can change.

---

## Official

| Resource | URL | Notes |
|----------|-----|-------|
| Documentation | https://docs.exa.ai | API reference, guides, parameters. Primary source of truth. |
| Dashboard | https://dashboard.exa.ai | Create/rotate API keys, view usage and spend. |
| Pricing | https://exa.ai/pricing | Usage-based pricing; reconcile with `costDollars` in responses. |
| Website | https://exa.ai | Product overview and links. |
| API base URL | https://api.exa.ai | Endpoints: `POST /search`, `/contents`, `/findSimilar`, `/answer`, `/research/v1`. |

---

## SDKs

| SDK | Install | Repository | Notes |
|-----|---------|------------|-------|
| Python (`exa-py`) | `pip install exa-py` | https://github.com/exa-labs/exa-py | Verification needed: confirm repo owner/name. Import via `from exa_py import Exa`. |
| JavaScript/TypeScript (`exa-js`) | `npm i exa-js` | https://github.com/exa-labs/exa-js | Verification needed: confirm repo owner/name. |

> Verification needed: the GitHub organization for Exa's open-source repos (e.g. `exa-labs`) — confirm via links on https://docs.exa.ai.

---

## Tooling & integrations

| Resource | URL | Notes |
|----------|-----|-------|
| Official MCP server (`exa-mcp-server`) | https://github.com/exa-labs/exa-mcp-server | Model Context Protocol server exposing Exa search to agents/tools. Verification needed: confirm repo path. |
| Websets | https://exa.ai/websets | Curated, continuously-updated sets of web entities. Verification needed: confirm product URL and docs location. |

---

## Learning & updates

| Resource | URL | Notes |
|----------|-----|-------|
| Blog | https://exa.ai/blog | Product news and announcements. Verification needed: confirm path. |
| Changelog / release notes | (see docs) | Verification needed: locate Exa's official changelog via https://docs.exa.ai. Track observed changes locally using `08-reference/04-changelog-template.md`. |

---

## This documentation set

| Section | Path |
|---------|------|
| Test strategy | `07-testing/01-test-strategy.md` |
| Mock API responses | `07-testing/02-mock-api-responses.md` |
| Unit tests | `07-testing/03-unit-tests.md` |
| Integration tests | `07-testing/04-integration-tests.md` |
| Search-quality evaluation | `07-testing/05-evaluation-of-search-quality.md` |
| Glossary | `08-reference/01-glossary.md` |
| FAQ | `08-reference/02-faq.md` |
| Troubleshooting | `08-reference/03-troubleshooting.md` |
| Changelog template | `08-reference/04-changelog-template.md` |

---

## Quick start references

Set your key once:

```bash
export EXA_API_KEY="sk-..."   # never commit
```

Minimal search via raw HTTP:

```bash
curl -s https://api.exa.ai/search \
  -H "x-api-key: $EXA_API_KEY" -H "content-type: application/json" \
  -d '{"query":"exa api","type":"auto","numResults":3}'
```

Python SDK:

```python
from exa_py import Exa
exa = Exa(os.environ["EXA_API_KEY"])
results = exa.search("exa api", type="auto", num_results=3)
```

> Verification needed: exact SDK method names and signatures — confirm at https://docs.exa.ai.
