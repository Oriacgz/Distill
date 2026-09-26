import { describe, expect, it } from 'vitest';

import { runBatch, SUPPORTED_BATCH_URLS, type BatchDeps } from '../src/panel/batch.ts';
import type { Conversation } from '@aice/core';

function conv(title: string): Conversation {
  return { id: 'current', title, source: 'chat', messages: [{ id: 'm0', role: 'user', parts: [{ kind: 'text', text: 'hi' }] }] };
}

interface FakeTab {
  id: number;
  url: string;
  conversation?: Conversation;
  detectFails?: boolean;
  emptyConversation?: boolean;
  errorMessage?: string;
}

function makeDeps(tabs: FakeTab[], calls: { activated: number[]; produced: string[] }) {
  const deps: BatchDeps = {
    async tabsQuery(q) {
      expect(q.url).toEqual(SUPPORTED_BATCH_URLS);
      return tabs.map((t) => ({ id: t.id, url: t.url }));
    },
    async sendMessage(tabId: number, message: unknown): Promise<unknown> {
      const t = tabs.find((x) => x.id === tabId);
      if (t === undefined) return null;
      if ((message as { type: string }).type === 'detect') {
        return t.detectFails === true ? null : { type: 'detect', source: 'chat' };
      }
      if (t.detectFails === true) return null;
      if (t.emptyConversation === true) return { type: 'getConversation', conversation: { ...conv(t.url), messages: [] } };
      if (t.errorMessage !== undefined) return { type: 'error', message: t.errorMessage };
      return { type: 'getConversation', conversation: t.conversation ?? conv(`from-${tabId}`) };
    },
    async activate(tabId) {
      calls.activated.push(tabId);
    },
    async produce(c) {
      calls.produced.push(c.title);
    },
  };
  return deps;
}

describe('Phase E2: batch export orchestration', () => {
  it('exports every eligible tab sequentially, in tab order — across all four hosts', async () => {
    const calls = { activated: [] as number[], produced: [] as string[] };
    const deps = makeDeps(
      [
        { id: 1, url: 'https://claude.ai/chat/a', conversation: conv('Alpha') },
        { id: 2, url: 'https://chatgpt.com/c/b', conversation: conv('Beta') },
        { id: 3, url: 'https://gemini.google.com/app/c', conversation: conv('Gamma') },
        { id: 4, url: 'https://copilot.microsoft.com/chats/d', conversation: conv('Delta') },
      ],
      calls,
    );
    const summary = await runBatch(deps);
    expect(summary).toEqual({ ok: 4, failed: 0, skipped: 0, errors: [], succeeded: calls.produced.map((t, i) => ({ tabId: i + 1, title: t })), cancelled: false });
    expect(calls.activated).toEqual([1, 2, 3, 4]);
    expect(calls.produced).toEqual(['Alpha', 'Beta', 'Gamma', 'Delta']);
  });

  it('batch URL list covers every host the manifest grants permissions for', () => {
    // 2.1.0 added Gemini + Copilot adapters; batch must not silently lag behind.
    expect(SUPPORTED_BATCH_URLS).toContain('https://gemini.google.com/*');
    expect(SUPPORTED_BATCH_URLS).toContain('https://copilot.microsoft.com/*');
  });

  it('isolates per-tab failures and keeps going, reporting an error summary', async () => {
    const calls = { activated: [] as number[], produced: [] as string[] };
    const deps = makeDeps(
      [
        { id: 1, url: 'https://claude.ai/chat/a', detectFails: true }, // no content script
        { id: 2, url: 'https://claude.ai/chat/b', conversation: conv('Works') },
        { id: 3, url: 'https://chatgpt.com/c/c', errorMessage: 'drift' },
        { id: 4, url: 'https://chatgpt.com/c/d', emptyConversation: true },
      ],
      calls,
    );
    const progress: { done: number; total: number; failed: number }[] = [];
    const summary = await runBatch(deps, (p) => progress.push({ done: p.done, total: p.total, failed: p.failed }));
    expect(summary.ok).toBe(1);
    expect(summary.failed).toBe(3);
    expect(summary.errors.map((e) => e.tabId)).toEqual([1, 3, 4]);
    expect(calls.produced).toEqual(['Works']);
    expect(progress[progress.length - 1]).toEqual({ done: 4, total: 4, failed: 3 });
  });

  it('caps at 20 tabs and reports the rest as skipped', async () => {
    const calls = { activated: [] as number[], produced: [] as string[] };
    const tabs = Array.from({ length: 25 }, (_, i) => ({ id: i, url: 'https://claude.ai/chat/x' }));
    const summary = await runBatch(makeDeps(tabs, calls));
    expect(summary.ok).toBe(20);
    expect(summary.skipped).toBe(5);
    expect(calls.activated.length).toBe(20);
  });

  it('reports zero progress for zero tabs without producing anything', async () => {
    const calls = { activated: [] as number[], produced: [] as string[] };
    const seen: unknown[] = [];
    const summary = await runBatch(makeDeps([], calls), (p) => seen.push(p));
    expect(summary).toEqual({ ok: 0, failed: 0, skipped: 0, errors: [], succeeded: [], cancelled: false });
    expect(seen).toEqual([{ done: 0, total: 0, failed: 0, currentTitle: null }]);
  });

  it('cancel between tabs stops the run; the in-flight tab completes (2.1)', async () => {
    const calls = { activated: [] as number[], produced: [] as string[] };
    const deps = makeDeps(
      [
        { id: 1, url: 'https://claude.ai/chat/a', conversation: conv('Alpha') },
        { id: 2, url: 'https://claude.ai/chat/b', conversation: conv('Beta') },
        { id: 3, url: 'https://claude.ai/chat/c', conversation: conv('Gamma') },
      ],
      calls,
    );
    let cancelAfterFirst = false;
    const summary = await runBatch({
      ...deps,
      isCancelled: () => cancelAfterFirst,
      async produce(c, tabId, index) {
        await deps.produce(c, tabId, index);
        if (index === 0) cancelAfterFirst = true; // user hits Cancel during tab 2's wait
      },
    });
    expect(summary.cancelled).toBe(true);
    expect(summary.ok).toBe(1); // in-flight tab finished; rest skipped
    expect(calls.produced).toEqual(['Alpha']);
  });

  it('collects per-tab successes alongside failures (2.1)', async () => {
    const calls = { activated: [] as number[], produced: [] as string[] };
    const deps = makeDeps(
      [
        { id: 1, url: 'https://claude.ai/chat/a', conversation: conv('Alpha') },
        { id: 2, url: 'https://chatgpt.com/c/b', errorMessage: 'drift' },
        { id: 3, url: 'https://gemini.google.com/app/c', conversation: conv('Gamma') },
      ],
      calls,
    );
    const summary = await runBatch(deps);
    expect(summary.succeeded).toEqual([
      { tabId: 1, title: 'Alpha' },
      { tabId: 3, title: 'Gamma' },
    ]);
    expect(summary.errors).toEqual([{ tabId: 2, message: 'drift' }]);
  });
});
