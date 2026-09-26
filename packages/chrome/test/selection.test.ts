// Regression tests for the "Compact ignores the selection" bugfix (user report:
// Compact always showed the FULL conversation's token count no matter what was
// selected). compact.ts can't be imported in a Node/happy-dom test (Worker +
// chrome.* at module scope), so the selection-restriction contract is pinned
// through the shared pure helper it now uses, plus source-level assertions.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { setState, selectedConversation, initialState } from '../src/panel/store.ts';
import type { Conversation } from '@aice/core';

const CONV: Conversation = {
  id: 'sel1',
  title: 'Selection test',
  source: 'chat',
  messages: [
    { id: 'u0', role: 'user', parts: [{ kind: 'text', text: 'first user message' }] },
    { id: 'a0', role: 'assistant', parts: [{ kind: 'text', text: 'first assistant answer' }] },
    { id: 'u1', role: 'user', parts: [{ kind: 'text', text: 'second user message' }] },
    { id: 'a1', role: 'assistant', parts: [{ kind: 'text', text: 'second assistant answer' }] },
  ],
};

describe('selectedConversation (shared by Export and Compact)', () => {
  it('returns null when nothing is loaded', () => {
    setState({ conversation: null, selection: [] });
    expect(selectedConversation()).toBeNull();
  });

  it('restricts messages to the selection, keeping conversation identity', () => {
    setState({ conversation: CONV, selection: [1, 2] });
    const c = selectedConversation();
    expect(c).not.toBeNull();
    expect(c?.id).toBe('sel1');
    expect(c?.title).toBe('Selection test');
    expect(c?.messages.map((m) => m.id)).toEqual(['a0', 'u1']);
  });

  it('select-all returns every message; empty selection yields zero messages', () => {
    setState({ conversation: CONV, selection: [0, 1, 2, 3] });
    expect(selectedConversation()?.messages.length).toBe(4);
    setState({ selection: [] });
    expect(selectedConversation()?.messages.length).toBe(0);
    setState({ conversation: initialState.conversation, selection: initialState.selection });
  });
});

describe('compact() honors the selection (source contract)', () => {
  const SRC = readFileSync(join(import.meta.dirname, '../src/panel/compact.ts'), 'utf8');

  it('compacts the selection-filtered conversation, not getState().conversation', () => {
    // The bug: the old code destructured the raw conversation from state.
    expect(SRC).not.toMatch(/const\s*\{\s*conversation,\s*settings\s*\}\s*=\s*getState\(\)/);
    expect(SRC).toContain('selectedConversation()');
  });

  it('rejects with a clear message when the selection is empty', () => {
    expect(SRC).toContain('select at least one message first');
  });
});
