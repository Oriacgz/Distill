<div align="center">

# Distill

**AI Chat Exporter — local-first export & compaction for Claude, ChatGPT, Gemini and Copilot**

[![Version](https://img.shields.io/badge/version-2.6.0-e8754a)](CHANGELOG.md)
[![Chrome](https://img.shields.io/badge/Chrome-116%2B-4285F4?logo=googlechrome&logoColor=white)](https://developer.chrome.com/docs/extensions/)
[![Brave](https://img.shields.io/badge/Brave-desktop-FB542B?logo=brave&logoColor=white)](#quick-start)
[![Manifest V3](https://img.shields.io/badge/Manifest-V3-34A853)](https://developer.chrome.com/docs/extensions/develop/concepts/manifest-v3)
[![Tests](https://img.shields.io/badge/tests-182%20unit%20%2B%2022%20e2e-brightgreen)](#development)
[![License](https://img.shields.io/badge/license-MIT-blue)](#license)

</div>

Distill is a Manifest V3 **side-panel extension for desktop Chrome and Brave**. It exports conversations from four AI platforms to **Markdown, plain text, JSON, CSV, ZIP, PDF, styled HTML, and Project Instructions**, and compacts long conversations into a token-efficient `<SYSTEM_MEMORY_FILE>` targeting **under 5,000 tokens**.

Every platform keeps its own visual identity: the styled HTML export, the on-page floating buttons, and the side panel itself adopt each chat's brand theme, in light and dark.

---

## Why Distill

- **Local-first.** Every text format is produced entirely on your device with zero network requests. No analytics, no telemetry, no remote code.
- **Four platforms, one tool.** Claude, ChatGPT, Gemini and Copilot — with per-host adapters that fail loudly (never silently) when a site's DOM drifts.
- **Built for long conversations.** The IRS compaction engine distills a 100k-word chat into a compact, conflict-resolved context file you can paste into any AI.
- **You own your data.** A local IndexedDB history library, batch export across tabs, and precise selection controls.

## Supported platforms

| Platform | Sites | Extraction | Scroll-load | Theming |
|---|---|---|---|---|
| **Claude** | claude.ai | Full (chats, shared links, Projects, Cowork) | ✅ | ✅ light + dark |
| **ChatGPT** | chatgpt.com, chat.openai.com | Full, virtualization-safe | ✅ | ✅ light + dark |
| **Gemini** | gemini.google.com | Full, thinking parts preserved | ✅ | ✅ light + dark |
| **Copilot** | copilot.microsoft.com | Full, deduplicated | ✅ | ✅ light + dark |

## Export formats

| Format | Network | Notes |
|---|---|---|
| Markdown / Plain text / JSON / CSV | None | Produced 100% on-device |
| ZIP (all formats) | None | One archive with every text format |
| HTML (styled) | None | Single self-contained file, inline CSS + built-in syntax highlighter (ts/js/python/go/rust/sql) |
| Compacted XML (IRS) | None | `<SYSTEM_MEMORY_FILE>` output of the compaction engine |
| Compacted Markdown (IRS) | None | Same engine, Markdown rendering |
| Project Instructions | None | `custom-instructions`-style prompt block distilled via IRS |
| Copy to Clipboard | None | For all text formats, with a characters + token confirmation |
| Offline PDF | None | **Preview → Print / Save PDF**, then select **Save as PDF** in the browser’s Print dialog |
| PDF (layout server) | **Opt-in, encrypted** | Uses your configured layout service |

## Quick start

1. Build and install:
   ```bash
   pnpm install
   pnpm build
   ```
2. Open `chrome://extensions` in Chrome or `brave://extensions` in Brave, then enable **Developer mode**.
3. Click **Load unpacked** and select the `dist/` directory.
4. Pin Distill in the browser toolbar, refresh any supported chat tab that was already open, and click Distill’s toolbar icon or the chat’s floating **SELECT** button.

> Prefer a prebuilt copy? Download the extension ZIP from GitHub Releases, extract it, and load the extracted folder.

For a manual GitHub release, run the project checks, then run `pnpm package`. Open `release/v<version>/` and drag the ZIP and its `.sha256` file into the GitHub release's asset uploader.

## Usage

1. **Load** — reads the conversation and reports whether it captured only visible messages, reached a limit, or could not independently verify full history. Enable history loading to scroll through the chat with a progress bar.
2. **Select** — click, Shift+Click for ranges, Ctrl/Cmd+Click to toggle; All / Human / Assistant / None / Invert filters.
3. **Export** — pick a format and the file downloads immediately, or use **Copy to Clipboard** for text formats.
4. **Compact for AI** — runs the IRS engine in a dedicated worker. If the conversation contradicts itself (e.g. a framework changed mid-chat), a dialog lets you pick the active path ("Latest (turn N)" / "Earlier (turn N)"); the XML downloads with a compression report and a **Copy XML** shortcut appears in the header.
5. **History** — each export stores its own snapshot of the selected messages and export options, with resolved XML when available. History keeps up to 200 snapshots. Search, reopen, re-export, or clear them from the History panel. Turn off **Keep export history** to keep new snapshots in memory only while the panel is open.
6. **Export All** — batch-exports up to 20 supported tabs with the current format and history-loading setting. The results list shows each tab’s capture status. For compaction conflicts, choose a value or skip the chat. **Cancel batch** stops an active capture or compaction and keeps completed exports.
7. **Token analytics** — in settings: exact o200k token totals, a human/AI split bar, the conversation title, and per-model estimates (tokens **and** dollars to send the conversation as input) against the models people actually use — GPT-5.5 / GPT-5 Mini, Claude Opus / Sonnet 4.6, Gemini 3 Pro / Flash. Computed entirely on your device.
8. **Find in conversation** — search the loaded messages, jump to a match, or select all matches with up to two surrounding messages on each side.
9. **Preview and redact** — review capture scope and selected content before export. Apply a case-sensitive literal redaction to the loaded copy. Later exports and history snapshots use that copy. The provider’s conversation and existing history entries stay intact.
10. **Review compaction** — open source messages and see which items the budget would shorten or remove. Pin individual decisions or requirements before compacting to keep their full text.
11. **Back up or restore history** — download a versioned JSON backup from **History**. Restore imports new snapshot IDs and skips duplicates. If the library is full, restore leaves existing snapshots in place.

### Keyboard shortcuts

| Shortcut | Action |
|---|---|
| `Ctrl/Cmd+Enter` | Export with the current format |
| `Ctrl/Cmd+Shift+C` | Compact for AI |
| `/` | Focus the message list (or the history search when history is open) |

Shortcuts are ignored while you're typing in a text field.

### The FAB (floating buttons)

SELECT and EXPORT float next to the chat's prompt box. A **MOVE grip** lets you hold-and-drag them anywhere on the page:

- While held, the buttons are inert and an open side panel closes first.
- The dropped position **persists per host** and survives reloads. Once placed, the buttons are **fixed in screen coordinates** — opening the Chrome side panel, scrolling, or page updates never move them (only a minimal clamp if the viewport shrinks past them, returning to the exact spot when it widens again).
- **Right-click the grip** to reset to the default prompt-box anchor.

### Settings highlights

Include toggles (thinking, tool use, search sources, artifacts, images), document settings (theme, margins, TOC), **Conversation Link** (the conversation URL in Markdown front matter / the HTML header) and **Message Timestamps** (`HH:MM` times on role headings, a CSV timestamp column, `<time>` in HTML — rendered only where the host exposes them), filename templates with `{title}` / `{date}` / `{time}` / `{source}` placeholders and a **live preview** of the resulting filename, compaction presets (~1k/~3k/~5k/~10k token budgets) with a verification panel that shows exactly what the budget fitter pruned, and a visible PDF service (optional) section. The About footer shows the version and a changelog link. Everything persists in `chrome.storage.local`.

## IRS compaction

Very long conversations are useless as raw AI context. The **IRS (Information Reduction Schema)** engine:

1. Extracts and ranks standing constraints, decisions, configurations, and code from the conversation's message parts.
2. Detects **conflicts** (a framework adopted twice, a decision reversed) and asks you which path is active; choices are cached so re-compaction doesn't re-parse the full payload.
3. Tracks revisions by file path and deduplicates unnamed snippets when their language and contents match exactly.
4. Trims requirement detail, then drops the lowest-ranked requirements and decisions. It preserves global constraints and active code verbatim, and reports when those protected sections exceed the requested budget.

The development suite checks that a 100k-word prose-heavy fixture fits under 5,000 tokens while retaining protected content. Code-heavy conversations can exceed the limit.

## Privacy & security

- **Markdown, TXT, JSON, CSV, HTML, ZIP, IRS and clipboard are produced entirely on your device** — zero network requests.
- **Layout-server PDF** uses the network only after you explicitly opt in per export. The payload is encrypted client-side (AES-256-GCM with a per-request key, RSA-OAEP-wrapped) and sent over TLS to the layout service *you* configure. The wire format is exactly `{iv, wrappedKey, ciphertext}`. The browser print view works offline and omits remote images.
- No analytics, no remote code, no `eval`. CSP is `script-src 'self'`.
- **Conversation Link** controls whether the original URL is included in Markdown, HTML, and JSON. Enable **Offline HTML** to keep embedded raster images and omit remote images so the saved document opens without fetching image URLs.
- Token analytics and the price table are hard-coded, clearly-labeled estimates — nothing leaves the browser.

## Architecture

```
packages/
  core/            # pure TypeScript, no DOM, no chrome.* — unit-testable in Node
    src/model.ts        # canonical Conversation/Message/Part model
    src/select.ts       # pure selection logic
    src/tokens.ts       # cheap token estimator
    src/export/         # md, txt, json, csv, zip, pdf-payload, irs-md, html, instructions, filename
    src/irs/            # chunker, pruner, AKU extractor, state compiler, budget fitter, XML
  chrome/          # manifest, per-host content-script adapters, side panel, worker, PDF transport
scripts/
  build.mjs        # esbuild per target + gzip size report + hard budget failure
  package.mjs      # production zip + sha256 + size report
```

- **Adapters are isolated per host** (`selectors.ts`, `chatgpt.ts`, `gemini.ts`, `copilot.ts`) so a site DOM change is a one-file fix.
- **Everything heavy is lazy**: the ZIP, PDF, and IRS/tiktoken chunks load only on first use.
- **Compaction runs off the main thread** in a Web Worker terminated after each run.
- The message list is **virtualized** — constant DOM size (~40 nodes) at any conversation length.

## Performance (100k-word fixture, measured)

| Operation | Time | Output |
|---|---|---|
| Markdown export | ~7 ms | 860 KB |
| Plain text export | ~2 ms | 850 KB |
| JSON export | ~6 ms | 1.09 MB |
| CSV export | ~12 ms | 874 KB |
| ZIP all formats | ~230 ms | 166 KB |
| IRS compaction | ~730 ms | 4,993 tokens from 108k (21.7×) |

Exports impose no long tasks on the UI thread.

## Development

Requires Node ≥ 22 and pnpm (via `corepack`).

```bash
pnpm install
pnpm check     # typecheck + eslint + knip + build + vitest + Playwright e2e
pnpm bench     # performance table
pnpm package   # release zip + sha256 in release/
```

`pnpm check` runs TypeScript, ESLint, Knip, the bundle size checks, **182 unit tests**, and **22 Playwright tests** against the built extension in Chromium. To run the same browser suite in Brave on Windows:

```powershell
pnpm build
$env:DISTILL_BROWSER_PATH = 'C:\Program Files\BraveSoftware\Brave-Browser\Application\brave.exe'
pnpm exec playwright test
Remove-Item Env:DISTILL_BROWSER_PATH
```

The browser tests use a temporary profile. Adjust the executable path for your Brave installation.

## Limitations

- **Chat sites' DOMs are unofficial and may change at any time.** Selectors are isolated per host precisely so drift is a one-file fix; when a page can't be parsed, the panel says so explicitly instead of failing silently.
- Layout-server PDF requires an endpoint and RSA public key. The offline print view uses the browser’s **Save as PDF** destination.
- The bundled PDF endpoint is a placeholder domain — point it at your own service.
- Compaction quality depends on the conversation containing recognizable directive/decision/config phrasing.

## Changelog

See [CHANGELOG.md](CHANGELOG.md) for the full release history (following [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versioning follows [SemVer](https://semver.org/)).

## License

[MIT](#) — free to use, modify, and ship.
