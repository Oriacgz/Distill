import { describe, expect, it } from 'vitest';

import { applyEviction, createMemoryRepo, historyKey, HistoryLibrary, searchHistory, type HistoryEntry } from '../src/panel/history.ts';
import type { Conversation } from '@aice/core';

function conv(id: string, title: string, text: string): Conversation {
  return { id, title, source: 'chat', messages: [{ id: 'm0', role: 'user', parts: [{ kind: 'text', text }] }] };
}

function entry(key: string, exportedAt: string, conversation: Conversation): HistoryEntry {
  return { key, conversation, exportedAt, formats: ['md'] };
}

describe('Phase E1: history key', () => {
  it('uses provider identity and ignores titles and URL query strings', () => {
    expect(historyKey(conv('c1', 'T1', 'x'))).toBe('chat:c1');
    expect(historyKey(conv('current', 'My chat', 'x'))).toBeUndefined();
    expect(historyKey({ id: 'current', url: 'https://chatgpt.com/c/one?ref=test', source: 'chatgpt' }))
      .toBe('chatgpt:https://chatgpt.com/c/one');
  });
});

describe('Phase E1: search', () => {
  const entries = [
    entry('a', '2026-01-01T00:00:00Z', conv('c1', 'Retry loop debugging', 'nothing relevant here')),
    entry('b', '2026-01-02T00:00:00Z', conv('c2', 'Unrelated', 'the bug is in the retry loop logic')),
    entry('c', '2026-01-03T00:00:00Z', conv('c3', 'Other', 'some other body')),
  ];

  it('matches titles case-insensitively', () => {
    // 'retry loop debug' occurs in a's title but not in b's body ('retry loop logic')
    expect(searchHistory(entries, 'RETRY LOOP DEBUG').map((e) => e.key)).toEqual(['a']);
  });

  it('matches message bodies', () => {
    expect(searchHistory(entries, 'bug is in the retry').map((e) => e.key)).toEqual(['b']);
  });

  it('empty query returns everything', () => {
    expect(searchHistory(entries, '  ').length).toBe(3);
  });
});

describe('Phase E1: eviction', () => {
  it('drops oldest entries beyond capacity, purely', () => {
    const input = Array.from({ length: 5 }, (_, i) => entry(`k${i}`, new Date(2026, 0, i + 1).toISOString(), conv(`c${i}`, `t${i}`, 'x')));
    const { entries: out, evicted } = applyEviction(input, 3);
    expect(out.map((e) => e.key)).toEqual(['k2', 'k3', 'k4']);
    expect(evicted.map((e) => e.key)).toEqual(['k0', 'k1']);
    expect(input.length).toBe(5); // input untouched
  });
});

describe('History snapshots', () => {
  it('rejects invalid backups before changing history and preserves entries at capacity', async () => {
    const existing = Array.from({ length: 200 }, (_, i) => entry('old-' + i, '2025-01-01T00:00:00Z', conv('a', 'Saved', 'x')));
    const lib = new HistoryLibrary(createMemoryRepo(existing));
    const incoming = entry('new', '2026-01-01T00:00:00Z', conv('b', 'New', 'y'));
    const backup = { format: 'distill-history', version: 1, entries: [incoming, { key: 'broken' }] };
    await expect(lib.restore(JSON.stringify(backup))).rejects.toThrow('not a valid Distill history backup');
    await expect(lib.restore(JSON.stringify({ ...backup, entries: [incoming, existing[0]] })))
      .resolves.toEqual({ added: 0, duplicates: 1, full: 1 });
    expect((await lib.list()).map((item) => item.key)).toEqual(existing.map((item) => item.key));
  });

  it('preserves earlier snapshots and keeps XML with the export that created it', async () => {
    const repo = createMemoryRepo();
    const lib = new HistoryLibrary(repo);
    const c = conv('c1', 'My chat', 'hello');
    await lib.save(c, ['irs-xml'], '<xml/>');
    const subset = { ...c, messages: [] };
    await lib.save(subset, ['md']);
    await lib.save({ ...c, id: 'c2' }, ['md']);
    const list = await lib.list();
    expect(list).toHaveLength(3);
    expect(new Set(list.map((item) => item.key)).size).toBe(3);
    expect(list.find((item) => item.formats.includes('irs-xml'))?.xml).toBe('<xml/>');
    expect(list.find((item) => item.conversation.messages.length === 0)?.xml).toBeUndefined();
    expect(list.filter((item) => item.conversationKey === 'chat:c1')).toHaveLength(2);
  });

  it('evicts oldest entries on save beyond the cap', async () => {
    const repo = createMemoryRepo();
    const lib = new HistoryLibrary(repo);
    for (let i = 0; i < 205; i++) {
      await lib.save(conv(`c${i}`, `t${i}`, 'x'), ['md']);
    }
    const list = await lib.list();
    expect(list.length).toBe(200);
    // c0 has the strictly smallest (or tie-broken-earliest) timestamp: always evicted.
    // c204 has the largest (or tie-broken-latest): always survives.
    expect(list.find((e) => e.conversationKey === 'chat:c0')).toBeUndefined();
    expect(list.find((e) => e.conversationKey === 'chat:c204')).toBeDefined();
  });
});
