# React Frontend Example — Exa API (via your backend proxy)

This page shows a React UI that calls **your backend proxy** (see
`05-node-express-backend.md`), not the Exa API directly.

> ## ⚠️ Security Warning
>
> **Never put your `EXA_API_KEY` in frontend code.** Anything shipped to the
> browser — JavaScript bundles, `.env` files prefixed for the client (e.g.
> `VITE_*`, `NEXT_PUBLIC_*`), network requests — is fully visible to users. A
> leaked key can be abused and run up your bill.
>
> **Always** route Exa calls through a server you control. The frontend talks to
> `/api/search` and `/api/answer`; the server holds the key.

## Why the browser must not call Exa directly

1. **Key exposure.** The `x-api-key` header would be readable in DevTools.
2. **CORS.** Exa's API is designed for server-to-server use, not browser origins.
3. **Control.** Your proxy adds validation, rate limiting, and caching.

## 1. A reusable hook: `useExa`

Save as `useExa.js`:

```javascript
// useExa.js — talks to the backend proxy, not Exa directly.
import { useState, useCallback } from "react";

// Where your Express proxy lives. In dev, set a Vite proxy or use a full URL.
const API_BASE = import.meta.env.VITE_API_BASE ?? "";

async function postJson(path, body, signal) {
  const resp = await fetch(`${API_BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  let data = null;
  try {
    data = await resp.json();
  } catch {
    data = null;
  }
  if (!resp.ok) {
    const message = data?.error ?? `Request failed (HTTP ${resp.status})`;
    const err = new Error(message);
    err.tag = data?.tag;
    err.status = resp.status;
    throw err;
  }
  return data;
}

/**
 * Hook exposing { search, answer, loading, error, data } state.
 */
export function useExa() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [data, setData] = useState(null);

  const run = useCallback(async (path, body) => {
    setLoading(true);
    setError(null);
    // Abort if the call hangs.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 60_000);
    try {
      const result = await postJson(path, body, controller.signal);
      setData(result);
      return result;
    } catch (err) {
      const msg =
        err.name === "AbortError" ? "Request timed out." : err.message;
      setError({ message: msg, tag: err.tag });
      throw err;
    } finally {
      clearTimeout(timer);
      setLoading(false);
    }
  }, []);

  const search = useCallback(
    (query, opts = {}) => run("/api/search", { query, ...opts }),
    [run]
  );
  const answer = useCallback((query) => run("/api/answer", { query }), [run]);

  return { search, answer, loading, error, data };
}
```

## 2. A search + answer component

Save as `ExaSearch.jsx`:

```jsx
// ExaSearch.jsx
import { useState } from "react";
import { useExa } from "./useExa";

export default function ExaSearch() {
  const [query, setQuery] = useState("");
  const [mode, setMode] = useState("search"); // "search" | "answer"
  const { search, answer, loading, error, data } = useExa();

  async function handleSubmit(e) {
    e.preventDefault();
    if (!query.trim()) return;
    try {
      if (mode === "answer") {
        await answer(query.trim());
      } else {
        await search(query.trim(), { numResults: 8 });
      }
    } catch {
      // Error state is already handled by the hook.
    }
  }

  return (
    <div style={{ maxWidth: 720, margin: "0 auto", fontFamily: "system-ui" }}>
      <h1>Exa Search</h1>

      <form onSubmit={handleSubmit} style={{ display: "flex", gap: 8 }}>
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Ask or search..."
          style={{ flex: 1, padding: 8 }}
          aria-label="Search query"
        />
        <select value={mode} onChange={(e) => setMode(e.target.value)}>
          <option value="search">Search</option>
          <option value="answer">Answer</option>
        </select>
        <button type="submit" disabled={loading}>
          {loading ? "Loading..." : "Go"}
        </button>
      </form>

      {/* Loading state */}
      {loading && <p role="status">Searching…</p>}

      {/* Error state */}
      {error && (
        <div style={{ color: "#b00020", marginTop: 12 }} role="alert">
          <strong>Error:</strong> {error.message}
          {error.tag && <span> ({error.tag})</span>}
        </div>
      )}

      {/* Answer mode result */}
      {!loading && mode === "answer" && data?.answer && (
        <section style={{ marginTop: 16 }}>
          <h2>Answer</h2>
          <p style={{ whiteSpace: "pre-wrap" }}>{data.answer}</p>
          {data.citations?.length > 0 && (
            <>
              <h3>Citations</h3>
              <ol>
                {data.citations.map((c, i) => (
                  <li key={`${c.url}-${i}`}>
                    <a href={c.url} target="_blank" rel="noopener noreferrer">
                      {c.title || c.url}
                    </a>
                  </li>
                ))}
              </ol>
            </>
          )}
        </section>
      )}

      {/* Search mode results */}
      {!loading && mode === "search" && data?.results?.length > 0 && (
        <ul style={{ listStyle: "none", padding: 0, marginTop: 16 }}>
          {data.results.map((r, i) => (
            <li key={`${r.url}-${i}`} style={{ marginBottom: 16 }}>
              <a
                href={r.url}
                target="_blank"
                rel="noopener noreferrer"
                style={{ fontWeight: 600 }}
              >
                {r.title || r.url}
              </a>
              <div style={{ fontSize: 12, color: "#555" }}>
                {r.url}
                {r.publishedDate ? ` · ${r.publishedDate.slice(0, 10)}` : ""}
              </div>
              {r.highlights?.[0] && (
                <p style={{ margin: "4px 0", color: "#333" }}>
                  …{r.highlights[0]}…
                </p>
              )}
            </li>
          ))}
        </ul>
      )}

      {/* Empty state */}
      {!loading && !error && data && (
        (mode === "search" && !data.results?.length) ||
        (mode === "answer" && !data.answer)
      ) && <p>No results.</p>}
    </div>
  );
}
```

## 3. Wiring it up

```jsx
// App.jsx
import ExaSearch from "./ExaSearch";

export default function App() {
  return <ExaSearch />;
}
```

## 4. Dev proxy (Vite)

So the frontend can call `/api/*` and have it forwarded to your Express server,
add a proxy in `vite.config.js`:

```javascript
// vite.config.js
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      "/api": "http://localhost:3000", // your Express proxy
    },
  },
});
```

Now:

```bash
# Terminal 1: backend (holds EXA_API_KEY)
cd exa-backend && npm start

# Terminal 2: frontend
npm run dev
```

## Recap

- The browser only ever talks to **your** `/api/search` and `/api/answer`.
- The key lives on the server. The frontend never imports or references it.
- Loading, error (with `tag`), and empty states are all handled.
- Citations and results render as clickable, `rel="noopener noreferrer"` links.
