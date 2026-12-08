// E2: Batch export orchestration. Sequentially pulls conversations from all
// supported tabs and produces downloads + history saves. The runner is fully
// injected (tabs/windows access + per-tab produce callback), so tests use fake
// chrome objects with zero mocks of the module under test.
import type { Conversation } from '@aice/core';
import type { CaptureStatus, ContentResponse } from '../protocol.ts';

export const BATCH_MAX_TABS = 20;

export interface BatchTab {
  readonly id: number;
  readonly url: string;
}

/** Minimal chrome.* surface the batch needs (subset keeps tests honest). */
export interface BatchDeps {
  tabsQuery(query: { url: string[] }): Promise<BatchTab[]>;
  sendMessage(tabId: number, message: unknown): Promise<unknown>;
  capture?(tabId: number): Promise<ContentResponse | null>;
  activate(tabId: number): Promise<void>;
  produce(conversation: Conversation, tabId: number, index: number): Promise<void>;
  /** Checked between tabs; when true the run stops early (2.1 cancel). */
  isCancelled?(): boolean;
  /** Success records for the per-tab results list (2.1). */
  record?(result: { tabId: number; title: string }): void;
}

export const SUPPORTED_BATCH_URLS = [
  'https://claude.ai/*',
  'https://chatgpt.com/*',
  'https://chat.openai.com/*',
  'https://gemini.google.com/*',
  'https://copilot.microsoft.com/*',
];

export interface BatchProgress {
  done: number;
  total: number;
  failed: number;
  currentTitle: string | null;
}

export interface BatchSummary {
  ok: number;
  failed: number;
  skipped: number;
  errors: { tabId: number; message: string }[];
  /** Per-tab successes for the results list (2.1). */
  succeeded: { tabId: number; title: string; capture?: CaptureStatus }[];
  /** True when the run stopped early because the user cancelled. */
  cancelled: boolean;
}

type Report = (p: BatchProgress) => void;

/** One batch run: sequential, capped, per-tab failure isolation. */
export async function runBatch(deps: BatchDeps, onProgress?: Report): Promise<BatchSummary> {
  const tabs = await deps.tabsQuery({ url: SUPPORTED_BATCH_URLS });
  const eligible = tabs.slice(0, BATCH_MAX_TABS);
  const skipped = tabs.length - eligible.length;

  const summary: BatchSummary = { ok: 0, failed: 0, skipped, errors: [], succeeded: [], cancelled: false };
  const report: Report = onProgress ?? (() => {});
  report({ done: 0, total: eligible.length, failed: 0, currentTitle: null });

  for (let i = 0; i < eligible.length; i++) {
    const tab = eligible[i];
    if (tab === undefined) continue;
    // Cancel is honored between tabs — an in-flight tab always completes so we
    // never leave a half-written export behind.
    if (deps.isCancelled?.() === true) {
      summary.cancelled = true;
      break;
    }
    try {
      await deps.activate(tab.id);
      const detect = (await deps.sendMessage(tab.id, { type: 'detect' })) as { type: string } | null;
      if (detect === null) throw new Error('no content script — reload the page once');
      const res = deps.capture !== undefined ? await deps.capture(tab.id) :
        await deps.sendMessage(tab.id, { type: 'getConversation', lazy: false, requestId: crypto.randomUUID() }) as ContentResponse | null;
      if (deps.isCancelled?.() === true) {
        summary.cancelled = true;
        break;
      }
      if (res?.type !== 'getConversation') {
        throw new Error(res !== null && res.type === 'error' ? res.message : 'no response');
      }
      if (res.conversation.messages.length === 0) throw new Error('empty conversation');
      report({ done: i, total: eligible.length, failed: summary.failed, currentTitle: res.conversation.title });
      await deps.produce(res.conversation, tab.id, i);
      summary.ok++;
      summary.succeeded.push({ tabId: tab.id, title: res.conversation.title,
        ...(res.capture === undefined ? {} : { capture: res.capture }) });
      deps.record?.({ tabId: tab.id, title: res.conversation.title });
    } catch (e) {
      if (deps.isCancelled?.() === true) {
        summary.cancelled = true;
        break;
      }
      summary.failed++;
      summary.errors.push({ tabId: tab.id, message: e instanceof Error ? e.message : String(e) });
    }
    report({ done: i + 1, total: eligible.length, failed: summary.failed, currentTitle: null });
  }
  return summary;
}
