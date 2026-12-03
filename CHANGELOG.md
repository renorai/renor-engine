# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## Unreleased

## 1.5.3 - 2026-12-02

### Changed

- `remember` now retires the one current fact a plain-words correction names ("Actually, the Fjord database is now Postgres"); the reply adds `factRetired` and `restore_memory` brings the fact back. On by default, `RENOR_MEMORY_FEEDBACK=0` switches it off (#2304).
- The Dreamer no longer lets a value saved in `global` replace a fact in a project scope: scope is the isolation boundary, so global and project facts coexist. It also treats a completed move or change as an update (#2384).
- Agents are now told to save the facts the user states that should outlive the chat (the specific value: a name, a port, a date), beside decisions, root causes and corrections: in the server instructions, the stdio instructions, the empty-workspace note, the `RENOR_SAVE_MOMENT` texts and the renor-memory skill. When `get_context` reports `relevance.relevant: false`, and when Renor is empty, agents are told to look in their other sources (this conversation, earlier chats, files) before saying they do not know, instead of "say you have no memory of it and ask the user". A directory connection (claude.ai, chatgpt.com) reads the same text as before (#2539).
- The same guidance now reaches hosts that pass no server instructions to the model: the default descriptions of `get_context` and `search_text` end with one sentence ("Not finding it here does not mean it was never said: check your other sources ... before you say you do not know."), and a read that returns nothing in a workspace that is not empty (`get_context` with a query, `search_text`, `search_memory`) carries a `notice` saying the same and asking for a save when the answer turns up. On by default; `RENOR_OTHER_SOURCES_NOTE=0` restores the former descriptions and replies byte for byte. A directory connection (claude.ai, chatgpt.com) is listed and answered as before (#2539).

### Removed

- The `RENOR_ANSWER_CHECK` answer check and its own-hardware variants (#2400), `RENOR_CONTEXT_DECISION_FIRST` (#2343) and `RENOR_RETRIEVE_AGGREGATE_K` (#2342), all of which were off by default. Setting them no longer does anything.

### Fixed

- Updated the bundled `cross-spawn` to 7.1.1 to address CVE-2026-137199 / GHSA-ghv9-86vm-4v8m on Windows.
- `renor/observe` and `renor-engine observe` now answer `ok: false` when the database fails while storing an observation (disk full, locked, closed) and write one `observation_store_failed` log line; before, a dropped observation answered `ok: true, stored: false` like a deliberate refusal. Refusals (switch off, invalid event, secret, invalid retention) are unchanged (#2523).

## 1.5.2 - 2026-11-26

### Added

- Six opt-in research levers, all off by default, with the unset behaviour byte-identical. `get_context`: `RENOR_ANSWER_CITATION_LOCK` keeps only citable memories (#2138). Capture: `RENOR_CAPTURE_LOW_VALUE_FILTER` (#2126), `RENOR_CAPTURE_BACKGROUND_REFLECT` (#2084), `RENOR_CAPTURE_EVOLVE_NEIGHBORS` (#2147), `RENOR_CAPTURE_NOTE_LINKS` (#2149), `RENOR_OBSERVATION_NOTES` (#2152). Each is described in the environment variables reference.
- Usage rows carry an optional deployment label, `cloud` or `self-hosted` (#2112).

### Changed

- `get_context` and `search_text` reads no longer re-run schema setup and secret scans on every call (#2139).

### Fixed

- `remember` now saves a new memory when `replaces` names an id that does not exist (#2315).
- CLI backup and search messages are clearer, missing vault folders are rejected, and secret detection no longer mistakes Git object names or number lists for secrets (#1940, #2169, #2170, #2206).

## 1.5.1 - 2026-11-19

### Fixed

- Removed private literals from memory-map source so the public export passes its privacy scan (#2158).

## 1.5.0 - 2026-11-17

### Added

- `renor-engine observe`: a one-shot command that saves one hook event on your machine, with no network and no model, through the same code as `renor/observe`. Off by default (#2041).
- Observe hooks for Cursor and Gemini CLI; Cursor prompts keep the project scope, and identical prompts from different turns are told apart (#2007, #2037, #2053).
- `get_context` says in a few words why each lean memory matched (#1942).

### Changed

- `get_context` now lists notes of the project in use first and another project's notes after, marked `otherProject`. Nothing is dropped. `RENOR_CONTEXT_SCOPE_FIRST=0` restores the previous order (#2059).
- The indexer splits notes with Windows line endings into paragraphs and headings like other notes (#2049).

- Zero-LLM observation capture (`renor/observe`) is now on by default; `RENOR_OBSERVE=0` is the one off switch and restores the previous replies byte for byte (#1829).
- Self-hosted stdio (`npx renor-engine mcp`): the default tool list is shorter. With `RENOR_MCP_TOOLS` unset it lists the coding set (`get_context`, `search_text`, `retrieve_memory`, `remember`) with no "call whats_new first" line. Nothing was removed: every other tool still answers by name, and `RENOR_MCP_TOOLS=all` lists everything. A named connection and `RENOR_MCP_LEGACY_STDIO=1` keep the full list.
- `get_context` lists notes from the current project (and notes outside any project) before notes saved under another project; the others follow, tagged `"otherProject": true`. On by default; `RENOR_CONTEXT_SCOPE_FIRST=0` restores the previous order and replies byte for byte (#2059).
- The indexer splits CRLF notes into paragraphs and headings the same way as LF notes (#2049).
- The secret guard refuses more national phone layouts (#2051).

### Added

- `get_context` can say in a few words why each lean memory matched (`why`); off by default, `RENOR_CONTEXT_LEAN_WHY=1` turns it on (#1942).
- `search_text` can take a second look with the best hits' words; off by default, `RENOR_RECALL_AGENTIC_GREP=1` turns it on (#2081).
- Self-hosted observe: `renor capture observe on --local` keeps observation records on your computer (#2041).

## 1.4.10 - 2026-11-15

### Fixed

- `remember` with a statement and subject, predicate, object now keeps the sentence searchable (reported by an outside user).
- Self-hosted stdio `remember` now keeps the full statement, including its reason, when subject, predicate and object are also supplied (#1977). The statement is stored with the fact and findable by `search_text` and `get_context`. Source is forwarded to the writer; connection-controlled author attribution is unchanged. Thanks to the outside user who reported and helped confirm the loss.

## 1.4.9 - 2026-11-13

1.4.9 is 1.4.8 plus the stdio `search_text` word fallback (#1903). 1.4.8 was withdrawn from npm `latest` after a stdio recall regression (#1902).

### Fixed

- The stdio `search_text` falls back to searching the words when the exact phrase finds nothing (#1903).

## 1.4.8 - 2026-11-12

### Added

- Anonymous sharing rows now say where they were made: cloud or self-hosted, the app family from a closed list, the release, the tool profile, and for self-hosted installs the OS family and Node major; retrieval and save rows add coarse buckets. Renor's own engines are marked internal. Nothing else is added; every field is listed in `docs/TELEMETRY.md`. Sharing off (`RENOR_SHARING=off`, `RENOR_SHARING_DEFAULT=off`, `DO_NOT_TRACK=1`) sends none of it (#1589).
- The stdio MCP server sends its `install/1` and `heartbeat/1` rows in the first session, and a long session sends one each interval. The same switches turn them off (#1748).
- `search_memory` falls back to searching the words when the exact phrase finds nothing (#1755).
- The embedding model is inferred for OpenAI-compatible endpoints; `RENOR_EMBEDDING_SERVED_BY=off` restores the former behaviour (#1812).

### Changed

- `renor-engine connect` prints `RENOR_MCP_TOOLS=coding` in the MCP entry by default, and the stdio server then lists five tools (`search`, `keyword`, `facts`, `note`, `status`); `--tools full` restores the previous entry and tool list (#1482).
- The stdio MCP server lists the hosted tool names by default; `RENOR_MCP_LEGACY_STDIO=1` restores the legacy names (#1772).
- Deep search is the default read; `RENOR_DEEP_SEARCH=0` is lean mode (#1613).
- The auto-recall hook has a relevance bar; no default floor ships, and `calibrate-bar.ts` sets one (#1624).
- Thirteen switches that were off by default and unused were removed, so setting them no longer does anything; shipped behaviour is unchanged (#1614).

### Fixed

- Windows: the POSIX owner checks are skipped where `process.getuid` does not exist, so the engine starts there (#1766, part of #1563).
- Chat requests to Claude 5.x models omit `temperature` (#1792).

## 1.4.7 - 2026-11-09

### Added

- The stdio MCP server writes the learning log and shares signals by default, with the same notice, controls and final send attempt as the HTTP service (#1537).
- Signals sharing includes anonymous usage rows and country at ingest, without storing the network address (#1539).
- Signals sharing uses a rotating monthly contributor id, install-age ranges, coarse values and a three-contributor release rule (#1591).

### Fixed

- Correction recall marks the superseded note every time; two saves in the same second no longer lose the tie (#1600, fixes #1599).

## 1.4.6 - 2026-11-08

### Added

- Sharing (`signals`, the default): anonymous `install/1`, `heartbeat/1` and `funnel/1` rows (a random install id, environment and setup labels, the MCP client from a closed list, and call, latency, error and store-size buckets), and a one-time `opt-out/1` count with no identifier when sharing is turned off. Every field is listed in `docs/TELEMETRY.md`.

### Fixed

- Self-hosted `search` with no embedding model (the default `npx renor-engine mcp` install) finds a saved note for a natural question such as "what test runner does acme-api use": the keyword stand-in matches the question's content words with OR over the stemmed index instead of the whole question as one exact phrase (#1456, #1584). `RENOR_KEYWORD_OR_ALL=0` or `RENOR_KEYWORD_DEFAULTS=0` restores the exact phrase.
- Self-hosted `search` marks a note that a later note on the same page corrects with `superseded: { byChunkId, at }` and lists it after its correction (#1457, #1584). `RENOR_INFER_REPLACES=0` switches it off.
- A PR that bumps `GATE_VERSION` can land on its own gate (#1583).

### Tests

- Raised the write-side CLI test timeout for loaded machines (#1592).
- Fixed the Google code sign-in test flake (#913).

## 1.4.5 - 2026-11-08

### Added

- `renor-engine doctor` gives self-hosters a read-only health report for their folder, index, ledger, embeddings and client configuration, with secrets redacted (#1573).

### Fixed

- Windows: close databases before deleting their files, normalize displayed and scoped paths, and fix SQL errors; confined writes also refuse links safely where `O_NOFOLLOW` is unavailable (#1574, fixes #1563).

## 1.4.4 - 2026-11-07

### Fixed

- Windows: the engine works again. It skips the directory fsync, which Windows does not support, and closes databases before deleting their files; it had been broken on Windows since 13 Oct (#1565, fixes #1563).

## 1.4.3 - 2026-11-06

### Changed

- `RENOR_INFER_REPLACES` is on by default (`0` turns it off): a note that reads as a correction (now also "replaced by", "switched to", "changed to") supersedes the earlier note it corrects, so recall no longer shows the old value unmarked (#1460).
- The engine can store and index zero-LLM capture observations (`renor/observe`); off by default behind `RENOR_OBSERVE` (#1446).
- The hosted server gives coding agents the lean tool surface per connection with `?tools=coding` (get_context, search_text, retrieve_memory, remember, plus memory_status); `RENOR_MCP_TOOLS=all` turns it off (#1377).
- Keyword search matches any word (OR), with stemming, and `search_text` falls back to an any-word match when the exact phrase finds nothing; on by default (#1454).
- `remember` with an empty statement but a subject, predicate and object fills the statement from them (`RENOR_BLANK_STATEMENT`, on by default) (#1478).
- Hosted workspaces get higher default memory limits (`MemoryHigh` 640M, `MemoryMax` 768M) so a large workspace is not throttled (#1110).
- Every hosted workspace, including named ones, reports usage to PostHog unless telemetry is disabled (#838).
- The dreamer cost cap now counts billable failures and retries (#1505).
- Reading the agent-task answer file no longer follows symlinks and accepts only bounded regular files (#1500).
- A hosted workspace shared with everyone recovers when its training id changes (#1128).

### Added

- `RENOR_RECALL_FILE_TREE` shows a folder tree in `memory_map` (off by default) (#1375).
- `RENOR_FACT_VALIDITY_WINDOWS` records validity windows on structured rows (off by default) (#1373).

## 1.4.2 - 2026-11-05

### Changed

- Capture: a missing observation date defaults to the request day, and a request with 0 valid entries returns 200 (#1449).
- Capture: no default thinking on the extraction call, and a 200 with 0 notes is explained (#1433).
- Capture: `temperature` is no longer sent to Claude 5.x models, and the upstream error is surfaced (#1424).
- `search` and `search_memory` return 50 matches by default (was 20), with a scaled expansion budget (#1024).
- Bun compatibility: zod namespace import and byte-mode readdir of bare Buffers (#1452).
- Node 26 keep-alive pool fix and chokidar 4 (#1126).
- Removed the unused `RENOR_CONTEXT_SPLIT` and `RENOR_READER_ADVICE_LINES` switches (measured not better, off by default) (#1431).

## 1.4.1 - 2026-11-03

### Changed

- `renor-engine connect <app>` writes the Renor memory rule into the app's instructions file (idempotent, `--no-rule` to opt out, removable by its markers), so agents save unprompted.

## 1.4.0 - 2026-11-03

### Added

- Empty workspace: `get_context` and `whats_new` say what to save first.
- `search_text` retries with a stemmed OR query when the exact phrase matches nothing (`RENOR_SEARCH_TEXT_FALLBACK`).
- `search_memory` returns keyword hits instead of an empty reply when semantic search is unavailable.
- The coding tool profile has shorter tool descriptions, with a size limit pinned by a test.
- The project scope recorded by `renor connect` ranks first (`x-renor-scope`).
- Opt-in, default off: `RENOR_INFER_REPLACES` (infer that a correction replaces a note), `RENOR_CONTEXT_NEWER_FIRST` (list the newer of two near-duplicate notes first), an ordinary update by another agent shown as history instead of CONFLICT.
- A save about a subject just recalled infers a cite.
- Self-host footprint and Bun-vs-Node-22 measurements, and published LongMemEval, LoCoMo and BEAM scores in the docs.

### Changed

- Daily ledgers over 8 MiB are indexed (up to 64 MiB) instead of skipped; a save says so when a note is over the cap.
- Gateway: a missing or invalid connect token says how to fix it, failed `/mcp` token lookups are rate-limited per address before the control plane, and the client response ends when the engine closes early.
- `renor-engine` prints a clear message when Node is older than 22.16, before any import.
- First start prints one migrations summary line; the documented first-start size and time are corrected (about 12 MB, about 3 s).
- The save hook offers each user line once, and complaints are no longer saved as rules.

### Changed

- **Default flip (D1), decided by firstmate under the owner's autonomy rule, 2026-10-30:** `RENOR_READER_LAYOUT_SKIP_ADVICE` is now on by default. A search query that asks to be advised (a recommendation, a suggestion, tips, an opinion) keeps the page the layout-off reader gives. On the 30 LongMemEval-S preference questions (gpt-4o-mini reader, gpt-4o-2024-08-06 grader), two draws: 7/30 with the layout against 13/30 with it skipped (19 Oct, exact p 0.031), and 5/30 against 11/30 (30 Oct, p 0.070). Both are net +6 on the questions the rule catches. The committed record of the 30 Oct draw is `engine/docs/evals/results/best-set-20261019/records/draw2-20261030-skip-advice/`. Turn it off with `RENOR_READER_LAYOUT_SKIP_ADVICE=0`.

## 1.3.0 - 2026-10-29

### Changed

- **Anonymous usage numbers are now on by default** for self-hosted installs, with a notice the first time. They are counts and labels only, never memory text, names or paths. To turn them off, run `renor-engine telemetry off` or set `DO_NOT_TRACK=1`. Sharing your memory text is never on unless you say yes to it separately, at a terminal (`renor setup`, or `renor-engine telemetry data`). See [docs/TELEMETRY.md](docs/TELEMETRY.md).
- `renor setup` asks one question about sharing memory text (default no).
- The package is published as one bundled file: the first `npx renor-engine` download is about 4.9 MB instead of 29 MB, and starts in about 3 to 4 seconds instead of 10 to 16.
- MCP SDK 1.32.2, zod 4.6.7 and body-parser 2.4.0 (dependencies, security updates).
- Gateway and engine refuse `Content-Encoding: br` requests with 415 while a security issue is fixed.
- Authenticated `get_context` and `search_memory` replies carry a `Server-Timing` header.

### Added

- MCP tools declare an output schema so clients can check replies, except the tools that return memory pages (such as `get_context` and `search_memory`), which stay text-only unless you set `RENOR_PAGE_OUTPUT_SCHEMAS=1`; `RENOR_TOOL_OUTPUT_SCHEMAS=off` turns schemas off for every tool.
- `sharing_level` MCP tool: an agent can read the sharing level and lower it (off, anonymous). Only you can raise it, at a terminal or in your client's own prompt.
- First-run sharing notice, shown once per install and recorded per surface.
- Opt-in: TOON-formatted `search_memory` replies (default off).
- Opt-in: `RENOR_MCP_RESPONSE=lines` for plain-line `search_text` replies, and a lean MCP tool profile with a smaller `whats_new` page (both default off).
- Memory receipts for automatic recall in the Claude Code plugin, and opt-in automatic recall for OpenCode and Cursor.
- Self-hosting in one step: a hardened container image, plus Render, Railway and Fly files.
- Public `renor` CLI and a clean-computer `npx renor setup` check.
- Renor Python client, an offline harness, and a LangGraph store and tools.
- Obsidian plugin: share chosen folders with Renor and ask it questions.
- Brazilian Portuguese self-hosting docs.
- `memory_status` reports the vector copy and its searches past the cap.
- Opt-in note-level ranking (`RENOR_NOTE_FUSION`, default off) and a configurable vector copy cap (`RENOR_VECTOR_MIRROR_MIB`, default 64 MiB).

### Fixed

- The ledger check reads its narrow form by default (set `RENOR_NARROW_LEDGER_CHECK=0` to keep the join).
- The `search_memory` event lookup uses an index on facts (migration 29).
- Note fusion reads only bounded regular files.
- The first Vertex access token is fetched at start-up, not on the first call.

## 1.2.0 - 2026-10-26

### Added

- Opt-in sharing of usage data with Renor, off by default: `renor-engine telemetry off` stops it and `renor-engine telemetry delete` asks Renor to delete what it holds (see [docs/TELEMETRY.md](docs/TELEMETRY.md)).

## 1.1.0 - 2026-10-25

### Changed

- Changed the license from AGPL-3.0-only to Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
- Renor Engine now installs with Node's own SQLite driver, with no native build step.
- See the [README](README.md) for installation and usage instructions.
