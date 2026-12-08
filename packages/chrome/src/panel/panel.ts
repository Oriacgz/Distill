// 3.1/3.2 Side panel: export actions, format selector, filter tabs, options drawer, PDF opt-in, progress bar.
import type { HistoryEntry } from './history.ts';
import { filteredMessages } from '@aice/core/export/options';
import { exportCsv } from '@aice/core/export/csv';
import { exportFilename } from '@aice/core/export/filename';
import { exportJson } from '@aice/core/export/json';
import { buildPdfPayload, type PdfPayloadOptions } from '@aice/core/export/pdf-payload';
import { exportMarkdown } from '@aice/core/export/md';
import { exportText } from '@aice/core/export/txt';
import type { Conversation } from '@aice/core';
import { exportIrsMarkdown } from '@aice/core/export/irs-md';
import { exportHtml } from '@aice/core/export/html';
import { bindConversationTools } from './conversationTools.ts';
import { initList } from './list.ts';
import { download, copyToClipboard } from './download.ts';
import { compact, runCompaction, terminateIrsWorker } from './compact.ts';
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
import { presetKey, type ContentResponse, type Progress, type SelectionPreset } from '../protocol.ts';

const store: SettingsStore = chromeSettingsStore(chrome.storage);

/** E1: persist an export to the local history library (lazy; failures are non-fatal). */
async function recordExport(conv: Conversation, formats: string[], xml?: string, options = exportOptions()): Promise<void> {
  const { persistentHistory, tokenBudget } = getState().settings;
  await import('./history.ts')
    .then(({ getHistoryLibrary }) => getHistoryLibrary(persistentHistory).save(conv, formats, xml, options, tokenBudget))
    .then(() => document.getElementById('history-body')?.dispatchEvent(new Event('history-saved')))
    .catch(() => {});
}

/** E2: batch-export every supported tab with the current format. */
let batchRun: AbortController | null = null;
let panelLoad: AbortController | null = null;
let loadedTabId: number | undefined;
let captureRequest: { tabId: number; requestId: string } | null = null;
async function runBatchExport(format: Format): Promise<void> {
  if (batchRun !== null || getState().busy !== null) return;
  if (format === 'pdf') {
    const ok = await pdfGate();
    if (!ok) return;
  }
  const controller = new AbortController();
  batchRun = controller;
  const { signal } = controller;
  const { lazy, settings } = getState();
  const options = exportOptions();
  panelLoad?.abort();
  setState({ busy: 'batch', status: 'Batch export…' });
  try {
    const { runBatch } = await import('./batch.ts');
    const { getHistoryLibrary } = await import('./history.ts');
    const library = getHistoryLibrary(settings.persistentHistory);
    const summary = await runBatch(
      {
        tabsQuery: (q) => chrome.tabs.query(q) as Promise<{ id: number; url: string }[]>,
        sendMessage: (tabId, message) => chrome.tabs.sendMessage(tabId, message).catch(() => null),
        capture: (tabId) => requestCapture(tabId, lazy, signal),
        activate: async (tabId) => {
          await chrome.tabs.update(tabId, { active: true }).catch(() => {});
        },
        produce: async (conversation, _tabId, index) => {
          const stem = `${exportFilename(conversation.title, '').replace(/\.$/, '')}-${String(index + 1).padStart(2, '0')}`;
          const irs = format === 'irs-xml' || format === 'irs-md'
            ? await runCompaction({ ...conversation, messages: filteredMessages(conversation, options) },
              settings.tokenBudget, signal, undefined, () => controller.abort())
            : undefined;
          signal.throwIfAborted();
          const xml = irs?.xml;
          await produce(format, conversation, stem, xml, options);
          await library.save(conversation, [format], xml, options, settings.tokenBudget).catch(() => {});
        },
        isCancelled: () => signal.aborted,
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
    batchRun = null;
    setState({ busy: null });
  }
}

/** 2.1: expandable per-tab ✓/✗ list shown after a batch run. textContent-only. */
function renderBatchResults(summary: { ok: number; failed: number; cancelled: boolean; succeeded: { tabId: number; title: string; capture?: string | undefined }[]; errors: { tabId: number; message: string }[] }): void {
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
    line.textContent = `✓ ${s.title}${s.capture === undefined ? '' : ' · ' + captureLabel(s.capture)}`;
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
    offlineHtml: s.offlineHtml,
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
async function produce(format: Format, conv: Conversation, stemOverride?: string, xmlPrecomputed?: string, o = exportOptions()): Promise<void> {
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
      download(name('md'), MIME.instructions, exportProjectInstructions({ ...conv, messages: filteredMessages(conv, o) }));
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

async function runExport(format: Format, archive?: HistoryEntry): Promise<void> {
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
  if (archive === undefined && getState().settings.copyClipboard && COPYABLE_FORMATS.includes(format)) {
    await runCopy(format);
    return;
  }
  const t0 = performance.now();
  const options = archive?.options ?? exportOptions();
  setState({ busy: format, status: `Exporting ${format.toUpperCase()}…` });
  try {
    const irs = format === 'irs-xml' || format === 'irs-md';
    let xml = archive?.xml;
    if (irs && archive !== undefined && xml === undefined) {
      const input = { ...conv, messages: filteredMessages(conv, options) };
      xml = (await runCompaction(input, archive.tokenBudget ?? getState().settings.tokenBudget, AbortSignal.timeout(120_000))).xml;
    }
    await produce(format, conv, exportName(''), xml, options);
    setState({
      status: `${format.toUpperCase()} downloaded (${((performance.now() - t0) / 1000).toFixed(1)}s)`,
    });
    await recordExport(conv, [format], irs ? (xml ?? getState().lastIrsXml ?? undefined) : undefined, options);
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
  const supportedTabs = (await chrome.tabs.query({ url: SUPPORTED_URLS, currentWindow: true }).catch(() => [])) as { id?: number }[];
  for (const t of supportedTabs) {
    if (t.id !== undefined) {
      const res = await chrome.tabs.sendMessage(t.id, { type: 'detect' }).catch(() => null);
      if (res !== null) return t.id;
    }
  }
  return tab?.id ?? null;
}

function captureLabel(status: string): string {
  if (status === 'visible') return 'visible messages only';
  if (status === 'limited') return 'capture limit reached';
  return 'full history unverified';
}

async function requestCapture(tabId: number, lazy: boolean, signal: AbortSignal): Promise<ContentResponse | null> {
  signal.throwIfAborted();
  const requestId = crypto.randomUUID();
  captureRequest = { tabId, requestId };
  const deadline = AbortSignal.timeout(120_000);
  const stop = AbortSignal.any([signal, deadline]);
  const cancel = (): void => {
    void chrome.tabs.sendMessage(tabId, { type: 'cancelCapture', requestId }).catch(() => {});
  };
  stop.addEventListener('abort', cancel, { once: true });
  let release: (() => void) | undefined;
  try {
    return await Promise.race<ContentResponse | null>([
      chrome.tabs.sendMessage(tabId, { type: 'getConversation', lazy, requestId }).catch(() => null),
      new Promise((resolve) => {
        release = () => resolve({ type: 'error', message: deadline.aborted ? 'Capture timed out.' : 'Capture cancelled.' });
        stop.addEventListener('abort', release, { once: true });
      }),
    ]);
  } finally {
    stop.removeEventListener('abort', cancel);
    if (release !== undefined) stop.removeEventListener('abort', release);
    if (captureRequest?.requestId === requestId) captureRequest = null;
  }
}

async function load(preset?: SelectionPreset, targetTabId?: number): Promise<void> {
  if (batchRun !== null) return;
  panelLoad?.abort();
  terminateIrsWorker();
  const controller = new AbortController();
  panelLoad = controller;
  const { signal } = controller;
  loadedTabId = undefined;
  setState({ conversation: null, capture: undefined, selection: [], status: 'Loading…', progress: null });
  try {
    const tabId = targetTabId ?? await activeTab();
    if (signal.aborted) return;
    if (tabId === null) {
      setState({ status: 'Open a Claude, ChatGPT, Gemini or Copilot conversation tab first.' });
      return;
    }
    const result = await requestCapture(tabId, getState().lazy, signal);
    if (signal.aborted) return;
    if (result?.type !== 'getConversation') {
      const status = result?.type === 'error' ? (result.drift === true ? '⚠ ' : '') + result.message
        : 'Open a supported conversation tab first (reload the page after installing).';
      setState({ status, progress: null });
      return;
    }
    const c = result.conversation;
    const selection = c.messages.flatMap((message, index) =>
      preset === 'none' || ((preset === 'user' || preset === 'assistant') && preset !== message.role) ? [] : [index]);
    loadedTabId = tabId;
    const scope = result.capture === undefined ? '' : ' · ' + captureLabel(result.capture);
    setState({ conversation: c, capture: result.capture, source: c.source, selection,
      status: c.messages.length + ' messages · ' + c.source + scope, progress: null });
  } finally {
    if (panelLoad === controller) panelLoad = null;
  }
}

function bindProgressChannel(): void {
  chrome.runtime.onMessage.addListener((msg: unknown, sender) => {
    if (typeof msg !== 'object' || msg === null || !('type' in msg) ||
      msg.type !== 'progress' || !('requestId' in msg) || !('progress' in msg)) return;
    if (sender.tab?.id !== captureRequest?.tabId || msg.requestId !== captureRequest?.requestId) return;
    const progress = msg.progress as Progress;
    setState({ progress, status: 'Loading history… ' + progress.done + '/' + progress.total });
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

  bindConversationTools(initList(list), exportOptions, () => runExport(getState().format));
  bindDrawer(store);
  bindProgressChannel();
  initTrimDiff();
  void hydrateSettings(store);
  bindActionHeader({
    recordExport: (conv) => { void recordExport(conv, ['irs-xml'], getState().lastIrsXml ?? undefined); },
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

  // Only the current window's active host tab can drive this panel.
  let livePreset = false;
  chrome.runtime.onMessage.addListener((msg: unknown, sender) => {
    if (typeof msg !== 'object' || msg === null || !('type' in msg) || sender.tab?.id === undefined) return;
    const tabId = sender.tab.id;
    const m = msg as { type: string; preset?: SelectionPreset; format?: Format };
    if (!['closeSidePanel', 'applyPreset', 'setFormat', 'triggerExport'].includes(m.type)) return;
    void (async () => {
      const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (active?.id !== tabId && (active?.url?.startsWith(chrome.runtime.getURL('')) !== true ||
        loadedTabId !== tabId)) return;
      if (m.type === 'applyPreset' && m.preset !== undefined) {
        livePreset = true;
        if (m.preset === 'none') {
          panelLoad?.abort();
          onSelectNone();
        } else {
          void load(m.preset, tabId);
        }
      } else if (m.type === 'closeSidePanel') {
        panelLoad?.abort();
        batchRun?.abort();
        terminateIrsWorker();
        setState({ conversation: null, selection: [] });
        hideXmlActions();
        window.close();
      } else if (loadedTabId === tabId && m.type === 'setFormat' && m.format !== undefined) {
        setState({ format: m.format });
      } else if (loadedTabId === tabId && m.type === 'triggerExport' && getState().busy === null) {
        void runExport(m.format ?? getState().format);
      }
    })().catch(() => {});
  });

  void (async () => {
    const tabId = await activeTab();
    if (livePreset || panelLoad !== null) return;
    if (tabId === null) {
      await load();
      return;
    }
    const key = presetKey(tabId);
    const entry = await chrome.storage.session.get(key).catch((): Record<string, unknown> => ({}));
    const preset = entry[key];
    if (preset !== undefined) await chrome.storage.session.remove(key).catch(() => {});
    if (!livePreset && panelLoad === null) {
      await load(preset === 'all' || preset === 'user' || preset === 'assistant' ? preset : undefined, tabId);
    }
  })();

  chrome.tabs.onActivated.addListener(({ tabId, windowId }) => {
    void chrome.windows.getCurrent().then((current) => {
      if (current.id === windowId && batchRun === null && tabId !== loadedTabId) {
        void chrome.tabs.get(tabId).then((tab) => {
          if (tab.active && tab.url?.startsWith(chrome.runtime.getURL('')) !== true && tab.url?.startsWith('blob:') !== true) void load(undefined, tabId);
        }).catch(() => {});
      }
    }).catch(() => {});
  });
  chrome.tabs.onUpdated.addListener((tabId, change) => {
    if (tabId === loadedTabId && change.url !== undefined && batchRun === null) {
      void load(undefined, tabId);
    }
  });
  document.getElementById('batch-btn')?.addEventListener('click', () => {
    void runBatchExport(getState().format);
  });
  document.getElementById('batch-cancel-btn')?.addEventListener('click', () => {
    batchRun?.abort();
    setState({ status: 'Cancelling batch…' });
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
    const { getHistoryLibrary } = await import('./history.ts');
    const library = () => getHistoryLibrary(getState().settings.persistentHistory);
    initHistoryView(
      body,
      () => library().list(),
      {
        onLoad: () => {
          panelLoad?.abort();
          loadedTabId = undefined;
          document.getElementById('history-view')?.classList.add('hidden');
        },
        onExportAgain: (entry) => {
          panelLoad?.abort();
          loadedTabId = undefined;
          setState({ conversation: entry.conversation, capture: undefined, selection: entry.conversation.messages.map((_, i) => i) });
          const format = entry.formats.find((candidate): candidate is Format => Object.hasOwn(MIME, candidate));
          void runExport(format ?? getState().format, entry);
        },
        onDelete: (key) => library().remove(key),
        onBackup: async () => {
          download('distill-history-v1.json', 'application/json', await library().backup());
        },
        onRestore: async (file) => {
          const current = library();
          const result = await current.restore(await file.text());
          return result.added + ' restored · ' + result.duplicates + ' duplicates · ' + result.full + ' skipped because history is full';
        },
        onClearAll: async () => {
          const current = library();
          for (const e of await current.list()) await current.remove(e.key);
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
    if (getState().conversation === null && panelLoad === null) void load();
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
    const syncKey = `${loadedTabId}/${selected}/${total}/${s.format}`;
    if (syncKey !== lastSynced) {
      lastSynced = syncKey;
      if (loadedTabId !== undefined) {
        void chrome.tabs.sendMessage(loadedTabId, {
          type: 'syncSelection',
          selectedCount: selected,
          totalCount: total,
          format: s.format,
        }).catch(() => {});
      }
    }

    if (s.lastIrsXml === null) hideXmlActions();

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
