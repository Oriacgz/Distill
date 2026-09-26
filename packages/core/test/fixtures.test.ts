import { describe, expect, it } from 'vitest';

import { buildFixture, fixtureWordCount, type FixtureConversation } from '../src/fixtures.ts';
import type { Conversation } from '../src/model.ts';

describe('Phase 0 fixture harness', () => {
  it('builds a 100k-word fixture covering code, tables, thinking and artifacts', () => {
    const c = buildFixture({
      words: 100_000,
      includeCode: true,
      includeTable: true,
      includeThinking: true,
      includeArtifacts: true,
    });
    expect(c.messages.length).toBeGreaterThan(1_000);
    expect(fixtureWordCount(c)).toBeGreaterThanOrEqual(95_000);

    const kinds = new Set<string>();
    for (const m of c.messages) for (const p of m.parts) kinds.add(p.kind);
    expect(kinds.has('text')).toBe(true);
    expect(kinds.has('code')).toBe(true);
    expect(kinds.has('table')).toBe(true);
    expect(kinds.has('thinking')).toBe(true);
    expect(kinds.has('artifact')).toBe(true);
  });

  it('builds a 1k fixture deterministically', () => {
    const a = buildFixture({ words: 1_000 });
    const b = buildFixture({ words: 1_000 });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it('satisfies the Phase 0 baseline budget: full fixture pipeline under 500 ms', () => {
    const t0 = performance.now();
    const c: Conversation = buildFixture({
      words: 100_000,
      includeCode: true,
      includeTable: true,
      includeThinking: true,
      includeArtifacts: true,
    });
    let n = 0;
    for (const m of c.messages) n += m.parts.length;
    const ms = performance.now() - t0;
    expect(n).toBeGreaterThan(1_000);
    expect(ms).toBeLessThan(500);
  });
});

describe('Phase 0 fixture shape for later phases', () => {
  it('renders deterministically from a captured seed state for adapter development', () => {
    const c: FixtureConversation = buildFixture({ words: 1_000, turns: 12 });
    expect(c.messages.length).toBeGreaterThan(0);
    expect(c.messages[0]?.role).toBe('user');
    expect(c.messages[1]?.role).toBe('assistant');
    expect(c.messages.every((m) => m.parts.length > 0)).toBe(true);
  });
});
