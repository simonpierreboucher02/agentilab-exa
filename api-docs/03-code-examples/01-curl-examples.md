# curl Examples — Exa API

This page contains complete, copy-pasteable `curl` commands for every core Exa
endpoint. Every command:

- Reads your API key from the `EXA_API_KEY` environment variable (never hardcode it).
- Sends the required headers (`x-api-key`, `Content-Type: application/json`).
- Pipes the JSON response through [`jq`](https://stedolan.github.io/jq/) so you can
  extract exactly the fields you need.

## Prerequisites

```bash
# Set your key once per shell session (or add it to ~/.bashrc / ~/.zshrc).
export EXA_API_KEY="your-exa-api-key-here"

# Verify it is set (prints the length, not the secret).
echo "EXA_API_KEY length: ${#EXA_API_KEY}"

# Optional but recommended: install jq for JSON parsing.
#   macOS:   brew install jq
#   Debian:  sudo apt-get install jq
```

> All endpoints share the base URL `https://api.exa.ai` and use `POST`.

---

## 1. Search (`POST /search`)

### 1a. Auto search with contents (text + highlights)

`type: "auto"` lets Exa pick between neural and keyword search automatically.

```bash
curl --fail-with-body --silent --show-error \
  --max-time 30 \
  --request POST "https://api.exa.ai/search" \
  --header "x-api-key: ${EXA_API_KEY}" \
  --header "Content-Type: application/json" \
  --data '{
    "query": "latest research on retrieval augmented generation",
    "type": "auto",
    "numResults": 5,
    "contents": { "text": true, "highlights": true }
  }' | jq '.'
```

Extract just the result URLs:

```bash
curl --fail-with-body --silent --show-error --max-time 30 \
  --request POST "https://api.exa.ai/search" \
  --header "x-api-key: ${EXA_API_KEY}" \
  --header "Content-Type: application/json" \
  --data '{"query":"retrieval augmented generation","type":"auto","numResults":5}' \
  | jq -r '.results[].url'
```

Print a compact title + URL table:

```bash
curl --fail-with-body --silent --show-error --max-time 30 \
  --request POST "https://api.exa.ai/search" \
  --header "x-api-key: ${EXA_API_KEY}" \
  --header "Content-Type: application/json" \
  --data '{"query":"retrieval augmented generation","type":"auto","numResults":5}' \
  | jq -r '.results[] | "\(.title)\n  \(.url)\n"'
```

Show what the request cost:

```bash
curl --fail-with-body --silent --show-error --max-time 30 \
  --request POST "https://api.exa.ai/search" \
  --header "x-api-key: ${EXA_API_KEY}" \
  --header "Content-Type: application/json" \
  --data '{"query":"retrieval augmented generation","type":"auto","numResults":5}' \
  | jq '.costDollars'
```

### 1b. Neural search

`type: "neural"` forces Exa's embeddings-based semantic search.

```bash
curl --fail-with-body --silent --show-error --max-time 30 \
  --request POST "https://api.exa.ai/search" \
  --header "x-api-key: ${EXA_API_KEY}" \
  --header "Content-Type: application/json" \
  --data '{
    "query": "blog posts about building developer tools",
    "type": "neural",
    "numResults": 10
  }' | jq -r '.resolvedSearchType, (.results[].url)'
```

### 1c. Keyword search

`type: "keyword"` performs a traditional keyword match.

```bash
curl --fail-with-body --silent --show-error --max-time 30 \
  --request POST "https://api.exa.ai/search" \
  --header "x-api-key: ${EXA_API_KEY}" \
  --header "Content-Type: application/json" \
  --data '{
    "query": "PostgreSQL VACUUM documentation",
    "type": "keyword",
    "numResults": 5
  }' | jq -r '.results[] | "\(.score) \(.url)"'
```

### 1d. Category filter

The `category` field restricts results to a content type (for example
`company`, `research paper`, `news`, `github`, `tweet`, `pdf`).

```bash
curl --fail-with-body --silent --show-error --max-time 30 \
  --request POST "https://api.exa.ai/search" \
  --header "x-api-key: ${EXA_API_KEY}" \
  --header "Content-Type: application/json" \
  --data '{
    "query": "transformer architecture improvements",
    "type": "auto",
    "category": "research paper",
    "numResults": 5,
    "contents": { "text": true }
  }' | jq -r '.results[] | "\(.title) — \(.url)"'
```

> Verification needed: confirm the full list of valid `category` values with https://docs.exa.ai

### 1e. Domain and date filters

You can restrict to / exclude specific domains and bound by publish or crawl date.

```bash
curl --fail-with-body --silent --show-error --max-time 30 \
  --request POST "https://api.exa.ai/search" \
  --header "x-api-key: ${EXA_API_KEY}" \
  --header "Content-Type: application/json" \
  --data '{
    "query": "open source vector database",
    "type": "auto",
    "numResults": 10,
    "includeDomains": ["github.com", "arxiv.org"],
    "excludeDomains": ["pinterest.com"],
    "startPublishedDate": "2024-01-01T00:00:00.000Z",
    "endPublishedDate": "2025-12-31T23:59:59.999Z",
    "contents": { "text": true, "highlights": true }
  }' | jq -r '.results[] | "\(.publishedDate // "no date")  \(.url)"'
```

> Verification needed: confirm exact filter field names (`includeDomains`,
> `startPublishedDate`, etc.) and ISO date format at https://docs.exa.ai

---

## 2. Contents (`POST /contents`)

Fetch the parsed text of one or more known URLs.

```bash
curl --fail-with-body --silent --show-error --max-time 30 \
  --request POST "https://api.exa.ai/contents" \
  --header "x-api-key: ${EXA_API_KEY}" \
  --header "Content-Type: application/json" \
  --data '{
    "urls": [
      "https://arxiv.org/abs/1706.03762",
      "https://exa.ai"
    ],
    "text": true
  }' | jq -r '.results[] | "=== \(.title) ===\n\(.url)\n\(.text[0:300])...\n"'
```

Just the cost:

```bash
curl --fail-with-body --silent --show-error --max-time 30 \
  --request POST "https://api.exa.ai/contents" \
  --header "x-api-key: ${EXA_API_KEY}" \
  --header "Content-Type: application/json" \
  --data '{"urls":["https://exa.ai"],"text":true}' \
  | jq '.costDollars'
```

---

## 3. Find Similar (`POST /findSimilar`)

Given a URL, find semantically similar pages.

```bash
curl --fail-with-body --silent --show-error --max-time 30 \
  --request POST "https://api.exa.ai/findSimilar" \
  --header "x-api-key: ${EXA_API_KEY}" \
  --header "Content-Type: application/json" \
  --data '{
    "url": "https://arxiv.org/abs/1706.03762",
    "numResults": 5
  }' | jq -r '.results[] | "\(.score)\t\(.url)"'
```

---

## 4. Answer (`POST /answer`)

Get a synthesized answer with citations.

```bash
curl --fail-with-body --silent --show-error --max-time 60 \
  --request POST "https://api.exa.ai/answer" \
  --header "x-api-key: ${EXA_API_KEY}" \
  --header "Content-Type: application/json" \
  --data '{
    "query": "What is the difference between neural and keyword search in Exa?",
    "text": true
  }' | jq '.'
```

Extract just the answer text:

```bash
curl --fail-with-body --silent --show-error --max-time 60 \
  --request POST "https://api.exa.ai/answer" \
  --header "x-api-key: ${EXA_API_KEY}" \
  --header "Content-Type: application/json" \
  --data '{"query":"What is Exa?","text":true}' \
  | jq -r '.answer'
```

Print the answer followed by its citation URLs:

```bash
curl --fail-with-body --silent --show-error --max-time 60 \
  --request POST "https://api.exa.ai/answer" \
  --header "x-api-key: ${EXA_API_KEY}" \
  --header "Content-Type: application/json" \
  --data '{"query":"What is Exa?","text":true}' \
  | jq -r '.answer, "\n--- Citations ---", (.citations[] | "- \(.title): \(.url)")'
```

---

## 5. Handling Errors

`--fail-with-body` makes `curl` exit non-zero on HTTP >= 400 **but still print the
response body**, so you can read Exa's `{ error, tag }` payload.

### 5a. 401 — Invalid API key

Run a request with a deliberately wrong key:

```bash
curl --silent --show-error --max-time 30 \
  --write-out "\nHTTP_STATUS:%{http_code}\n" \
  --request POST "https://api.exa.ai/search" \
  --header "x-api-key: this-is-not-a-valid-key" \
  --header "Content-Type: application/json" \
  --data '{"query":"test","type":"auto","numResults":1}'
```

Expected output (HTTP 401):

```json
{ "error": "Invalid API key", "tag": "INVALID_API_KEY" }
HTTP_STATUS:401
```

Parse the error tag programmatically:

```bash
curl --silent --max-time 30 \
  --request POST "https://api.exa.ai/search" \
  --header "x-api-key: this-is-not-a-valid-key" \
  --header "Content-Type: application/json" \
  --data '{"query":"test","type":"auto","numResults":1}' \
  | jq -r '.tag // "OK"'
```

### 5b. 400 — Invalid request body

Send a malformed body (missing required `query`):

```bash
curl --silent --show-error --max-time 30 \
  --write-out "\nHTTP_STATUS:%{http_code}\n" \
  --request POST "https://api.exa.ai/search" \
  --header "x-api-key: ${EXA_API_KEY}" \
  --header "Content-Type: application/json" \
  --data '{"type":"auto","numResults":1}'
```

Expected output (HTTP 400):

```json
{ "error": "Validation error: query is required", "tag": "INVALID_REQUEST_BODY" }
HTTP_STATUS:400
```

### 5c. 429 — Rate limited

If you exceed your rate limit you receive HTTP `429`. A simple retry-with-backoff
wrapper in pure shell:

```bash
exa_search_with_retry() {
  local body="$1"
  local attempt=1
  local max_attempts=5
  local delay=1

  while (( attempt <= max_attempts )); do
    # Capture body and status code separately.
    local out status
    out=$(curl --silent --max-time 30 \
      --write-out "\n%{http_code}" \
      --request POST "https://api.exa.ai/search" \
      --header "x-api-key: ${EXA_API_KEY}" \
      --header "Content-Type: application/json" \
      --data "$body")
    status="${out##*$'\n'}"
    body_out="${out%$'\n'*}"

    if [[ "$status" == "200" ]]; then
      echo "$body_out"
      return 0
    fi

    if [[ "$status" == "429" || "$status" -ge 500 ]]; then
      echo "Attempt $attempt failed (HTTP $status). Retrying in ${delay}s..." >&2
      sleep "$delay"
      delay=$(( delay * 2 ))     # exponential backoff
      attempt=$(( attempt + 1 ))
      continue
    fi

    # Non-retryable error (e.g. 400, 401): print and stop.
    echo "Non-retryable error (HTTP $status):" >&2
    echo "$body_out" >&2
    return 1
  done

  echo "Gave up after ${max_attempts} attempts." >&2
  return 1
}

# Usage:
exa_search_with_retry '{"query":"exa api","type":"auto","numResults":3}' \
  | jq -r '.results[].url'
```

---

## Cheat Sheet

| Endpoint        | Path           | Key body fields                                |
|-----------------|----------------|------------------------------------------------|
| Search          | `/search`      | `query`, `type`, `numResults`, `contents`      |
| Contents        | `/contents`    | `urls`, `text`                                 |
| Find Similar    | `/findSimilar` | `url`, `numResults`                            |
| Answer          | `/answer`      | `query`, `text`                                |

| `jq` snippet                         | Purpose                       |
|--------------------------------------|-------------------------------|
| `.results[].url`                     | All result URLs               |
| `.answer`                            | The answer string             |
| `.citations[].url`                   | Citation URLs                 |
| `.costDollars`                       | Request cost                  |
| `.tag // "OK"`                       | Error tag, or `OK`            |
