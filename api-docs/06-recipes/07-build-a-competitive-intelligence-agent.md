# Recipe: Build a Competitive Intelligence Agent

Track N competitors on a schedule: run targeted searches, fetch their pricing/feature pages with `/contents`, detect changes versus the previous run, summarize the deltas with an LLM, and alert.

## Goal

For each competitor, on every scheduled run:

- Search for fresh news/announcements (`category:"news"` + `startPublishedDate`).
- Fetch the **current** text of watched pages (pricing, features) via `/contents` with `livecrawl`.
- Compare against the **last stored snapshot** (content hash + diff).
- When something changed, **summarize the delta** with an LLM.
- **Alert** via Slack webhook with a per-competitor digest.

## Architecture

```mermaid
flowchart TD
    CRON[Scheduler] --> AG[ci_agent.py]
    AG --> ST[Load state.json - last hashes/texts]
    AG --> LOOP{For each competitor}
    LOOP --> NWS[POST /search category=news + startPublishedDate]
    LOOP --> PG[POST /contents livecrawl=always for watched pages]
    PG --> HASH[Hash page text]
    HASH --> CMP{Hash changed?}
    CMP -- yes --> DIFF[Compute text diff]
    DIFF --> SUM[LLM: summarize delta]
    CMP -- no --> NOOP[No change]
    NWS --> COL[Collect new headlines]
    SUM --> ALERT[Build per-competitor digest]
    COL --> ALERT
    ALERT --> SLK[Slack webhook]
    AG --> SAVE[Save state.json]
```

## Design notes

- **State store:** a JSON file mapping `competitor -> {page_url -> {hash, text, fetched_at}}` plus a set of seen news URLs. Swap for SQLite/Redis in production.
- **Change detection:** SHA-256 of normalized page text. Cheap and robust to formatting noise if you normalize whitespace first.
- **Diffing:** Python's `difflib.unified_diff` on line-split text; feed a bounded diff to the LLM for a human summary.
- **Freshness:** `/contents` with `livecrawl="always"` guarantees current page text rather than a cached copy.
- **Idempotency:** alerts fire only on real changes, so re-runs are safe.

## Prerequisites

```bash
export EXA_API_KEY="your-exa-key"
export OPENAI_API_KEY="your-openai-key"
export SLACK_WEBHOOK_URL="https://hooks.slack.com/services/XXX/YYY/ZZZ"   # optional
pip install requests openai
```

## Full script

```python
# ci_agent.py
import os
import sys
import json
import re
import hashlib
import pathlib
import difflib
import datetime as dt
import requests
from openai import OpenAI

EXA_API_KEY = os.environ.get("EXA_API_KEY")
OPENAI_API_KEY = os.environ.get("OPENAI_API_KEY")
if not EXA_API_KEY:
    sys.exit("ERROR: set EXA_API_KEY.")
if not OPENAI_API_KEY:
    sys.exit("ERROR: set OPENAI_API_KEY.")

BASE_URL = "https://api.exa.ai"
HEADERS = {"x-api-key": EXA_API_KEY, "Content-Type": "application/json"}
llm = OpenAI(api_key=OPENAI_API_KEY)
MODEL = "gpt-4o-mini"

STATE_PATH = pathlib.Path(os.environ.get("CI_STATE_PATH", "ci_state.json"))

# Configure competitors and the pages to watch.
COMPETITORS = {
    "Acme AI": {
        "name_query": "Acme AI",
        "pages": [
            "https://acme.example.com/pricing",
            "https://acme.example.com/features",
        ],
    },
    "Globex": {
        "name_query": "Globex platform",
        "pages": [
            "https://globex.example.com/pricing",
        ],
    },
}

NEWS_LOOKBACK_DAYS = int(os.environ.get("NEWS_LOOKBACK_DAYS", "7"))


# --------------------------------------------------------------------------- #
# State
# --------------------------------------------------------------------------- #
def load_state():
    if STATE_PATH.exists():
        try:
            return json.loads(STATE_PATH.read_text())
        except json.JSONDecodeError:
            pass
    return {"pages": {}, "seen_news": []}


def save_state(state):
    state["seen_news"] = state["seen_news"][-5000:]
    STATE_PATH.write_text(json.dumps(state, indent=2, ensure_ascii=False))


# --------------------------------------------------------------------------- #
# Exa calls
# --------------------------------------------------------------------------- #
def days_ago_iso(days):
    d = dt.datetime.utcnow() - dt.timedelta(days=days)
    return d.strftime("%Y-%m-%dT%H:%M:%S.000Z")


def fetch_pages(urls):
    """Return {url: text} using a forced live crawl for freshness."""
    if not urls:
        return {}
    body = {"urls": urls, "text": True, "livecrawl": "always"}
    try:
        resp = requests.post(f"{BASE_URL}/contents", headers=HEADERS, json=body, timeout=90)
        resp.raise_for_status()
    except requests.exceptions.RequestException as exc:
        print(f"[warn] contents failed: {exc}", file=sys.stderr)
        return {}
    out = {}
    for r in resp.json().get("results", []):
        out[r.get("url")] = r.get("text") or ""
    return out


def fetch_news(query, start_iso, num=6):
    body = {
        "query": f"{query} announcement update launch",
        "type": "auto",
        "category": "news",
        "numResults": num,
        "startPublishedDate": start_iso,
        "contents": {"summary": True},
    }
    try:
        resp = requests.post(f"{BASE_URL}/search", headers=HEADERS, json=body, timeout=30)
        resp.raise_for_status()
    except requests.exceptions.RequestException as exc:
        print(f"[warn] news search failed for {query!r}: {exc}", file=sys.stderr)
        return []
    return resp.json().get("results", [])


# --------------------------------------------------------------------------- #
# Change detection
# --------------------------------------------------------------------------- #
def normalize(text):
    return re.sub(r"\s+", " ", text or "").strip()


def text_hash(text):
    return hashlib.sha256(normalize(text).encode("utf-8")).hexdigest()


def make_diff(old, new, max_lines=80):
    old_lines = normalize(old).split(". ")
    new_lines = normalize(new).split(". ")
    diff = list(difflib.unified_diff(old_lines, new_lines, lineterm="", n=1))
    # Keep only changed lines, bounded.
    changes = [d for d in diff if d.startswith(("+", "-")) and not d.startswith(("+++", "---"))]
    return "\n".join(changes[:max_lines])


def summarize_delta(competitor, url, diff_text):
    prompt = (
        f"A watched page for competitor '{competitor}' ({url}) changed. "
        "Below is a unified diff of the page text (- old, + new). Summarize what "
        "materially changed in 1-3 bullet points (e.g. price changes, new "
        "features, removed plans). Ignore cosmetic edits. If nothing material "
        "changed, say 'No material change.'\n\n"
        f"DIFF:\n{diff_text}"
    )
    resp = llm.chat.completions.create(
        model=MODEL,
        messages=[{"role": "user", "content": prompt}],
        temperature=0.2,
    )
    return resp.choices[0].message.content.strip()


# --------------------------------------------------------------------------- #
# Alerting
# --------------------------------------------------------------------------- #
def send_slack(text):
    url = os.environ.get("SLACK_WEBHOOK_URL")
    if not url:
        print("\n[no SLACK_WEBHOOK_URL — printing digest]\n" + text)
        return
    try:
        requests.post(url, json={"text": text}, timeout=15).raise_for_status()
    except requests.exceptions.RequestException as exc:
        print(f"[warn] slack failed: {exc}\n{text}", file=sys.stderr)


# --------------------------------------------------------------------------- #
# Main run
# --------------------------------------------------------------------------- #
def run():
    state = load_state()
    page_state = state["pages"]
    seen_news = set(state["seen_news"])
    start_iso = days_ago_iso(NEWS_LOOKBACK_DAYS)

    digest_sections = []

    for competitor, cfg in COMPETITORS.items():
        section = []

        # --- page change detection ---
        current = fetch_pages(cfg["pages"])
        for url, text in current.items():
            if not text:
                continue
            new_hash = text_hash(text)
            prev = page_state.get(url, {})
            old_hash = prev.get("hash")
            old_text = prev.get("text", "")

            if old_hash and old_hash != new_hash:
                diff = make_diff(old_text, text)
                summary = summarize_delta(competitor, url, diff)
                if "no material change" not in summary.lower():
                    section.append(f"*Page changed:* <{url}|{url}>\n{summary}")
            # Update snapshot regardless.
            page_state[url] = {
                "hash": new_hash,
                "text": text[:20000],   # cap stored text
                "fetched_at": dt.datetime.utcnow().isoformat() + "Z",
            }

        # --- news ---
        for r in fetch_news(cfg["name_query"], start_iso):
            url = r.get("url")
            if not url or url in seen_news:
                continue
            seen_news.add(url)
            title = r.get("title") or "(untitled)"
            section.append(f"*News:* <{url}|{title}>")

        if section:
            digest_sections.append(f"### {competitor}\n" + "\n".join(section))

    # persist
    state["pages"] = page_state
    state["seen_news"] = list(seen_news)
    save_state(state)

    if digest_sections:
        header = f"*Competitive Intelligence — {dt.date.today().isoformat()}*"
        send_slack(header + "\n\n" + "\n\n".join(digest_sections))
        print(f"Alerted on {len(digest_sections)} competitor(s).")
    else:
        print("No changes detected — no alert sent.")


if __name__ == "__main__":
    run()
```

## Scheduling

Run daily via cron:

```cron
30 8 * * * EXA_API_KEY=... OPENAI_API_KEY=... SLACK_WEBHOOK_URL=... CI_STATE_PATH=/opt/ci/ci_state.json /usr/bin/python3 /opt/ci/ci_agent.py >> /var/log/ci-agent.log 2>&1
```

On macOS, use a launchd plist with `StartCalendarInterval` (see recipe 05 for the plist pattern).

## How to run (manually)

```bash
export EXA_API_KEY="..."
export OPENAI_API_KEY="..."
export SLACK_WEBHOOK_URL="..."     # optional; prints to stdout if unset
python ci_agent.py
```

The **first run** establishes the baseline snapshot and will not report page changes (no prior hash), only news.

## Sample output

Slack alert on a second run:

```
Competitive Intelligence — 2026-05-31

### Acme AI
Page changed: https://acme.example.com/pricing
- Pro plan increased from $49 to $59/month
- Added a new "Team" tier at $99/month

News: Acme AI launches enterprise SSO — https://news.example.com/acme-sso

### Globex
News: Globex partners with BigCloud — https://news.example.com/globex-bigcloud
```

## Cost notes

- Page monitoring uses `/contents` with `livecrawl="always"` — the most expensive contents mode — once per watched page per run. Keep the watch list focused.
- News uses one `/search` (with `summary`) per competitor per run. Read `costDollars.total` from each response to track spend.
- LLM delta summaries fire **only when a hash changes**, so steady-state runs cost almost nothing on the model side.

## Extension ideas

- Store snapshots in object storage and keep a full change history per page.
- Add a screenshot diff for visually-heavy pages.
- Classify deltas (pricing / feature / messaging) and route to different channels.
- Add a weekly roll-up summarizing all competitor moves.
- Use `/findSimilar` (recipe 08) to auto-discover new competitors to add to the watch list.

## Pitfalls

- **Whitespace/boilerplate churn causes false positives.** Normalize text before hashing (the example does).
- **`livecrawl="always"` can fail or return empty** for JS-heavy pages — skip empty results so you don't wipe a good snapshot.
- **Don't overwrite a snapshot with empty text** — the example only updates when `text` is non-empty.
- **Bound stored text and seen-news lists** so the state file stays small.
- **Rate limits:** stagger competitors or add backoff if you watch many pages.
- **Diff granularity matters** — splitting on sentences (`. `) gives more readable diffs than raw lines for prose pages.
