// DOM -> canonical model parser. Single ordered pass per turn; text handlers run once per node.
import type { Conversation, Message, Part, ProjectFile, Source } from '@aice/core';

import type { SourceKind } from '../protocol.ts';
import { chatSelectors as S } from './selectors.ts';

type Src = Exclude<Source, 'chatgpt'>;

const toSrc = (k: SourceKind): Src => (k === 'unknown' || k === 'chatgpt' ? 'chat' : k);

/**
 * Best-effort conversation start date (1.5). Chat sites rarely expose a stable
 * <time datetime>, so probe a few candidates per host. Returns an ISO date
 * string, or undefined when nothing reliable exists (callers may pass their
 * own host-specific extraction on top). ChatGPT/Gemini/Copilot adapters call
 * this too — Claude-family hosts have no dated header in the current DOM, so
 * this stays undefined there rather than guessing.
 */
export function extractCreatedAt(root: ParentNode): string | undefined {
  const candidates = [
    'meta[property="article:published_time"]',
    'time[datetime]',
  ];
  for (const sel of candidates) {
    for (const el of root.querySelectorAll(sel)) {
      const raw =
        el instanceof HTMLMetaElement
          ? el.getAttribute('content')
          : el.getAttribute('datetime');
      if (raw === null || raw === '') continue;
      const d = new Date(raw);
      if (!Number.isNaN(d.getTime())) return d.toISOString();
      // Not parseable as a date — fall through to the next candidate.
    }
  }
  return undefined;
}

/** Collapse inline content to text, preserving line structure; used for user turns. */
function inlineText(el: Element): string {
  const out: string[] = [];
  for (const node of el.childNodes) {
    if (node.nodeType === Node.TEXT_NODE) out.push(node.textContent ?? '');
    else if (node.nodeType === Node.ELEMENT_NODE) {
      const e = node as Element;
      if (e.tagName === 'BR') out.push('\n');
      else out.push(e.textContent ?? '');
    }
  }
  return out.join('').replace(/[ \t]+\n/g, '\n').trim();
}

/** Parse one assistant turn's ordered parts (text/code/math/table/img/thinking/search/artifact). */
function parseAssistant(el: Element): Part[] {
  const parts: Part[] = [];
  let text: string[] = [];
  const flush = (): void => {
    const t = text.join('\n').trim();
    if (t !== '') parts.push({ kind: 'text', text: t });
    text = [];
  };

  for (const node of el.querySelectorAll('*')) {
    if (node.matches('pre')) {
      flush();
      const codeEl = node.querySelector('code');
      const m = /language-([\w+-]+)/.exec(codeEl?.className ?? '');
      parts.push({
        kind: 'code',
        lang: m?.[1] ?? node.getAttribute('data-lang') ?? '',
        body: codeEl?.textContent ?? node.textContent ?? '',
      });
      continue;
    }
    if (node.matches('table')) {
      flush();
      const rows = [...node.querySelectorAll('tr')];
      const cells = (tr: Element): string[] => [...tr.querySelectorAll('th, td')].map((c) => c.textContent?.trim() ?? '');
      parts.push({ kind: 'table', header: rows.length > 0 ? cells(rows[0] as Element) : [], rows: rows.slice(1).map(cells) });
      continue;
    }
    if (node.closest('pre') !== null || node.closest('table') !== null) continue;
    if (node.matches('details')) {
      flush();
      const body = node.querySelector(S.thinkingBody);
      parts.push({ kind: 'thinking', text: (body ?? node).textContent?.trim() ?? '' });
      continue;
    }
    if (node.matches('mjx-container, .math-display')) {
      flush();
      parts.push({ kind: 'math', tex: node.getAttribute('alttext') ?? node.textContent?.trim() ?? '', display: true });
      continue;
    }
    if (node.matches('.math-inline')) {
      flush();
      parts.push({ kind: 'math', tex: node.getAttribute('alttext') ?? node.textContent?.trim() ?? '', display: false });
      continue;
    }
    if (node.matches('img')) {
      flush();
      parts.push({ kind: 'image', src: node.getAttribute('src') ?? '', alt: node.getAttribute('alt') ?? '' });
      continue;
    }
    if (node.matches('a[href^="http"], a[target="_blank"]') && node.closest('[data-testid="web-search-results"]') !== null) {
      flush();
      parts.push({ kind: 'searchSource', title: node.textContent?.trim() ?? '', url: node.getAttribute('href') ?? '' });
      continue;
    }
    if (node.matches('[data-testid="artifact-card"]')) {
      flush();
      parts.push({
        kind: 'artifact',
        id: node.getAttribute('data-artifact-id') ?? '',
        title: (node.getAttribute('title') ?? node.textContent ?? '').trim(),
        mime: node.getAttribute('data-artifact-kind') ?? 'text/plain',
        body: '',
      });
      continue;
    }
    if (node.matches('[data-testid="tool-use"], [data-testid="agent-step"]')) {
      flush();
      parts.push({
        kind: 'toolUse',
        name:
          node.getAttribute('data-tool-name') ??
          node.querySelector('.step-name')?.textContent?.trim() ??
          'tool',
        input:
          node.getAttribute('data-tool-input') ??
          node.querySelector('.step-input')?.textContent?.trim() ??
          '',
        output:
          node.querySelector('.step-output')?.textContent?.trim() ?? node.textContent?.trim() ?? '',
      });
      continue;
    }
    if (node.matches('p, li, h1, h2, h3, h4, h5, h6') && node.closest('details') === null) {
      text.push(node.textContent ?? '');
    }
  }
  flush();
  return parts;
}


/** Optional per-host context (2.6): page URL and a per-message timestamp reader. */
export interface ParseContext {
  /** Canonical conversation URL (location.href in the content script). */
  url?: string | undefined;
  /** Per-turn wall-clock reader; return undefined where the DOM has no timestamp. */
  messageTime?(el: Element, index: number): string | undefined;
}

export function parseConversation(root: ParentNode, source: SourceKind, id: string, title: string, ctx: ParseContext = {}): Conversation {
  // Keep only the top-most match for each turn — discard elements whose
  // ancestor already matches the same selector (prevents double-counting on
  // broad class-name selectors).
  const dedup = (els: Element[]): Element[] => {
    const set = new Set(els);
    return els.filter((el) => {
      let p = el.parentElement;
      while (p) {
        if (set.has(p)) return false;
        p = p.parentElement;
      }
      return true;
    });
  };

  const rawUsers      = [...root.querySelectorAll(S.userTurn)];
  const rawAssistants = [...root.querySelectorAll(S.assistantTurn)];

  // Remove user-turn nodes that are also matched by the assistant selector
  // (e.g. a broad class-name selector shouldn't capture user bubbles).
  const assistantSet = new Set(rawAssistants);
  const users      = dedup(rawUsers.filter((el) => !assistantSet.has(el)));
  const assistants = dedup(rawAssistants);

  // Interleave by document order: exactly one pass over both lists with two cursors.
  const messages: Message[] = [];
  let ui = 0;
  let ai = 0;
  for (;;) {
    const u = users[ui];
    const a = assistants[ai];
    if (u === undefined && a === undefined) break;
    const takeUser =
      a === undefined || (u !== undefined && (u.compareDocumentPosition(a) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0);
    if (takeUser && u !== undefined) {
      messages.push({ id: `u${ui}`, role: 'user', parts: [{ kind: 'text', text: inlineText(u) }], createdAt: ctx.messageTime?.(u, ui) });
      ui++;
    } else if (a !== undefined) {
      messages.push({ id: `a${ai}`, role: 'assistant', parts: parseAssistant(a), createdAt: ctx.messageTime?.(a, ai) });
      ai++;
    } else {
      break;
    }
  }

  return { id, title, source: toSrc(source), messages, createdAt: extractCreatedAt(root), url: ctx.url };
}

/** True when no message carries any non-empty part (5.3 selector-drift signal). */
export function isEmptyConversation(c: Conversation): boolean {
  for (const m of c.messages) {
    for (const p of m.parts) {
      if (p.kind === 'text' && p.text.trim() !== '') return false;
      if ((p.kind === 'code' || p.kind === 'artifact') && p.body.trim() !== '') return false;
      if (p.kind !== 'text' && p.kind !== 'code' && p.kind !== 'artifact') return false;
    }
  }
  return true;
}

/** Project files for the project adapter (path + body read from the project UI list). */
export function parseProjectFiles(root: ParentNode): ProjectFile[] {
  return [...root.querySelectorAll('[data-testid="project-file"]')].map((row, i) => ({
    path: row.querySelector('.file-name')?.textContent?.trim() ?? `file-${i}`,
    mime: 'text/plain',
    content: row.querySelector('pre')?.textContent ?? '',
  }));
}
