# Changelog Template (Observed Exa API Changes)

Exa is an external service, so you don't control its release notes — but your integration *does* depend on its behavior. Keep a local changelog of **observed** API changes (response shapes, new params, deprecations, error tags) so your team can correlate breakage and plan upgrades.

This template follows [Keep a Changelog](https://keepachangelog.com/) and [Semantic Versioning](https://semver.org/) conventions, adapted for tracking a third-party API.

> Verification needed: always confirm an observed change against the official docs/release notes at https://docs.exa.ai before acting on it.

---

## How to use this file

1. Copy the **Template** section into the top of your project's `CHANGELOG-EXA.md`.
2. Keep an `[Unreleased]` section at the top; add entries as you notice changes.
3. When you ship an integration update that adapts to those changes, move the entries under a dated version heading.
4. Each entry should record: **what** changed, **how you detected it** (e.g. contract test failure, support note, docs diff), the **`requestId`/date** if from a live observation, and the **impact** on your code.
5. Categories: **Added**, **Changed**, **Deprecated**, **Removed**, **Fixed**, **Security**.

Tip: your contract/integration tests (section `07-testing`) are the detector — when a schema assertion on a live response fails, that's a changelog entry.

---

## Template

```markdown
# Exa API — Observed Changes Changelog

All notable changes we have observed in the Exa API and in our integration are
documented here. This tracks an external service; "version" headings refer to
*our integration release* that adapted to the change, with the observation date noted.

The format is based on Keep a Changelog. Confirm every entry against https://docs.exa.ai.

## [Unreleased]
### Added
-

### Changed
-

### Deprecated
-

### Removed
-

### Fixed
-

### Security
-
```

---

## Worked example

```markdown
# Exa API — Observed Changes Changelog

## [Unreleased]
### Changed
- `/search` results now occasionally include a `favicon` field we weren't parsing.
  Detected: contract test logged an unexpected key on 2026-05-20 (requestId f1c2…e5f6).
  Impact: none yet; added `favicon` to our result model as optional. Verify at https://docs.exa.ai.

### Deprecated
- (none)

## [1.4.0] - 2026-05-15
### Added
- Support for `type: "auto"` and reading `resolvedSearchType` from `/search`.
  Observed `auto` selecting `keyword` for entity queries; we now log the resolved type.

### Fixed
- Handle `429` with bounded exponential backoff after intermittent rate limits
  on bursty crawls (observed 2026-05-12, multiple requestIds). See unit tests.

## [1.3.0] - 2026-04-28
### Changed
- `/answer` citations objects now reliably include a `text` snippet; our judge
  harness now uses it for citation-relevance scoring.
  Detected: eval harness, 2026-04-25. Confirmed in docs. 

### Removed
- Dropped our local workaround that synthesized snippets when `text` was absent.
```

---

## Guidance

- **Treat contract-test failures as the trigger.** When a live response stops matching your schema, write the entry before fixing the code, so the *why* is recorded.
- **Distinguish observation from confirmation.** Mark anything not yet confirmed in official docs with `Verification needed`. An anomaly in one response may be a fluke, not a permanent change.
- **Record `requestId` and date.** They make a future investigation (and any support ticket) far easier.
- **Note the blast radius.** State which of your features/endpoints the change touches and whether action is required.
- **Don't conflate Exa changes with your own.** Keep Exa-observed changes here; keep your normal app changelog separate, and cross-reference when an Exa change forced a release.
- **Watch official channels too.** Pair this observed-changes log with Exa's own announcements (docs, blog) — see `08-reference/05-links-and-resources.md`.
