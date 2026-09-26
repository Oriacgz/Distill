// 2.5.1 PDF payload builder: a compact layout document (Markdown-derived AST + layout flags)
// and nothing else. The AST comes from lexing the Markdown export once (marked, lexer only).
import { marked, type Token } from 'marked';

import type { Conversation } from '../model.ts';
import { exportMarkdown } from './md.ts';
import type { ExportOptions } from './options.ts';

/** Server-contract font stack: CJK/Arabic-safe Noto fallbacks. */
export const PDF_FONT_STACK = ['Noto Sans', 'Noto Sans CJK SC', 'Noto Sans Arabic', 'Noto Naskh Arabic', 'sans-serif'] as const;

export interface PdfLayoutDoc {
  version: 1;
  theme: 'light' | 'dark';
  marginsMm: { top: number; right: number; bottom: number; left: number };
  toc: boolean;
  thinkingStyle: 'callout' | 'omit';
  fonts: string[];
  tokens: Token[];
}

export interface PdfPayloadOptions extends ExportOptions {
  theme: 'light' | 'dark';
  marginsMm: number;
  toc: boolean;
}

export function buildPdfPayload(c: Conversation, o: PdfPayloadOptions): PdfLayoutDoc {
  const md = exportMarkdown(c, o);
  return {
    version: 1,
    theme: o.theme,
    marginsMm: { top: o.marginsMm, right: o.marginsMm, bottom: o.marginsMm, left: o.marginsMm },
    toc: o.toc,
    thinkingStyle: o.includeThinking ? 'callout' : 'omit',
    fonts: [...PDF_FONT_STACK],
    tokens: marked.lexer(md) as Token[],
  };
}
