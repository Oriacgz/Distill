// 3.1/3.2 Side panel: export actions, format selector, filter tabs, options drawer, PDF opt-in, progress bar.
import { exportCsv } from '@aice/core/export/csv';
import { exportFilename } from '@aice/core/export/filename';
import { exportJson } from '@aice/core/export/json';
import { buildPdfPayload, type PdfPayloadOptions } from '@aice/core/export/pdf-payload';
import { exportMarkdown } from '@aice/core/export/md';
import { exportText } from '@aice/core/export/txt';
import type { Conversation } from '@aice/core';
import { exportIrsMarkdown } from '@aice/core/export/irs-md';
import { exportHtml } from '@aice/core/export/html';
import { initList } from './list.ts';
import { download, copyToClipboard } from './download.ts';
import { compact } from './compact.ts';
import { initTrimDiff, clearTrim } from './trim.ts';
import { initHistoryView } from './historyView.ts';
import {
  chromeSettingsStore,
  getState,
  onInvert,
  onSelectAll,
  onSelectNone,
  selectedConversation,
  setState,
  subscribe,
  type Format,
  type SettingsStore,
  COPYABLE_FORMATS,
  panelSourceTheme,
  resolveTheme,
} from './store.ts';
import {
  bindDrawer,
  buildTemplate,
  hydrateSettings,
  bindAboutFooter,
  FEEDBACK_URL,
} from './bindings-settings.ts';
import {
  bindActionHeader,
  dismissErrorBanner,
  hideXmlActions,
  isErrorStatus,
  showErrorBanner,
} from './bindings-actions.ts';
import type { ContentResponse, IrsRequest, IrsResponse, Progress } from '../protocol.ts';

const store: SettingsStore = chromeSettingsStore(chrome.storage);

/** E1: persist an export to the local history library (lazy; failures are non-fatal). */
function recordExport(conv: Conversation, formats: string[], xml?: string): void {
  void import('./history.ts')
    .then(({ HistoryLibrary, createIndexedDbRepo }) => new HistoryLibrary(createIndexedDbRepo()).save(conv, formats, xml))
    .catch(() => {});
}

/** E2: batch-export every supported tab with the current format. */
let batchCancelled = false;
async function runBatchExport(format: Format): Promise<void> {
  if (format === 'pdf') {
    const ok = await pdfGate();
    if (!ok) return;
  }
  batchCancelled = false;
  setState({ busy: 'batch', status: 'Batch export…' });
  try {
    const { runBatch } = await import('./batch.ts');
    const { HistoryLibrary, createIndexedDbRepo } = await import('./history.ts');
    const library = new HistoryLibrary(createIndexedDbRepo());    const summary = await runBatch(
      {
        tabsQuery: (q) => chrome.tabs.query(q) as Promise<{ id: number; url: string }[]>,
        sendMessage: (tabId, message) => chrome.tabs.sendMessage(tabId, message).catch(() => null),
        activate: async (tabId) => {
          await chrome.tabs.update(tabId, { active: true }).catch(() => {});
        },
        produce: async (conversation, _tabId, index) => {
          const stem = `${exportFilename(conversation.title, '').replace(/\.$/, '')}-${String(index + 1).padStart(2, '0')}`;
          const xml = format === 'irs-xml' || format === 'irs-md' ? await compactFor(conversation) : undefined;
          await produce(format, conversation, stem, xml);
          await library.save(conversation, [format], xml);
        },
        isCancelled: () => batchCancelled,
      },
      (p) => {
        setState({ progress: { done: p.done, total: p.total } });
        setState({
          status:
            p.currentTitle !== null
              ? `Batch ${p.done + 1}/${p.total}: ${p.currentTitle}`
              : `Batch: ${p.done}/${p.total} done${p.failed > 0 ? `, ${p.failed} failed` : ''}`,
        });
      },
    );
    const skippedNote = summary.skipped > 0 ? `, ${summary.skipped} tabs skipped (cap)` : '';
    const cancelNote = summary.cancelled ? ' (cancelled)' : '';
    setState({
      status: `Batch finished: ${summary.ok} exported, ${summary.failed} failed${skippedNote}${cancelNote}`,
      progress: null,
    });
    renderBatchResults(summary);
  } catch (e) {
    setState({ status: `Batch failed: ${e instanceof Error ? e.message : String(e)}`, progress: null });
  } finally {
    setState({ busy: null });
  }
}

/** 2.1: expandable per-tab ✓/✗ list shown after a batch run. textContent-only. */
function renderBatchResults(summary: { ok: number; failed: number; cancelled: boolean; succeeded: { tabId: number; title: string }[]; errors: { tabId: number; message: string }[] }): void {
  const host = document.getElementById('batch-results');
  if (host === null) return;
  host.textContent = '';
  if (summary.ok + summary.failed === 0) {
    host.classList.add('hidden');
    return;
  }
  host.classList.remove('hidden');
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'link-btn';
  toggle.textContent = `Batch results (${summary.ok}✓ / ${summary.failed}✗${summary.cancelled ? ' · cancelled' : ''}) ▸`;
  const body = document.createElement('div');
  body.className = 'batch-results-body hidden';
  toggle.addEventListener('click', () => {
    const open = body.classList.toggle('hidden') === false;
    toggle.textContent = `Batch results (${summary.ok}✓ / ${summary.failed}✗${summary.cancelled ? ' · cancelled' : ''}) ${open ? '▾' : '▸'}`;
  });
  for (const s of summary.succeeded) {
    const line = document.createElement('div');
    line.className = 'batch-result-line batch-ok';
    line.textContent = `✓ ${s.title}`;
    body.append(line);
  }
  for (const e of summary.errors) {
    const line = document.createElement('div');
    line.className = 'batch-result-line batch-err';
    line.textContent = `✗ tab ${e.tabId}: ${e.message}`;
    body.append(line);
  }
  host.append(toggle, body);
}

/** Fresh compaction for an arbitrary conversation (batch path; no panel cache). */
function compactFor(conv: Conversation): Promise<string> {
  return new Promise((resolve, reject) => {
    const w = new Worker(chrome.runtime.getURL('irs.worker.js'));
    const onMsg = (e: MessageEvent<IrsResponse>): void => {
      const r = e.data;
      if (r.type === 'done') {
        w.removeEventListener('message', onMsg);
        w.terminate();
        resolve(r.xml);
      } else if (r.type === 'error') {
        w.removeEventListener('message', onMsg);
        w.terminate();
        reject(new Error(r.message));
      }
    };
    w.addEventListener('message', onMsg);
    const s = getState().settings;
    w.postMessage({ type: 'start', conversation: conv, windowTokens: s.windowW, strideTokens: s.strideS, budgetTokens: s.tokenBudget } satisfies IrsRequest);
  });
}

const MIME: Record<Format, string> = {
  md:       'text/markdown',
  txt:      'text/plain',
  json:     'application/json',
  csv:      'text/csv',
  zip:      'application/zip',
  pdf:      'application/pdf',
  'irs-xml': 'application/xml',
  'irs-md':  'text/markdown',
  html:         'text/html',
  instructions: 'text/markdown',
};

/** Cached compaction result; runs compaction once and reuses it afterwards. */
async function ensureIrsXml(): Promise<string> {
  const cached = getState().lastIrsXml;
  if (cached !== null) return cached;
  const xml = await compact();
  setState({ lastIrsXml: xml });
  return xml;
}

/** Copy (instead of download) for clipboard-capable formats. */
async function runCopy(format: Format): Promise<void> {
  if (!COPYABLE_FORMATS.includes(format)) {
    setState({ status: `${format.toUpperCase()} cannot be copied — use Export.` });
    return;
  }
  const conv = selectedConversation();
  if (conv === null || conv.messages.length === 0) {
    setState({ status: 'Load a conversation and select at least one message first.' });
    return;
  }
  setState({ busy: 'copy', status: `Copying ${format.toUpperCase()}…` });
  try {
    const o = exportOptions();
    let out: string;
    switch (format) {
      case 'txt': out = exportText(conv, o); break;
      case 'json': out = exportJson(conv, o); break;
      case 'csv': out = new TextDecoder().decode(exportCsv(conv, o)); break;
      case 'irs-xml': out = await ensureIrsXml(); break;
      case 'irs-md': out = exportIrsMarkdown(await ensureIrsXml(), conv.title); break;
      default: out = exportMarkdown(conv, o); break;
    }
    const n = await copyToClipboard(out);
    // Cheap 4-chars/token estimator (inverse of charsFor) — no tiktoken in the panel.
    setState({ status: `Copied ${n.toLocaleString()} characters (~${Math.ceil(n / 4).toLocaleString()} tokens est.)` });
  } catch (e) {
    setState({ status: `Copy failed: ${e instanceof Error ? e.message : String(e)}` });
  } finally {
    setState({ busy: null });
  }
}

/** Filename stem from the user's settings (format preset + custom part, or a raw template). */
function exportName(ext: string): string {
  const { conversation, settings } = getState();
  const title = conversation?.title ?? 'conversation';
  const template = buildTemplate(settings);
  return exportFilename(title, ext, template, {
    source: conversation?.source ?? '',
    dateFormat: settings.dateFormat,
    timeFormat: settings.timeFormat,
  });
}


function exportOptions(): PdfPayloadOptions {
  const s = getState().settings;
  return {
    includeThinking: s.includeThinking,
    includeToolUse: s.includeToolUse,
    includeSearchSources: s.includeSearchSources,
    includeArtifacts: s.includeArtifacts,
    includeImages: s.includeImages,
    includeTitle: s.includeTitle,
    includeConversationLink: s.includeConversationLink,
    includeTimestamps: s.includeTimestamps,
    theme: resolveTheme(s.theme, window.matchMedia('(prefers-color-scheme: dark)').matches),
    colorScheme: resolveTheme(s.theme, window.matchMedia('(prefers-color-scheme: dark)').matches),
    marginsMm: s.marginsMm,
    toc: s.toc,
  };
}

/**
 * Produce one format's output for a conversation and download it.
 * `stemOverride` replaces the template filename (used by batch mode for -01/-02 suffixes);
 * IRS formats always recompute since the cache is per-conversation.
 */
async function produce(format: Format, conv: Conversation, stemOverride?: string, xmlPrecomputed?: string): Promise<void> {
  const o = exportOptions();
  const stem = (stemOverride ?? exportName('')).replace(/\.$/, '');
  const name = (ext: string): string => `${stem}.${ext}`;
  switch (format) {
    case 'md':
      download(name('md'), MIME.md, exportMarkdown(conv, o));
      break;
    case 'txt':
      download(name('txt'), MIME.txt, exportText(conv, o));
      break;
    case 'json':
      download(name('json'), MIME.json, exportJson(conv, o));
      break;
    case 'csv':
      download(name('csv'), MIME.csv, exportCsv(conv, o));
      break;
    case 'zip': {
      const { buildAllFormatsZip } = await import('@aice/core/export/zip');
      download(name('zip'), MIME.zip, buildAllFormatsZip(conv, o));
      break;
    }
    case 'irs-xml':
    case 'irs-md': {
      // Precomputed XML (batch) > panel cache (single export) — never a blind re-run.
      const xml = xmlPrecomputed ?? (await ensureIrsXml());
      if (format === 'irs-xml') {
        download(name('xml'), MIME['irs-xml'], xml);
      } else {
        download(name('md'), MIME['irs-md'], exportIrsMarkdown(xml, conv.title));
      }
      break;
    }
    case 'html':
      download(name('html'), MIME.html, exportHtml(conv, o));
      break;
    case 'instructions': {
      // Lazy: pulls the IRS engine (tiktoken tables) — must stay out of the main chunk.
      const { exportProjectInstructions } = await import('@aice/core/export/instructions');
      download(name('md'), MIME.instructions, exportProjectInstructions(conv));
      break;
    }
    case 'pdf': {
      const { fetchPdf } = await import('../pdf/pdf.ts');
      const s = getState().settings;
      if (s.pdfEndpoint === '' || s.pdfServerJwk === '') {
        throw new Error('PDF endpoint and server key must be configured in Options first.');
      }
      const doc = buildPdfPayload(conv, o);
      const res = await fetchPdf(doc, { userOptedIn: true }, {
        endpoint: s.pdfEndpoint,
        serverPublicJwk: JSON.parse(s.pdfServerJwk) as JsonWebKey,
      });
      download(name('pdf'), MIME.pdf, res.bytes);
      break;
    }
  }
}

async function runExport(format: Format): Promise<void> {
  const conv = selectedConversation();
  if (conv === null || conv.messages.length === 0) {
    setState({ status: 'Load a conversation and select at least one message first.' });
    return;
  }
  if (format === 'pdf') {
    const ok = await pdfGate();
    if (!ok) return;
  }
  // Copy to Clipboard setting: EXPORT copies (where the format allows) instead of downloading.
  if (getState().settings.copyClipboard && COPYABLE_FORMATS.includes(format)) {
    await runCopy(format);
    return;
  }
  const t0 = performance.now();
  setState({ busy: format, status: `Exporting ${format.toUpperCase()}…` });
  try {
    await produce(format, conv, exportName(''));
    setState({
      status: `${format.toUpperCase()} downloaded (${((performance.now() - t0) / 1000).toFixed(1)}s)`,
    });
    recordExport(conv, [format], format === 'irs-xml' || format === 'irs-md' ? (getState().lastIrsXml ?? undefined) : undefined);
    if (getState().settings.autoClose) autoCloseAfterExport();
  } catch (e) {
    setState({ status: `Export failed: ${e instanceof Error ? e.message : String(e)}` });
  } finally {
    setState({ busy: null });
  }
}

/** Auto Close Selector setting: clear the selection and close the panel after a successful export. */
function autoCloseAfterExport(): void {
  onSelectNone();
  setState({ conversation: null, lastIrsXml: null });
  clearTrim();
  hideXmlActions();
  chrome.runtime.sendMessage({ type: 'closeSidePanel' }).catch(() => {});
  window.close();
}

/** Explicit opt-in dialog for the only network-dependent format. Never sends silently. */
function pdfGate(): Promise<boolean> {
  if (getState().settings.pdfOptIn) return Promise.resolve(true);
  return new Promise((resolve) => {
    const dialog = document.getElementById('pdf-dialog');
    if (dialog === null) {
      resolve(false);
      return;
    }
    dialog.classList.remove('hidden');
    const remember = dialog.querySelector<HTMLInputElement>('#pdf-remember');
    const done = (accepted: boolean): void => {
      dialog.classList.add('hidden');
      dialog.querySelector('#pdf-yes')?.removeEventListener('click', yes);
      dialog.querySelector('#pdf-no')?.removeEventListener('click', no);
      if (accepted && remember?.checked === true) void store.set({ pdfOptIn: true }).then(() => hydrateSettings(store));
      resolve(accepted);
    };
    const yes = (): void => done(true);
    const no = (): void => done(false);
    dialog.querySelector('#pdf-yes')?.addEventListener('click', yes, { once: true });
    dialog.querySelector('#pdf-no')?.addEventListener('click', no, { once: true });
  });
}


// ---- load + progress ----

const SUPPORTED_URLS = ['https://claude.ai/*', 'https://chatgpt.com/*', 'https://chat.openai.com/*', 'https://gemini.google.com/*', 'https://copilot.microsoft.com/*'];

async function activeTab(): Promise<number | null> {
  let [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }).catch(() => []);
  if (tab?.id !== undefined) {
    const res = await chrome.tabs.sendMessage(tab.id, { type: 'detect' }).catch(() => null);
    if (res !== null) return tab.id;
  }
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true }).catch(() => []);
  if (tab?.id !== undefined) {
    const res = await chrome.tabs.sendMessage(tab.id, { type: 'detect' }).catch(() => null);
    if (res !== null) return tab.id;
  }
  const supportedTabs = (await chrome.tabs.query({ url: SUPPORTED_URLS }).catch(() => [])) as { id?: number }[];
  for (const t of supportedTabs) {
    if (t.id !== undefined) {
      const res = await chrome.tabs.sendMessage(t.id, { type: 'detect' }).catch(() => null);
      if (res !== null) return t.id;
    }
  }
  return tab?.id ?? null;
}

async function load(preset?: 'all' | 'user' | 'assistant' | 'none', targetTabId?: number): Promise<void> {
  const tabId = targetTabId ?? (await activeTab());
  if (tabId === null) {
    setState({ status: 'Open a Claude, ChatGPT, Gemini or Copilot conversation tab first.' });
    return;
  }
  setState({ status: 'Loading…', progress: null });
  const detect = (await chrome.tabs.sendMessage(tabId, { type: 'detect' }).catch(() => null)) as ContentResponse | null;
  if (detect === null || detect.type === 'error') {
    setState({ status: 'Open a supported conversation tab first (then reload the page once after installing).' });
    return;
  }
  const convRes = (await chrome.tabs
    .sendMessage(tabId, { type: 'getConversation', lazy: getState().lazy })
    .catch(() => null)) as ContentResponse | null;
  if (convRes === null) {
    setState({ status: 'Could not read the conversation.' });
    return;
  }
  if (convRes.type === 'error') {
    setState({
      status: convRes.drift === true
        ? `⚠ ${convRes.message}`
        : convRes.message,
    });
    return;
  }
  if (convRes.type !== 'getConversation') return;
  const c = convRes.conversation;
  const sel = preset === 'none' ? [] :
              preset === 'user' ? c.messages.flatMap((m, i) => m.role === 'user' ? [i] : []) :
              preset === 'assistant' ? c.messages.flatMap((m, i) => m.role === 'assistant' ? [i] : []) :
              c.messages.map((_, i) => i);
  setState({
    conversation: c,
    source: c.source,
    selection: sel,
    status: `${c.messages.length} messages · ${c.source}`,
    progress: null,
  });
}

function bindProgressChannel(): void {
  chrome.runtime.onMessage.addListener((msg: unknown) => {
    if (
      typeof msg === 'object' && msg !== null && 'type' in msg &&
      (msg as { type: unknown }).type === 'progress' &&
      'progress' in msg
    ) {
      const p = (msg as { progress: Progress }).progress;
      setState({ progress: p, status: `Loading history… ${p.done}/${p.total}` });
    }
  });
}

// ---- role-based selection helpers ----

function onSelectByRole(role: 'user' | 'assistant'): void {
  const msgs = getState().conversation?.messages ?? [];
  setState({ selection: msgs.flatMap((m, i) => (m.role === role ? [i] : [])) });
}

// ---- boot ----

function boot(): void {
  const list    = document.getElementById('list') as HTMLElement;
  const counter = document.getElementById('counter') as HTMLElement;

  initList(list);
  bindDrawer(store);
  bindProgressChannel();
  initTrimDiff();
  void hydrateSettings(store);
  bindActionHeader({
    recordExport: (conv) => recordExport(conv, ['irs-xml'], getState().lastIrsXml ?? undefined),
    runExport,
    runCopy,
    activeTab,
    selectByRole: onSelectByRole,
    listEl: list,
  });
  bindAboutFooter();

  // Header
  document.getElementById('load')?.addEventListener('click', () => void load());
  document.getElementById('drawer-toggle')?.addEventListener('click', () => {
    setState({ optionsOpen: !getState().optionsOpen });
  });
  document.getElementById('settings-btn')?.addEventListener('click', () => {
    setState({ optionsOpen: !getState().optionsOpen });
  });

  // Filter / selection-preset tabs
  for (const btn of document.querySelectorAll<HTMLButtonElement>('.filter-btn')) {
    btn.addEventListener('click', () => {
      for (const b of document.querySelectorAll<HTMLButtonElement>('.filter-btn')) b.classList.remove('active');
      btn.classList.add('active');
      const f = btn.dataset.filter;
      if (f === 'all')       onSelectAll();
      else if (f === 'user') onSelectByRole('user');
      else if (f === 'assistant') onSelectByRole('assistant');
      else if (f === 'none')   onSelectNone();
      else if (f === 'invert') onInvert();
    });
  }

  // Content script communication
  // Preset handoff state: the FAB's applyPreset can arrive before/while the
  // initial load() runs; these make the latest preset win deterministically.
  let wantedPreset: 'all' | 'user' | 'assistant' | 'none' | undefined;
  let inFlightLoad: Promise<void> | null = null;

  chrome.runtime.onMessage.addListener((msg: unknown, sender) => {
    if (typeof msg === 'object' && msg !== null && 'type' in msg) {
      const m = msg as { type: string; preset?: 'all' | 'user' | 'assistant' | 'none'; format?: Format };
      const senderTabId =
        sender && typeof sender === 'object' && 'tab' in sender && (sender as { tab?: { id?: number } }).tab?.id
          ? (sender as { tab?: { id?: number } }).tab?.id
          : undefined;
      if (m.type === 'closeSidePanel') {
        onSelectNone();
        setState({ conversation: null, lastIrsXml: null });
        hideXmlActions();
        window.close();
      } else if (m.type === 'applyPreset' && m.preset) {
        wantedPreset = m.preset;
        void chrome.storage.session.set({ aice_preset: m.preset }).catch(() => {});
        if (getState().conversation === null || senderTabId !== undefined) {
          if (inFlightLoad === null) inFlightLoad = load(m.preset, senderTabId).finally(() => { inFlightLoad = null; });
          void inFlightLoad;
        } else {
          if (m.preset === 'all')       onSelectAll();
          else if (m.preset === 'user') onSelectByRole('user');
          else if (m.preset === 'assistant') onSelectByRole('assistant');
          else if (m.preset === 'none') onSelectNone();
        }
      } else if (m.type === 'setFormat' && m.format) {
        setState({ format: m.format });
      } else if (m.type === 'triggerExport') {
        void runExport(m.format ?? getState().format);
      }
    }
  });

  // Auto-load conversation on open with initial preset if any
  void (async () => {
    const data = (await chrome.storage.session.get(['aice_preset', 'aice_tab_id']).catch(() => ({}))) as {
      aice_preset?: unknown;
      aice_tab_id?: unknown;
    };
    let p = typeof data.aice_preset === 'string' ? (data.aice_preset as 'all' | 'user' | 'assistant' | 'none') : undefined;
    const targetTabId = typeof data.aice_tab_id === 'number' ? data.aice_tab_id : undefined;
    if (p || targetTabId !== undefined) {
      await chrome.storage.session.remove(['aice_preset', 'aice_tab_id']).catch(() => {});
    }
    if (wantedPreset !== undefined) p = wantedPreset;
    inFlightLoad = load(p, targetTabId).finally(() => { inFlightLoad = null; });
    await inFlightLoad;
    // A preset that arrived during the load must be applied to the fresh state.
    if (wantedPreset !== undefined && getState().conversation !== null) {
      const p2 = wantedPreset;
      wantedPreset = undefined;
      if (p2 === 'all')       onSelectAll();
      else if (p2 === 'user') onSelectByRole('user');
      else if (p2 === 'assistant') onSelectByRole('assistant');
      else if (p2 === 'none') onSelectNone();
    }
  })();

  // E2: Batch export across all supported tabs
  document.getElementById('batch-btn')?.addEventListener('click', () => {
    void runBatchExport(getState().format);
  });
  // 2.1: cancel between tabs (an in-flight tab always completes)
  document.getElementById('batch-cancel-btn')?.addEventListener('click', () => {
    batchCancelled = true;
    setState({ status: 'Cancelling batch after the current tab…' });
  });

  // Phase F: token analytics (lazy — pulls the tiktoken tables via core)
  void (async () => {
    const section = document.getElementById('analytics-section');
    const refresh = document.getElementById('analytics-refresh');
    if (section === null || refresh === null) return;
    const { analyzeConversation } = await import('@aice/core/irs/analytics');
    const { renderAnalytics, renderAnalyticsEmpty } = await import('./analyticsView.ts');
    // Perf: full-conversation tokenization is main-thread work — recompute only
    // when the conversation object actually changes, not on every state tick.
    let lastConv: Conversation | null = null;
    const update = (): void => {
      const conv = getState().conversation;
      if (conv === lastConv) return;
      lastConv = conv;
      if (conv === null || conv.messages.length === 0) {
        renderAnalyticsEmpty(section);
        return;
      }
      renderAnalytics(section, analyzeConversation(conv), conv.title);
    };
    refresh.addEventListener('click', () => {
      lastConv = null; // force recompute
      update();
    });
    subscribe(update);
  })();

  // E1: History view
  document.getElementById('history-btn')?.addEventListener('click', () => {
    document.getElementById('history-view')?.classList.remove('hidden');
  });
  document.getElementById('history-close-btn')?.addEventListener('click', () => {
    document.getElementById('history-view')?.classList.add('hidden');
  });
  void (async () => {
    const body = document.getElementById('history-body');
    if (body === null) return;
    const { HistoryLibrary, createIndexedDbRepo } = await import('./history.ts');
    const library = new HistoryLibrary(createIndexedDbRepo());
    initHistoryView(
      body,
      () => library.list(),
      {
        onLoad: () => {
          document.getElementById('history-view')?.classList.add('hidden');
        },
        onExportAgain: (entry) => {
          setState({ conversation: entry.conversation, selection: entry.conversation.messages.map((_, i) => i) });
          void runExport(getState().format);
        },
        onDelete: (key) => library.remove(key),
        onClearAll: async () => {
          for (const e of await library.list()) await library.remove(e.key);
        },
      },
    );
  })();

  // Settings view close, feedback, and links
  document.getElementById('settings-close-btn')?.addEventListener('click', () => {
    setState({ optionsOpen: false });
  });
  document.getElementById('settings-feedback-btn')?.addEventListener('click', () => {
    window.open(FEEDBACK_URL, '_blank');
  });
  // (FEEDBACK_URL lives in bindings-settings.ts; re-exported use below.)
  document.getElementById('setting-open-download-settings')?.addEventListener('click', (e) => {
    e.preventDefault();
    chrome.tabs.create({ url: 'chrome://settings/downloads' }).catch(() => {});
  });

  // Sync Show/Hide export buttons toggle
  const showBtnToggle = document.getElementById('setting-show-buttons') as HTMLInputElement | null;
  chrome.storage.local.get(['showExportButtons']).then((res: { showExportButtons?: boolean }) => {
    if (showBtnToggle) showBtnToggle.checked = res.showExportButtons !== false;
  }).catch(() => {});
  showBtnToggle?.addEventListener('change', (e) => {
    chrome.storage.local.set({ showExportButtons: (e.target as HTMLInputElement).checked }).catch(() => {});
  });

  // Focus auto-load: only when nothing is loaded yet, so re-focusing the panel
  // never clobbers the user's in-progress selection (a selection of length 0 with
  // a loaded conversation is a deliberate "None" and must be preserved).
  window.addEventListener('focus', () => {
    if (getState().conversation === null && inFlightLoad === null) void load(wantedPreset).then(() => {
      if (wantedPreset !== undefined && getState().conversation !== null) {
        const p = wantedPreset;
        wantedPreset = undefined;
        if (p === 'all')       onSelectAll();
        else if (p === 'user') onSelectByRole('user');
        else if (p === 'assistant') onSelectByRole('assistant');
        else if (p === 'none') onSelectNone();
      }
    });
  });

  // 2.4: panel keyboard shortcuts. Ignored while typing in any field.
  document.addEventListener('keydown', (e: KeyboardEvent) => {
    const t = e.target as HTMLElement | null;
    const typing = t !== null && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
    if (typing) return;
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      if (getState().busy === null) void runExport(getState().format);
    } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'C' || e.key === 'c')) {
      e.preventDefault();
      document.getElementById('compact')?.click();
    } else if (e.key === '/' && t !== null) {
      e.preventDefault();
      (document.getElementById('history-view')?.classList.contains('hidden') === false
        ? document.querySelector<HTMLInputElement>('#history-body input')
        : document.getElementById('list'))?.focus();
    }
  });

  // Status + progress bar reactive updates
  const statusEl   = document.getElementById('status') as HTMLElement;
  const progressEl = document.getElementById('bar') as HTMLElement;
  const exportBtn  = document.getElementById('export-btn') as HTMLButtonElement | null;

  // Perf: syncSelection crosses a message port to the content script — send it
  // only when the synced values actually change, not on every state tick
  // (progress events stream at high frequency during scroll-loading).
  let lastSynced = '';
  let lastSelKey = '';

  subscribe(() => {
    const s = getState();

    // Per-platform panel theme: mirror the loaded conversation's host UI.
    // The CSS defines light + dark palettes per [data-source]; '' (no conversation) keeps the default Claude look.
    const sourceKey = s.conversation === null ? '' : panelSourceTheme(s.conversation.source);
    if (sourceKey === '') delete document.documentElement.dataset.source;
    else document.documentElement.dataset.source = sourceKey;

    statusEl.textContent = s.status;
    statusEl.classList.toggle('busy', s.busy !== null);

    // 3.1: failures go to the danger banner (dismissable); success stays here.
    const errorEl = document.getElementById('error-banner');
    if (errorEl !== null) {
      if (isErrorStatus(s.status)) {
        showErrorBanner(s.status.replace(/^⚠\s*/, ''));
        statusEl.textContent = 'See the error above.';
      } else if (!errorEl.classList.contains('hidden') && s.busy !== null) {
        dismissErrorBanner(); // a new operation starting clears a stale banner
      }
    }

    // 3.2: empty state while no conversation is loaded.
    document.getElementById('list-empty')?.classList.toggle('hidden', s.conversation !== null);

    // Counter: "X/Y"
    const total = s.conversation?.messages.length ?? 0;
    const selected = s.selection.length;
    counter.textContent = `${selected}/${total}`;

    // Export button state
    if (exportBtn !== null) {
      exportBtn.disabled = selected === 0 || s.busy !== null;
      exportBtn.dataset.format = s.format;
    }

    // 2.1: batch cancel button only visible mid-run
    document.getElementById('batch-cancel-btn')?.classList.toggle('hidden', s.busy !== 'batch');

    // Sync with active tab floating buttons (skip when nothing visible changed)
    const syncKey = `${selected}/${total}/${s.format}`;
    if (syncKey !== lastSynced) {
      lastSynced = syncKey;
      void activeTab().then((tabId) => {
        if (tabId !== null) {
          chrome.tabs.sendMessage(tabId, {
            type: 'syncSelection',
            selectedCount: selected,
            totalCount: total,
            format: s.format,
          }).catch(() => {});
        }
      });
    }

    // Bugfix: the cached compaction is per (conversation, selection). A changed
    // selection must invalidate it, or the next Compact/IRS export reuses a
    // stale result computed over different messages.
    const selKey = `${getState().conversation?.id ?? ''}:${s.selection.join(',')}`;
    if (selKey !== lastSelKey) {
      lastSelKey = selKey;
      if (getState().lastIrsXml !== null) setState({ lastIrsXml: null });
    }

    // Sync toggle-all checkbox indeterminate state
    const toggleAll = document.getElementById('all') as HTMLInputElement | null;
    if (toggleAll !== null) {
      toggleAll.checked = selected === total && total > 0;
      toggleAll.indeterminate = selected > 0 && selected < total;
    }

    // Progress bar
    if (s.progress !== null && s.progress.total > 0) {
      progressEl.style.width = `${Math.round((s.progress.done / s.progress.total) * 100)}%`;
      progressEl.classList.remove('pulse');
    } else if (s.busy !== null) {
      progressEl.style.width = '100%';
      progressEl.classList.add('pulse');
    } else {
      progressEl.style.width = '0%';
      progressEl.classList.remove('pulse');
    }

    document.querySelector('.drawer')?.classList.toggle('open', s.optionsOpen);
    document.getElementById('settings-view')?.classList.toggle('hidden', !s.optionsOpen);
  });
}

void boot();
