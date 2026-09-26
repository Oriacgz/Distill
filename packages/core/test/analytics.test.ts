import { describe, expect, it } from 'vitest';

import { analyzeConversation } from '../src/irs/analytics.ts';
import { countTokens } from '../src/irs/budget.ts';
import type { Conversation } from '../src/model.ts';

const conv: Conversation = {
  id: 'a1',
  title: 'Analytics test',
  source: 'chat',
  messages: [
    { id: 'u0', role: 'user', parts: [{ kind: 'text', text: 'The API must have rate limiting.' }] },
    {
      id: 'a0',
      role: 'assistant',
      parts: [
        { kind: 'text', text: 'Sure.' },
        { kind: 'code', lang: 'ts', body: 'const x = 1;' },
        { kind: 'thinking', text: 'reasoning here' },
      ],
    },
  ],
};

describe('Phase F: token analytics', () => {
  it('per-message counts sum to the total and match the real tokenizer', () => {
    const r = analyzeConversation(conv);
    expect(r.perMessage.map((m) => m.tokens).reduce((a, b) => a + b, 0)).toBe(r.totalTokens);
    const u0 = r.perMessage.find((m) => m.id === 'u0');
    expect(u0?.tokens).toBe(countTokens('The API must have rate limiting.'));
    expect(r.totalTokens).toBeGreaterThan(0);
  });

  it('splits by role and by part kind', () => {
    const r = analyzeConversation(conv);
    expect(r.byRole.user).toBe(countTokens('The API must have rate limiting.'));
    expect(r.byRole.user + r.byRole.assistant).toBe(r.totalTokens);
    expect(r.byKind.code).toBe(countTokens('const x = 1;'));
    expect(r.byKind.thinking).toBe(countTokens('reasoning here'));
    expect(r.byKind.text).toBe(countTokens('Sure.') + countTokens('The API must have rate limiting.'));
    expect(r.byKind.toolUse).toBe(0);
    expect(r.byKind.text + r.byKind.code + r.byKind.thinking + r.byKind.toolUse).toBe(r.totalTokens);
  });

  it('ranks the heaviest messages, stable on ties', () => {
    const big: Conversation = {
      ...conv,
      messages: [
        { id: 'small', role: 'user', parts: [{ kind: 'text', text: 'hi' }] },
        { id: 'big1', role: 'assistant', parts: [{ kind: 'text', text: 'word '.repeat(100) }] },
        { id: 'big2', role: 'assistant', parts: [{ kind: 'text', text: 'word '.repeat(100) }] },
      ],
    };
    const r = analyzeConversation(big);
    expect(r.heaviest.length).toBeLessThanOrEqual(5);
    expect(r.heaviest[0]?.tokens).toBeGreaterThanOrEqual(r.heaviest[r.heaviest.length - 1]?.tokens ?? 0);
    expect(r.heaviest.map((m) => m.id)).toEqual(['big1', 'big2', 'small']);
  });

  it('cost estimates scale linearly from the price table', () => {
    const r = analyzeConversation(conv);
    expect(r.estimatedCosts.length).toBe(6);
    for (const row of r.estimatedCosts) {
      expect(row.costUsd).toBeCloseTo((r.totalTokens / 1_000_000) * row.inputUsdPer1M, 12);
    }
    const sorted = [...r.estimatedCosts].sort((a, b) => a.inputUsdPer1M - b.inputUsdPer1M);
    expect(sorted[0]?.costUsd).toBeLessThanOrEqual(sorted[sorted.length - 1]?.costUsd ?? 0);
  });

  it('the price table carries the models people actually use (Sept 2026 snapshot)', () => {
    const r = analyzeConversation(conv);
    const names = r.estimatedCosts.map((c) => c.model);
    expect(names).toEqual([
      'GPT-5.5', 'GPT-5 Mini', 'Claude Opus 4.6', 'Claude Sonnet 4.6', 'Gemini 3 Pro', 'Gemini 3 Flash',
    ]);
  });

  it('handles the empty conversation edge', () => {
    const r = analyzeConversation({ id: 'e', title: 'empty', source: 'chat', messages: [] });
    expect(r.totalTokens).toBe(0);
    expect(r.perMessage).toEqual([]);
    expect(r.heaviest).toEqual([]);
    expect(r.estimatedCosts.every((c) => c.costUsd === 0)).toBe(true);
  });
});
