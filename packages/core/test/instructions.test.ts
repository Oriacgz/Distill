import { describe, expect, it } from 'vitest';

import { exportProjectInstructions } from '../src/export/instructions.ts';
import { buildFixture } from '../src/fixtures.ts';
import type { Conversation } from '../src/model.ts';

const short: Conversation = {
  id: 'i1',
  title: 'Short one',
  source: 'chat',
  messages: [
    { id: 'u0', role: 'user', parts: [{ kind: 'text', text: 'The API must have rate limiting on all endpoints.' }] },
    { id: 'u1', role: 'user', parts: [{ kind: 'text', text: 'What about caching?' }] },
  ],
};

describe('Phase C2: project instructions export', () => {
  it('short conversation: deterministic outline of user directives', () => {
    const a = exportProjectInstructions(short);
    const b = exportProjectInstructions(short);
    expect(a).toBe(b);
    expect(a).toContain('# Project Instructions');
    expect(a).toContain('- The API must have rate limiting on all endpoints');
    expect(a).not.toContain('What about caching'); // questions excluded
  });

  it('short conversation with no durable instructions: fallback line', () => {
    const c: Conversation = {
      id: 'i2',
      title: 'Empty',
      source: 'chat',
      messages: [{ id: 'u', role: 'user', parts: [{ kind: 'text', text: 'hi' }] }],
    };
    expect(exportProjectInstructions(c)).toContain('(No durable instructions found');
  });

  it('long conversation: distilled via the IRS engine into constraint bullets', () => {
    const fix = buildFixture({ words: 20_000 });
    const c: Conversation = {
      ...fix,
      messages: [
        { id: 'mu', role: 'user', parts: [{ kind: 'text', text: 'The deployment must have zero downtime. database: postgres' }] },
        ...fix.messages,
      ],
    };
    const out = exportProjectInstructions(c);
    expect(out).toContain('# Project Instructions');
    expect(out).toContain('zero downtime');
    expect(out.length).toBeLessThan(8_000); // distilled, not the whole 20k words
  });
});
