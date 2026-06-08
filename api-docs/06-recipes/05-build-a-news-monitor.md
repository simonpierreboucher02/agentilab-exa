# Recipe: Build a News Monitor

A scheduled monitor that watches a set of topics, fetches fresh news with `category:"news"` + `startPublishedDate`, deduplicates against previously seen URLs, and sends a digest via a Slack webhook (with an email fallback).

## Goal

- Run a periodic search for each watched topic, restricted to recent news.
- Track **seen** URLs in a local store so each article is reported once.
- Build a concise **digest** of only the new items.
- Deliver it to **Slack** (incoming webhook) or **email** (SMTP).
- Be safe to run on a cron/launchd schedule.

## Architecture

```mermaid
flowchart TD
    CRON[Scheduler] --> M[monitor.py]
    M --> L[Load seen.json]
    M --> S[For each topic: POST /search category=news + startPublishedDate]
    S --> D[Dedupe vs seen + within batch]
    D --> N{New items?}
    N -- yes --> DIG[Build digest]
    DIG --> SLK[Slack webhook]
    DIG --> EM[Email fallback]
    N -- no --> SKIP[Skip notification]
    D --> SAVE[Update seen.json]
```

## Prerequisites

```bash
export EXA_API_KEY="your-exa-key"
export SLACK_WEBHOOK_URL="https://hooks.slack.com/services/XXX/YYY/ZZZ"   # optional
# Email fallback (optional):
export SMTP_HOST="smtp.example.com"
export SMTP_PORT="587"
export SMTP_USER="bot@example.com"
export SMTP_PASS="app-password"
export DIGEST_TO="me@example.com"

pip install requests
```

## Full script

```python
# monitor.py
import os
import sys
import json
import smtplib
import pathlib
import datetime as dt
from email.mime.text import MIMEText
import requests

EXA_API_KEY = os.environ.get("EXA_API_KEY")
if not EXA_API_KEY:
    sys.exit("ERROR: set EXA_API_KEY.")

BASE_URL = "https://api.exa.ai"
HEADERS = {"x-api-key": EXA_API_KEY, "Content-Type": "application/json"}

# Topics to watch. Edit freely.
TOPICS = [
    "OpenAI product launch",
    "Anthropic Claude",
    "AI chip export controls",
]

SEEN_PATH = pathlib.Path(os.environ.get("SEEN_PATH", "seen.json"))
LOOKBACK_HOURS = int(os.environ.get("LOOKBACK_HOURS", "26"))  # slight overlap vs schedule
RESULTS_PER_TOPIC = int(os.environ.get("RESULTS_PER_TOPIC", "8"))


def iso_utc(ts):
    return ts.strftime("%Y-%m-%dT%H:%M:%S.000Z")


def load_seen():
    if SEEN_PATH.exists():
        try:
            return set(json.loads(SEEN_PATH.read_text()))
        except json.JSONDecodeError:
            return set()
    return set()


def save_seen(seen):
    # Keep the store bounded so it doesn't grow forever.
    trimmed = list(seen)[-5000:]
    SEEN_PATH.write_text(json.dumps(trimmed))


def search_news(topic, start_iso):
    body = {
        "query": topic,
        "type": "auto",
        "category": "news",
        "numResults": RESULTS_PER_TOPIC,
        "startPublishedDate": start_iso,
        "contents": {"summary": True},
    }
    try:
        resp = requests.post(f"{BASE_URL}/search", headers=HEADERS, json=body, timeout=30)
        resp.raise_for_status()
    except requests.exceptions.RequestException as exc:
        print(f"[warn] search failed for {topic!r}: {exc}", file=sys.stderr)
        return [], 0.0
    data = resp.json()
    cost = (data.get("costDollars") or {}).get("total", 0) or 0
    return data.get("results", []), cost


def collect_new():
    seen = load_seen()
    start_iso = iso_utc(dt.datetime.utcnow() - dt.timedelta(hours=LOOKBACK_HOURS))
    new_items = []
    batch_seen = set()
    total_cost = 0.0

    for topic in TOPICS:
        results, cost = search_news(topic, start_iso)
        total_cost += cost
        for r in results:
            url = r.get("url")
            if not url or url in seen or url in batch_seen:
                continue
            batch_seen.add(url)
            new_items.append({
                "topic": topic,
                "title": r.get("title") or "(untitled)",
                "url": url,
                "published": r.get("publishedDate") or "",
                "summary": (r.get("summary") or "").strip(),
            })

    # Mark everything we just saw as seen (even cross-topic duplicates).
    seen |= batch_seen
    save_seen(seen)
    return new_items, total_cost


def build_digest(items):
    today = dt.date.today().isoformat()
    lines = [f"*News digest — {today}* ({len(items)} new)"]
    by_topic = {}
    for it in items:
        by_topic.setdefault(it["topic"], []).append(it)
    for topic, group in by_topic.items():
        lines.append(f"\n*{topic}*")
        for it in group:
            published = it["published"][:10] if it["published"] else "n/a"
            lines.append(f"• <{it['url']}|{it['title']}>  _({published})_")
            if it["summary"]:
                lines.append(f"   {it['summary'][:240]}")
    return "\n".join(lines)


def send_slack(text):
    url = os.environ.get("SLACK_WEBHOOK_URL")
    if not url:
        return False
    try:
        resp = requests.post(url, json={"text": text}, timeout=15)
        resp.raise_for_status()
        return True
    except requests.exceptions.RequestException as exc:
        print(f"[warn] slack send failed: {exc}", file=sys.stderr)
        return False


def send_email(text):
    host = os.environ.get("SMTP_HOST")
    to = os.environ.get("DIGEST_TO")
    if not (host and to):
        return False
    msg = MIMEText(text)
    msg["Subject"] = f"News digest — {dt.date.today().isoformat()}"
    msg["From"] = os.environ.get("SMTP_USER", "monitor@localhost")
    msg["To"] = to
    try:
        with smtplib.SMTP(host, int(os.environ.get("SMTP_PORT", "587"))) as s:
            s.starttls()
            if os.environ.get("SMTP_USER"):
                s.login(os.environ["SMTP_USER"], os.environ.get("SMTP_PASS", ""))
            s.send_message(msg)
        return True
    except Exception as exc:
        print(f"[warn] email send failed: {exc}", file=sys.stderr)
        return False


def main():
    items, cost = collect_new()
    print(f"Found {len(items)} new items (cost ${cost:.4f}).")
    if not items:
        print("Nothing new — no notification sent.")
        return

    digest = build_digest(items)
    delivered = send_slack(digest) or send_email(digest)
    if not delivered:
        # No channel configured: print to stdout so cron mail / logs capture it.
        print(digest)


if __name__ == "__main__":
    main()
```

## Scheduling

### cron (Linux/macOS)

Run hourly. Note `LOOKBACK_HOURS=26` overlaps the schedule so nothing slips through; dedupe handles the overlap.

```cron
# crontab -e   (load env via a wrapper or set vars in the crontab)
0 * * * * EXA_API_KEY=... SLACK_WEBHOOK_URL=... /usr/bin/python3 /opt/monitor/monitor.py >> /var/log/news-monitor.log 2>&1
```

### launchd (macOS)

Save as `~/Library/LaunchAgents/ai.exa.newsmonitor.plist` and `launchctl load` it.

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>ai.exa.newsmonitor</string>
  <key>ProgramArguments</key>
  <array>
    <string>/usr/bin/python3</string>
    <string>/Users/you/monitor/monitor.py</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>EXA_API_KEY</key><string>your-key</string>
    <key>SLACK_WEBHOOK_URL</key><string>https://hooks.slack.com/...</string>
    <key>SEEN_PATH</key><string>/Users/you/monitor/seen.json</string>
  </dict>
  <key>StartInterval</key><integer>3600</integer>
  <key>StandardErrorPath</key><string>/Users/you/monitor/err.log</string>
  <key>StandardOutPath</key><string>/Users/you/monitor/out.log</string>
</dict>
</plist>
```

## How to run (manually)

```bash
export EXA_API_KEY="..."
export SLACK_WEBHOOK_URL="..."
python monitor.py
```

## Sample output

```
Found 3 new items (cost $0.0120).
```

And in Slack:

```
News digest — 2026-05-31 (3 new)

OpenAI product launch
• OpenAI ships new model tier  (2026-05-30)
   The company announced a faster, cheaper tier aimed at high-volume apps…

Anthropic Claude
• Claude gains new enterprise features  (2026-05-31)
```

## Cost notes

- Cost scales with `len(TOPICS) x RESULTS_PER_TOPIC` per run, plus the `summary` add-on per result. Drop `summary` to cut cost, or lower `RESULTS_PER_TOPIC`.
- Each run accumulates `costDollars.total` across topic searches; the script prints the per-run total.
- A short `LOOKBACK_HOURS` window keeps result counts small and cheap; dedupe prevents re-billing logic but you still pay for each search.

## Extension ideas

- Move `TOPICS` and the seen-store into SQLite for multiple monitors.
- Add per-topic `includeDomains` to focus on trusted outlets.
- Add a relevance gate (drop results below a `score` threshold) before notifying.
- Post a daily roll-up instead of hourly pings by buffering items.

## Pitfalls

- **`startPublishedDate` needs full ISO 8601 with `Z`.** The `iso_utc()` helper formats it correctly.
- **Schedule overlap is intentional** — set `LOOKBACK_HOURS` a bit larger than your interval and rely on dedupe so a late-indexed article isn't missed.
- **`publishedDate` can be missing or imprecise** for some sources; don't assume strict ordering.
- **Don't let `seen.json` grow unbounded** — the script trims to the last 5000 URLs.
- **Run the first execution quietly** (large initial window will flag everything as "new"); seed the store with a wide lookback once, or expect a big first digest.
