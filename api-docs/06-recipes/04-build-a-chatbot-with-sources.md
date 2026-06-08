# Recipe: Build a Chatbot with Sources

Build a grounded chatbot that answers questions with inline `[n]` citations and a sources list. We use Exa's `/answer` endpoint for one-shot grounded answers, and an Anthropic Claude tool-use loop for a multi-turn conversational version that calls Exa search on demand.

## Goal

- A **simple** mode: call `POST /answer` and render `answer` + `citations` as `[n]` references.
- A **conversational** mode: a Claude chat loop where the model decides when to call an `exa_search` tool, then grounds its reply in the returned results with inline citations.

## Architecture

```mermaid
flowchart TD
    U[User message] --> M{Mode}
    M -->|simple| A[POST /answer text=true]
    A --> AC[answer + citations]
    AC --> R1[Render n citations]

    M -->|chat| L[Claude with exa_search tool]
    L -->|tool_use| T[POST /search with contents]
    T --> L
    L --> R2[Answer with inline n + Sources]
```

## Prerequisites

```bash
export EXA_API_KEY="your-exa-key"
export ANTHROPIC_API_KEY="your-anthropic-key"   # for the chat mode
pip install requests exa-py anthropic
```

## Mode A — Simple grounded answer via `/answer`

The `/answer` endpoint runs the search + synthesis for you and returns citations.

```python
# answer_bot.py
import os
import sys
import json
import requests

EXA_API_KEY = os.environ.get("EXA_API_KEY")
if not EXA_API_KEY:
    sys.exit("ERROR: set EXA_API_KEY.")

BASE_URL = "https://api.exa.ai"
HEADERS = {"x-api-key": EXA_API_KEY, "Content-Type": "application/json"}


def answer(query, *, include_text=True, timeout=60):
    body = {"query": query, "text": include_text}
    try:
        resp = requests.post(f"{BASE_URL}/answer", headers=HEADERS, json=body, timeout=timeout)
        resp.raise_for_status()
    except requests.exceptions.HTTPError as exc:
        detail = exc.response.text if exc.response is not None else str(exc)
        raise requests.HTTPError(f"Exa /answer failed: {detail}") from exc
    return resp.json()


def render(result):
    answer_text = result.get("answer", "")
    citations = result.get("citations", [])
    lines = [answer_text, "", "Sources:"]
    for i, c in enumerate(citations, start=1):
        lines.append(f"  [{i}] {c.get('title') or c.get('url')} — {c.get('url')}")
    cost = (result.get("costDollars") or {}).get("total", 0)
    lines.append(f"\n(cost: ${cost})")
    return "\n".join(lines)


if __name__ == "__main__":
    q = " ".join(sys.argv[1:]) or "What is Exa and who builds it?"
    print(render(answer(q)))
```

Run:

```bash
python answer_bot.py "What recent funding has Anthropic raised?"
```

Sample output:

```
Anthropic raised a Series … round led by … [1]. The round valued the company at … [2].

Sources:
  [1] TechCrunch — https://techcrunch.com/...
  [2] Reuters — https://reuters.com/...

(cost: $0.01)
```

## Mode B — Conversational chatbot with Claude tool use

Here Claude holds the conversation and calls an `exa_search` tool whenever it needs fresh, grounded information. The tool returns numbered results; Claude is instructed to cite them inline as `[n]` and append a Sources list.

```python
# chatbot_sources.py
import os
import sys
import json
import requests
import anthropic

EXA_API_KEY = os.environ.get("EXA_API_KEY")
ANTHROPIC_API_KEY = os.environ.get("ANTHROPIC_API_KEY")
if not EXA_API_KEY:
    sys.exit("ERROR: set EXA_API_KEY.")
if not ANTHROPIC_API_KEY:
    sys.exit("ERROR: set ANTHROPIC_API_KEY.")

EXA_BASE = "https://api.exa.ai"
EXA_HEADERS = {"x-api-key": EXA_API_KEY, "Content-Type": "application/json"}
client = anthropic.Anthropic(api_key=ANTHROPIC_API_KEY)
MODEL = "claude-sonnet-4-5"

SYSTEM = (
    "You are a helpful research assistant. When a question needs current or "
    "factual web information, call the exa_search tool. Ground your answers in "
    "the returned results and cite them inline with [n] markers that correspond "
    "to the result numbers. End factual answers with a 'Sources:' list mapping "
    "each [n] to its title and URL. Never fabricate citations."
)

TOOLS = [{
    "name": "exa_search",
    "description": "Search the web for current information and return ranked, "
                   "numbered results with text snippets and URLs.",
    "input_schema": {
        "type": "object",
        "properties": {
            "query": {"type": "string", "description": "The search query."},
            "num_results": {"type": "integer", "default": 5},
        },
        "required": ["query"],
    },
}]


def exa_search(query, num_results=5):
    body = {
        "query": query,
        "type": "auto",
        "numResults": num_results,
        "contents": {"text": True, "highlights": True},
    }
    resp = requests.post(f"{EXA_BASE}/search", headers=EXA_HEADERS, json=body, timeout=30)
    resp.raise_for_status()
    results = resp.json().get("results", [])
    # Return a compact, numbered structure the model can cite.
    numbered = []
    for i, r in enumerate(results, start=1):
        snippet = (r.get("text") or "")[:1200]
        numbered.append({
            "n": i,
            "title": r.get("title"),
            "url": r.get("url"),
            "snippet": snippet,
        })
    return numbered


def run_turn(messages):
    """Drive one user turn, resolving any tool calls, return final text."""
    while True:
        resp = client.messages.create(
            model=MODEL,
            max_tokens=1500,
            system=SYSTEM,
            tools=TOOLS,
            messages=messages,
        )

        if resp.stop_reason == "tool_use":
            # Append the assistant's tool-call turn.
            messages.append({"role": "assistant", "content": resp.content})

            tool_results = []
            for block in resp.content:
                if block.type == "tool_use" and block.name == "exa_search":
                    args = block.input
                    try:
                        out = exa_search(args["query"], args.get("num_results", 5))
                        content = json.dumps(out)
                    except Exception as exc:
                        content = json.dumps({"error": str(exc)})
                    tool_results.append({
                        "type": "tool_result",
                        "tool_use_id": block.id,
                        "content": content,
                    })
            messages.append({"role": "user", "content": tool_results})
            continue  # loop back so Claude can use the results

        # No tool use: collect and return the text answer.
        text = "".join(b.text for b in resp.content if b.type == "text")
        messages.append({"role": "assistant", "content": resp.content})
        return text


def main():
    print("Grounded chatbot (Ctrl-C to quit). Ask me anything.\n")
    messages = []
    try:
        while True:
            user = input("you> ").strip()
            if not user:
                continue
            messages.append({"role": "user", "content": user})
            answer = run_turn(messages)
            print(f"\nbot> {answer}\n")
    except (KeyboardInterrupt, EOFError):
        print("\nbye")


if __name__ == "__main__":
    main()
```

## How to run

```bash
export EXA_API_KEY="..."
export ANTHROPIC_API_KEY="..."
python chatbot_sources.py
```

Sample session:

```
you> what's the latest on the EU AI Act enforcement timeline?

bot> The EU AI Act entered into force in 2024, with obligations phasing in over
several stages [1]. Bans on prohibited systems applied first, followed by
general-purpose AI rules [2].

Sources:
  [1] EU AI Act Overview — https://example.eu/ai-act
  [2] GPAI Timeline — https://example.eu/gpai
```

## Cost notes

- `/answer` returns `costDollars` covering its internal search + synthesis — read `result["costDollars"]`.
- In chat mode you pay Exa per `/search` call plus Anthropic tokens for each model turn. Tool-use loops can make several searches per question; cap `num_results` and keep snippets short (the example trims to 1200 chars).
- Persisting the full `messages` history grows token cost each turn; truncate or summarize old turns for long sessions.

## Extension ideas

- Use Mode A (`/answer`) as the tool itself, so Claude gets pre-synthesized cited answers.
- Add Anthropic prompt caching on the `system` block to cut repeated-token cost.
- Render citations as clickable Markdown links in a web UI.
- Add `category="news"` + `startPublishedDate` to the tool for freshness on current-events questions.

## Pitfalls

- **The tool-use loop must continue until `stop_reason != "tool_use"`** — returning after the first response would drop the grounded answer.
- **Always append both the assistant tool-call turn and the matching `tool_result`** in the correct order, or the API rejects the next call.
- **Citation numbers must match the tool output.** Returning a numbered `n` field (as here) keeps the model's `[n]` aligned with the actual sources.
- **Handle tool errors gracefully** by returning an `{"error": ...}` payload so the model can recover instead of crashing the loop.
