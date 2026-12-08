import { describe, expect, it, vi } from 'vitest';

import { initHistoryView } from '../src/panel/historyView.ts';
import { createMemoryRepo, HistoryLibrary, type HistoryEntry } from '../src/panel/history.ts';
import type { Conversation } from '@aice/core';

function conv(id: string, title: string, text: string): Conversation {
  return { id, title, source: 'chat', messages: [{ id: 'm0', role: 'user', parts: [{ kind: 'text', text }] }] };
}

async function mount(seed: HistoryEntry[]) {
  document.body.textContent = '';
  const container = document.createElement('div');
  document.body.append(container);
  const lib = new HistoryLibrary(createMemoryRepo(seed));
  const loaded: string[] = [];
  const deleted: string[] = [];
  initHistoryView(container, () => lib.list(), {
    onLoad: (c) => loaded.push(c.id),
    onExportAgain: () => {},
    onDelete: async (key) => {
      deleted.push(key);
      await lib.remove(key);
    },
    onClearAll: async () => {
      for (const en of await lib.list()) await lib.remove(en.key);
    },
  });
  await new Promise((r) => setTimeout(r, 0));
  return { container, loaded, deleted, lib };
}

const e = (key: string, title: string, text: string): HistoryEntry => ({
  key,
  conversation: conv(key, title, text),
  exportedAt: '2026-09-25T10:00:00.000Z',
  formats: ['md'],
});

describe('Phase E1: history view rendering', () => {
  it('renders one row per entry with textContent-only metadata', async () => {
    const { container } = await mount([e('a', 'Alpha chat', 'x'), e('b', 'Beta chat', 'y')]);
    const rows = container.querySelectorAll('.history-row');
    expect(rows.length).toBe(2);
    expect(container.querySelector('.history-title')?.textContent).toBe('Alpha chat');
    expect(container.querySelector('.history-meta')?.textContent).toContain('2026.09.25 10:00');
  });

  it('search box filters rows live (debounced at 150ms)', async () => {
    const { container } = await mount([e('a', 'Alpha chat', 'x'), e('b', 'Beta chat', 'y')]);
    const input = container.querySelector('input') as HTMLInputElement;
    input.value = 'beta';
    input.dispatchEvent(new Event('input'));
    await new Promise((r) => setTimeout(r, 200));
    expect(container.querySelectorAll('.history-row').length).toBe(1);
    expect(container.querySelector('.history-title')?.textContent).toBe('Beta chat');
  });

  it('clear all requires a two-step confirm and empties the library (2.3)', async () => {
    const { container, lib } = await mount([e('a', 'Alpha', 'x'), e('b', 'Beta', 'y')]);
    vi.useFakeTimers();
    try {
      const btn = container.querySelector('.history-head-row .history-delete') as HTMLButtonElement;
      btn.click(); // arm
      expect(btn.textContent).toBe('Really clear all?');
      expect((await lib.list()).length).toBe(2); // not cleared yet
      btn.click(); // confirm
      await vi.advanceTimersByTimeAsync(0);
      expect((await lib.list()).length).toBe(0);
      expect(container.querySelectorAll('.history-row').length).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('clear all disarms after 3s without confirmation (2.3)', async () => {
    const { container, lib } = await mount([e('a', 'Alpha', 'x')]);
    vi.useFakeTimers();
    try {
      const btn = container.querySelector('.history-head-row .history-delete') as HTMLButtonElement;
      btn.click(); // arm
      await vi.advanceTimersByTimeAsync(3_100);
      expect(btn.textContent).toBe('Clear all');
      expect((await lib.list()).length).toBe(1); // untouched
    } finally {
      vi.useRealTimers();
    }
  });

  it('delete removes the entry and re-renders', async () => {
    const { container, lib } = await mount([e('a', 'Alpha', 'x')]);
    (container.querySelector('.history-row .history-delete') as HTMLButtonElement).click();
    await new Promise((r) => setTimeout(r, 0));
    expect((await lib.list()).length).toBe(0);
    expect(container.querySelectorAll('.history-row').length).toBe(0);
  });

  it('load-back invokes the callback with the conversation', async () => {
    const { container, loaded } = await mount([e('a', 'Alpha', 'x')]);
    (container.querySelector('.history-main') as HTMLButtonElement).click();
    expect(loaded).toEqual(['a']);
  });

  it('shows an empty-state message when nothing is stored', async () => {
    const { container } = await mount([]);
    expect(container.querySelector('.history-empty')?.textContent).toContain('No exports in this history yet');
  });
});
