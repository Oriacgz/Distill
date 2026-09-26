// Phase D: ChatGPT (chatgpt.com) DOM parser. Mirrors dom.ts's contract:
// parseChatgpt(root, id, title) -> Conversation with interleaved user/assistant
// messages and typed parts. No Claude selectors are reused — chatgpt.com's DOM
// is entirely different (data-message-author-role articles on a <main> stream).
import type { Conversation, Message, Part } from '@aice/core';
import { extractCreatedAt, type ParseContext } from './dom.ts';

export const gptSelectors = {
  // Primary selector still used by current ChatGPT; fallback covers older builds.
  turn: '[data-message-author-role]',
  userTurn: '[data-message-author-role="user"]',
  assistantTurn: '[data-message-author-role="assistant"]',
  // Additional fallback selectors for UI variants (container testids).
  turnFallback: '[data-testid^="conversation-turn"]',
  codeBlock: 'pre',
  codeLang: 'code[class*="language-"]',
  table: 'table',
  img: 'img',
} as const;

/** Collapse inline content to text preserving line structure (user turns).
 * Strips action buttons and edit controls, preserving user message text and newlines. */
function inlineText(el: Element): string {
  const container =
    el.querySelector('.whitespace-pre-wrap') ??
    el.querySelector('[data-message-text-content]') ??
    el;
  const clone = container.cloneNode(true) as Element;
  // Remove action buttons, edit buttons, copy icons
  for (const b of clone.querySelectorAll('button, svg, [role="button"], [aria-label]')) {
    b.remove();
  }
  // Preserve linebreaks and paragraphs
  for (const br of clone.querySelectorAll('br')) {
    br.replaceWith(document.createTextNode('\n'));
  }
  for (const p of clone.querySelectorAll('p')) {
    p.appendChild(document.createTextNode('\n'));
  }
  return (clone.textContent ?? '').replace(/[ \t]+\n/g, '\n').trim();
}

/** Parse one assistant turn's ordered parts (text/code/table/img). */
function parseAssistant(el: Element): Part[] {
  const contentEl = el.querySelector('.markdown, [class*="markdown"]') ?? el;
  const parts: Part[] = [];
  let text: string[] = [];
  const flush = (): void => {
    const t = text.join('\n').trim();
    if (t !== '') parts.push({ kind: 'text', text: t });
    text = [];
  };

  for (const node of contentEl.querySelectorAll('*')) {
    if (node.closest('button') !== null || node.closest('[role="button"]') !== null) continue;
    if (node.matches('pre')) {
      flush();
      const codeEl = node.querySelector('code');
      const m = /language-([\w+-]+)/.exec(codeEl?.className ?? '');
      parts.push({
        kind: 'code',
        lang: m?.[1] ?? '',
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
    if (node.matches('img')) {
      flush();
      parts.push({ kind: 'image', src: node.getAttribute('src') ?? '', alt: node.getAttribute('alt') ?? '' });
      continue;
    }
    if (node.matches('p, h1, h2, h3, h4, h5, h6, blockquote') || (node.matches('li') && !node.querySelector('p'))) {
      const clone = node.cloneNode(true) as Element;
      for (const b of clone.querySelectorAll('button, svg, [role="button"], [aria-label]')) {
        b.remove();
      }
      text.push(clone.textContent ?? '');
    }
  }
  flush();

  // Fallback: if no structured parts were extracted but there IS text content,
  // capture it as a single text part so the conversation isn't treated as empty.
  if (parts.length === 0) {
    const clone = contentEl.cloneNode(true) as Element;
    for (const b of clone.querySelectorAll('button, svg, [role="button"]')) b.remove();
    const t = clone.textContent?.trim() ?? '';
    if (t !== '') parts.push({ kind: 'text', text: t });
  }
  return parts;
}

export function parseChatgpt(root: ParentNode, id: string, title: string, ctx: ParseContext = {}): Conversation {
  // Try primary selectors first
  const users = [...root.querySelectorAll<HTMLElement>(gptSelectors.userTurn)];
  const assistants = [...root.querySelectorAll<HTMLElement>(gptSelectors.assistantTurn)];

  // Fallback: if data-message-author-role wasn't found, inspect conversation-turn containers
  if (users.length === 0 && assistants.length === 0) {
    const turns = [...root.querySelectorAll<HTMLElement>(gptSelectors.turnFallback)];
    for (const t of turns) {
      const isAssistant =
        t.querySelector('[data-message-author-role="assistant"]') !== null ||
        t.querySelector('.markdown, [class*="markdown"], [data-message-model-slug]') !== null;
      if (isAssistant) {
        assistants.push(t);
      } else {
        users.push(t);
      }
    }
  }

  // Interleave by document order, two cursors, one pass.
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

  return { id, title, source: 'chatgpt', messages, createdAt: extractCreatedAt(root), url: ctx.url };
}

/** True when no message carries any non-empty part (selector-drift signal). */
export function isChatgptConversationEmpty(c: Conversation): boolean {
  for (const m of c.messages) {
    for (const p of m.parts) {
      if (p.kind === 'text' && p.text.trim() !== '') return false;
      if ((p.kind === 'code' || p.kind === 'artifact') && p.body.trim() !== '') return false;
      if (p.kind !== 'text' && p.kind !== 'code' && p.kind !== 'artifact') return false;
    }
  }
  return true;
}

/** ChatGPT's scroller: find the element whose scrollHeight > clientHeight. The
 * outer wrapper changed several times in 2024-2025; probe ancestors of turns
 * or known candidates so we pick the real scroll container. */
export function findChatgptScroller(doc: Document): HTMLElement {
  // 1. If there's already a message turn in the DOM, traverse upward to its scroll container
  const turn =
    doc.querySelector(gptSelectors.turn) ??
    doc.querySelector(gptSelectors.turnFallback);
  if (turn) {
    let curr: HTMLElement | null = turn.parentElement;
    while (curr && curr !== doc.body && curr !== doc.documentElement) {
      if (curr.scrollHeight > curr.clientHeight + 4) {
        return curr;
      }
      curr = curr.parentElement;
    }
  }

  // 2. Probe candidates from most-specific to least-specific.
  const candidates = [
    doc.querySelector<HTMLElement>('main [class*="react-scroll-to-bottom"]'),
    doc.querySelector<HTMLElement>('main > div[class*="overflow"]'),
    doc.querySelector<HTMLElement>('main > div[class*="scroll"]'),
    doc.querySelector<HTMLElement>('[data-testid="conversation-main"]'),
    doc.querySelector<HTMLElement>('[data-testid="virtuoso-scroller"]'),
    doc.querySelector<HTMLElement>('main'),
  ];
  for (const el of candidates) {
    if (el instanceof HTMLElement && el.scrollHeight > el.clientHeight + 4) return el;
  }
  // Absolute fallback — also covers the happy-dom unit-test environment.
  return (doc.querySelector<HTMLElement>('main') ?? doc.documentElement);
}
