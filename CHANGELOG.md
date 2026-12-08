# Changelog

All notable changes to Distill are documented here. The changelog follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow [SemVer](https://semver.org/).

## [2.6.0] - 2026-12-08

- Preview exports and redact literal text from the loaded conversation.
- Search the current conversation, jump to matches, and select matches with context.
- Review compaction with source messages and pin decisions or requirements before trimming.
- Back up and restore versioned history snapshots with duplicate detection.
- Open a print-friendly view for offline PDF saving in Chrome and Brave.

## [2.5.1] - 2026-12-08

- Verify desktop Brave on Windows with the 19-test browser suite, including native side-panel opening from ChatGPT SELECT.
- Document Brave installation and allow the browser suite to use an installed Brave executable.

## [2.5.0] - 2026-12-08

- Save each export as a separate history snapshot with its own selection, options, and resolved compaction.
- Preserve existing history records during the IndexedDB upgrade and offer in-memory history for the open panel.
- Honor the Conversation Link setting in JSON and add an offline HTML option that omits remote images.
- Refresh the history list after saves and hide cached XML actions when switching conversations.

## [2.4.0] - 2026-12-08

- Show capture scope and limits for single and batch exports.
- Scope selection presets, capture progress, and compaction results to the current conversation.
- Resolve or skip batch compaction conflicts and cancel an active capture or compaction.

## [2.3.0] - 2026-12-08

- Preserve active code during compaction and keep distinct named files.
- Preserve configuration values and report conflicts in transcript order.
- Escape XML and use fitted data directly for Project Instructions.
- Support ChatGPT's Chat / Work message layout.
- Package a versioned ZIP and SHA-256 file for GitHub Releases.

## [2.2.0] — 2026-09-27

The quality-of-life release: full four-host batch export, batch cancel with per-tab results, dark HTML exports, restored conversation metadata (URL + per-message timestamps) wired end-to-end, a decluttered header, and a first-class error surface. Gate: `pnpm check` green at **172 unit tests (26 files)** + **15 Playwright e2e tests**, knip zero findings (`includeEntryExports: true`), all gzip bundle budgets met.

### Fixed

- **Export All ignored Gemini and Copilot tabs**: the batch URL list now covers all four hosts (manifest permissions were already granted) with a URL-contract test.
- **Theme = System exported PDF in light mode**: `System` now resolves against the OS `prefers-color-scheme` (pure `resolveTheme` helper, both branches tested).
- **PDF service config was unreachable**: the endpoint input and server JWK textarea are a visible "PDF service (optional)" settings section with an info bubble explaining the encryption model and a warning that the bundled endpoint is a placeholder.
- **Adapters never set `createdAt`**: the conversation start date is extracted where the page exposes one (`meta[property="article:published_time"]`, `time[datetime]` — ISO only, never guessed) and flows into Markdown front matter and the HTML `<time>` automatically.

### New

- **Batch cancel + per-tab results**: a Cancel button appears while a batch runs (honored between tabs — an in-flight tab always completes), and an expandable ✓/✗ list under the status line reports every tab's outcome.
- **Live filename preview**: the settings view shows the real computed filename under the Filename Format row, re-rendered from actual settings on every change.
- **History upgrades**: a Clear-all button with a two-step confirm ("Really clear all?", 3 s window) and a 150 ms debounced search input.
- **Panel keyboard shortcuts** (ignored while typing in a field): `Ctrl/Cmd+Enter` export with the current format, `Ctrl/Cmd+Shift+C` Compact, `/` focus the message list (or history search when history is open).
- **HTML export honors the Theme setting**: `ExportOptions.colorScheme` (default light) with dark palettes for all four platforms; `System`/`Dark` now produce dark styled HTML.

### Conversation metadata, restored and wired end-to-end

- **Conversation Link** and **Message Timestamps** are back as real settings (removed as dead controls in 2.1.x). The adapters populate `Conversation.url` (page URL) and `Message.createdAt` where the host DOM exposes it; the exporters render them for real: `url:` front-matter line and a "view original" link (md/html), `HH:MM` suffixes on role headings (md/txt), a `timestamp` column (CSV), and `<time>` elements (html). Both default on, pure `ExportOptions` flags, unit-tested across all four exporters.
- Feedback button points at a marked `TODO(v2.3)` constant until the project repository is published.

### UI pass

- **Error/status separation**: failures (selector drift, export/copy/batch/compaction failures) render in a danger-colored, dismissible banner; success stays on the status line. Both are `aria-live="polite"`.
- **Empty state**: with no conversation loaded, the list area shows a centered hint instead of blank space.
- **Header kept flat**: Compact / Save XML / Copy XML stay as always-visible header buttons (the AI ▾ dropdown was prototyped per the original plan, then reverted — one click beats one fewer button).
- **FAB first-run hint**: a one-time "Hold ⠿ to move · right-click to reset" tooltip above the floating buttons, dismissed on first move or right-click and flagged in `chrome.storage.local`.
- **Conflict dialog labels**: options read "Latest (turn N)" / "Earlier (turn N)" with the preview raised from 60 to 120 characters.
- **About row**: a muted settings footer shows the version from `manifest.json` plus a changelog link.

### Engineering

- panel.ts split with zero behavior change: settings bindings moved to `bindings-settings.ts`, header/action bindings to `bindings-actions.ts` (knip stays at zero findings).
- `console.info` logged whenever the deprecated `execCommand('copy')` clipboard fallback fires.

### Release artifact

- `release/distill-2.2.0.zip` — see the checksum printed by `pnpm package`. (Artifact renamed from `ai-chat-exporter-…` to match the product name.)
- Install: unzip, then `chrome://extensions` → Developer mode → **Load unpacked** → select the extracted folder.

## [2.1.0] — 2026-09-26

The four-platform release: Gemini and Copilot adapters join Claude and ChatGPT, and the whole product — exports, floating buttons, and the side panel itself — takes on each host's visual identity. Gate: `pnpm check` green at 135 unit tests (24 files) + 15 Playwright e2e tests, knip zero findings (`includeEntryExports: true`), all gzip bundle budgets met.

### New platforms

- **Gemini** (gemini.google.com): turn extraction from `user-query` / `model-response`, thinking parts preserved as `[!thinking]` blocks, lazy scroll-loading, drift detection.
- **Copilot** (copilot.microsoft.com and copilot.cloud.microsoft): turn extraction via `data-content` user/ai markers with aria-label fallbacks, overlapping-scheme deduplication, drift detection.
- Manifest content-script blocks + host permissions for all four hosts; batch export, history, and the FAB work on every platform.

### Per-platform theming

- **Exports carry the source's identity**: styled HTML exports theme themselves per platform (accent, surfaces, badges) via the shared `SourceTheme` map.
- **Floating buttons match the host**: FAB SELECT/EXPORT groups use each platform's accent, surfaces, and menu palette (Claude terracotta, ChatGPT green, Gemini light-blue, Copilot blue).
- **The side panel re-themes itself**: loading a conversation applies that platform's palette (light **and** dark variants; `system` follows the OS), and CANCEL restores the default. Every previously hard-coded brand color in the panel now flows from CSS variables.

### FAB: hold-to-move with position memory

- The MOVE grip lives inside the SELECT split (icon, right of the chevron). **Hold and drag** the grip to place SELECT + EXPORT anywhere on the page; grab offset is preserved and the position clamps to the viewport.
- While held, SELECT/EXPORT and their menus are inert, and an open side panel is closed first (the hint overlays the buttons instead of pushing them around).
- **Position persists** per host in `chrome.storage.local` — the dropped spot survives page reloads. **Right-click the grip** to clear it and re-anchor to the prompt box.

### ChatGPT virtualization fix

- Real chatgpt.com unmounts out-of-viewport turns and re-mounts them as empty shells that hydrate ~60–90 ms later. The harvest now does richest-capture-wins sweeps (text-weight keyed by `data-message-id`), then re-sweeps with a 1.1 s settle while any shell is still empty — background-tab timers are throttled to ≥ 1 s, so the repair loop must outlast the throttle. Long conversations export with zero blank rows.

### Fixed

- **FAB SELECT preset silently dropped**: content scripts cannot write `chrome.storage.session`; the preset now relays through the service worker (`openSidePanel` + validated `applyPreset` → session storage → panel boot consumes+clears), with deterministic late-preset handling.
- Panel `syncSelection` and token analytics re-computed on every state tick; both are now change-gated (selection/format identity, conversation identity) — no main-thread tokenize per progress event.

### Engineering

- Knip hardened to `includeEntryExports: true` (zero dead exports allowed); six further dead symbols removed.
- E2E suite grew to 15: per-platform panel theming (dark + light + CANCEL reset), hold-to-move drag, panel-close-on-move, per-host position persistence + reset, and the FAB preset relay — all against the real extension.
- IRS 100k perf gate got an explicit 15 s vitest timeout (default 5 s killed it under load; the gate itself is 8 s).

### Release artifact

- `release/ai-chat-exporter-2.1.0.zip` — see the checksum printed by `pnpm package`.
- Install: unzip, then `chrome://extensions` → Developer mode → **Load unpacked** → select the extracted folder.

## [2.0.0] — 2026-09-25

The product expansion release: a rewritten compaction engine, a second platform (ChatGPT), six new export formats, clipboard support, a local history library, batch export, token analytics, and hands-off release engineering. Gate: `pnpm check` green at 121 unit tests (23 files) + 4 Playwright e2e tests, knip zero findings, all gzip bundle budgets met.

### High-Density IRS Engine (core rewrite)

- **New domain model**: `CodeAssetAKU`, `AtomicKnowledgeUnit` (with `statement`/`score`/`codeAsset`), and `CompiledStateGraph`.
- **Conflict-resolution caching** (`AKU_CACHE`): resolving an architectural fork no longer re-parses the full 90-page payload — user choices are patched directly into the compiled state graph.
- **`StateGraphCompiler` class**: chronological compilation pass, config-history conflict detection, resolved-choice application, and tokenized-Jaccard code deduplication (≥ 0.6 similarity overwrites the older iteration, lossless code tracking).
- **Progressive budget fitter** with the strict 4-step priority: truncate requirements to first sentence → strip code comments → drop lowest-ranked requirements → drop decisions. Global constraints and active code are never dropped.
- **Structured trim tracking**: the fitter reports every pruning action (`TrimmedItem`: kind, statement, strategy) instead of a count — surfaced in the panel's trim-diff view.
- o200k_base token counting (exact, client-side) in the dedicated worker.

### Clipboard

- **Copy to Clipboard** menu item for MD / TXT / JSON / CSV / IRS XML / IRS MD, with an `execCommand` fallback for unfocused side panels and a characters + estimated-tokens confirmation.
- **Copy XML** header shortcut appears after every successful compaction.

### New export formats

- **Compacted XML (IRS)** and **Compacted Markdown (IRS)** as first-class formats — exporting reuses the cached compaction instead of re-running the engine.
- **HTML (styled)**: single self-contained file (inline CSS, no scripts, no external refs) with a hand-rolled escape-first syntax highlighter for ts/js/python/go/rust/sql.
- **Project Instructions**: a `custom-instructions`-style prompt block; conversations over 8k words are distilled through the IRS engine (1,500-token budget) into standing constraints and decisions.

### Format options & compaction UX

- **Filename templates** with `{title}` / `{date}` / `{time}` / `{source}` placeholders (validated; path separators rejected).
- **Budget preset chips** (~1k / ~3k / ~5k / ~10k) synced with the raw token-budget input.
- **Trim-diff view**: a collapsible "Trimmed (N)" section listing exactly what the budget fitter pruned, gated by the verification-panel setting.

### ChatGPT support

- Full adapter for chatgpt.com and chat.openai.com: turn extraction from `data-message-author-role` articles, typed part parsing (text/code/table/image), lazy scroll-loading, drift detection with a ChatGPT-specific message.
- Host dispatch in the content script, manifest content-script block + host permissions, source-aware panel status.

### Local history library

- Every export and compaction is auto-saved to IndexedDB (raw API, zero dependencies), capped at 200 entries with oldest-first eviction.
- **History view**: search by title or message content, load a past conversation back into the panel, export it again, or delete it. Everything stays on-device; persistence failures never break an export.

### Batch export

- **Export All**: one click exports every open Claude.ai / ChatGPT tab with the current format — sequential, capped at 20 tabs, per-tab failure isolation, `-01`/`-02`… filename suffixes, live progress, and automatic history saves.

### Token analytics

- Exact o200k token counts reusing the worker's encoder singleton: per-role and per-kind breakdowns, the five heaviest messages, and clearly-labeled **estimated** input costs against four popular models. Computed entirely on-device; rendered in the settings view (lazy-loaded chunk).

### Fixed

- **Config conflicts were invisible mid-sentence**: `database: mysql.` embedded in a sentence produced no config AKU (line-anchored regex) and trailing punctuation made values mismatch. Config statements are now matched inline and value-normalized.
- **The state compiler's chronological pass wasn't chronological**: it sorted by `turnIndex` while extracted AKUs carry `turn`, making the sort a no-op over score-ordered input — conflict value order (and the "use latest" default) could pick the oldest choice.
- **Panel focus auto-load clobbered selections**: re-focusing the panel re-loaded the conversation and reset selection; it now only auto-loads when nothing is loaded.
- **Lazy loader hang on non-Claude hosts**: the scroll-loader hard-coded Claude's turn selector; it now takes the selector per host.
- **IRS re-compaction instead of cache**: exporting an IRS format after a compaction re-ran the engine; the cache is now always used for non-batch exports.
- **History overlay intercepted clicks**: its `display:flex` overrode the shared `.hidden` rule, leaving an invisible full-screen click barrier over the panel.

### Engineering

- E2E suite deepened: ChatGPT Load→export flow, and a full IRS flow (compact → conflict dialog → resolve → XML download) against the real extension — the flow that surfaced the engine fixes above.
- Build budget rules extended for IRS-carrying lazy chunks (documented tiktoken-table cap); main-panel budget still guards non-lazy regressions.
- **CI** (`.github/workflows/ci.yml`): full `pnpm check` on every PR and main push.
- **Release automation** (`.github/workflows/release.yml`): on `v*` tag push the full gate runs before packaging; the zip is checksummed, uploaded as an artifact, and published to a GitHub Release.
- `package.mjs` derives the artifact name from the manifest version (no more hard-coded names).

### Release artifact

- `release/ai-chat-exporter-2.0.0.zip` — 18 files, 5.18 MB, sha256 `b372c8120c3a8986…`
- Install: unzip, then `chrome://extensions` → Developer mode → **Load unpacked** → select the extracted folder.

## [1.0.0] — 2026-09-24

Initial release: Claude.ai export (MD/TXT/JSON/CSV/ZIP/PDF) with per-part toggles, message selection (role filters, ranges, virtualized list), IRS compaction to `<SYSTEM_MEMORY_FILE>` under 5,000 tokens with conflict-resolution dialog, lazy scroll-loading, local-first privacy (PDF opt-in only), and the packaging gate. See the README for details.
