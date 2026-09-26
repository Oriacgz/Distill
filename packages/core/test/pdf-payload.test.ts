import { describe, expect, it } from 'vitest';

import { buildPdfPayload, PDF_FONT_STACK, type PdfPayloadOptions } from '../src/export/pdf-payload.ts';
import type { Conversation } from '../src/model.ts';

const conv: Conversation = {
  id: 'p1',
  title: 'Payload test',
  source: 'chat',
  messages: [
    { id: 'u0', role: 'user', parts: [{ kind: 'text', text: 'question' }] },
    {
      id: 'a0',
      role: 'assistant',
      parts: [
        { kind: 'text', text: 'answer with **bold**' },
        { kind: 'code', lang: 'ts', body: 'const z = 3;' },
        { kind: 'thinking', text: 'secret reasoning' },
      ],
    },
  ],
};

const base: PdfPayloadOptions = {
  includeThinking: true,
  includeToolUse: true,
  includeSearchSources: true,
  includeArtifacts: true,
  includeImages: true,
  includeTitle: true,
  colorScheme: 'light',
  includeConversationLink: false,
  includeTimestamps: false,
  theme: 'dark',
  marginsMm: 20,
  toc: true,
};

function flatText(tokens: readonly unknown[]): string {
  return JSON.stringify(tokens);
}

describe('Phase 2.5.1 PDF payload builder', () => {
  it('emits the layout contract with the Noto font stack', () => {
    const doc = buildPdfPayload(conv, base);
    expect(doc.version).toBe(1);
    expect(doc.theme).toBe('dark');
    expect(doc.marginsMm).toEqual({ top: 20, right: 20, bottom: 20, left: 20 });
    expect(doc.toc).toBe(true);
    expect(doc.thinkingStyle).toBe('callout');
    expect(doc.fonts).toEqual([...PDF_FONT_STACK]);
    expect(doc.fonts.some((f) => f.includes('CJK'))).toBe(true);
    expect(doc.fonts.some((f) => f.includes('Arabic'))).toBe(true);
  });

  it('carries the markdown-derived AST including code and hidden thinking', () => {
    const doc = buildPdfPayload(conv, base);
    const text = flatText(doc.tokens);
    expect(text).toContain('bold');
    expect(text).toContain('const z = 3;');
    expect(text).toContain('secret reasoning');
  });

  it('drops thinking content from the payload when toggled off', () => {
    const doc = buildPdfPayload(conv, { ...base, includeThinking: false });
    expect(doc.thinkingStyle).toBe('omit');
    expect(flatText(doc.tokens)).not.toContain('secret reasoning');
  });

  it('is JSON-serializable (the only thing that ever leaves the browser)', () => {
    const doc = buildPdfPayload(conv, base);
    const round = JSON.parse(JSON.stringify(doc)) as typeof doc;
    expect(round.tokens.length).toBe(doc.tokens.length);
  });
});
