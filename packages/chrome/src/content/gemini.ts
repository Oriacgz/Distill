// Gemini (gemini.google.com) DOM parser. Mirrors chatgpt.ts's contract:
// parseGemini(root, id, title) -> Conversation with interleaved user/assistant
// messages. Gemini renders turns as custom elements: <user-query> and
// <model-response> wrapping <message-content>; markdown lives inside
// .markdown-prompt (user) and model-response's .markdown (assistant).
import type { Conversation, Message, Part } from '@aice/core';
import { extractCreatedAt, type ParseContext } from './dom.ts';

export const geminiSelectors = {
  turn: 'user-query, model-response',
  userTurn: 'user-query',
  assistantTurn: 'model-response',
  codeBlock: 'pre',
  codeLang: 'code[class*="language-"]',
  table: 'table',
  img: 'img',
  // Gemini's "Show thinking" collapsible.
  thinking: 'model-thoughts, thoughts-collapse',
} as const;

/** Collapse inline content to text preserving line structure (user turns). */
function inlineText(el: Element): string {
  const container = el.querySelector('.markdown-prompt, [class*="query-text"]') ?? el;
  const clone = container.cloneNode(true) as Element;
  for (const b of clone.querySelectorAll('button, svg, [role="button"], [aria-label]')) b.remove();
  for (const br of clone.querySelectorAll('br')) br.replaceWith(document.createTextNode('\n'));
  for (const p of clone.querySelectorAll('p')) p.appendChild(document.createTextNode('\n'));
  return (clone.textContent ?? '').replace(/[ \t]+\n/g, '\n').trim();
}

/** Parse one model-response turn's ordered parts (text/code/table/img/thinking). */
function parseAssistant(el: Element): Part[] {
  const contentEl = el.querySelector('message-content, .markdown, [class*="markdown"]') ?? el;
  const parts: Part[] = [];
  let text: string[] = [];
  const flush = (): void => {
    const t = text.join('\n').trim();
    if (t !== '') parts.push({ kind: 'text', text: t });
    text = [];
  };

  // Gemini's reasoning panel: separate custom element, not inside message-content.
  const thoughts = el.querySelector('model-thoughts, thoughts-collapse');
  if (thoughts !== null) {
    parts.push({ kind: 'thinking', text: thoughts.textContent?.trim() ?? '' });
  }

  for (const node of contentEl.querySelectorAll('*')) {
    if (node.closest('button') !== null || node.closest('[role="button"]') !== null) continue;
    if (node.matches('pre')) {
      flush();
      const codeEl = node.querySelector('code');
      const m = /language-([\w+-]+)/.exec(codeEl?.className ?? '');
      parts.push({
        kind: 'code',
        lang: m?.[1] ?? codeEl?.getAttribute('data-lang') ?? '',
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
    if (node.matches('p, h1, h2, h3, h4, h5, h6, blockquote, li')) {
      const clone = node.cloneNode(true) as Element;
      for (const b of clone.querySelectorAll('button, svg, [role="button"], [aria-label]')) b.remove();
      text.push(clone.textContent ?? '');
    }
  }
  flush();

  // Fallback: capture raw text so the conversation isn't treated as empty.
  if (parts.length === 0) {
    const clone = contentEl.cloneNode(true) as Element;
    for (const b of clone.querySelectorAll('button, svg, [role="button"]')) b.remove();
    const t = clone.textContent?.trim() ?? '';
    if (t !== '') parts.push({ kind: 'text', text: t });
  }
  return parts;
}

export function parseGemini(root: ParentNode, id: string, title: string, ctx: ParseContext = {}): Conversation {
  const users = [...root.querySelectorAll<HTMLElement>(geminiSelectors.userTurn)];
  const assistants = [...root.querySelectorAll<HTMLElement>(geminiSelectors.assistantTurn)];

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

  return { id, title, source: 'gemini', messages, createdAt: extractCreatedAt(root), url: ctx.url };
}

/** True when no message carries any non-empty part (selector-drift signal). */
export function isGeminiConversationEmpty(c: Conversation): boolean {
  for (const m of c.messages) {
    for (const p of m.parts) {
      if (p.kind === 'text' && p.text.trim() !== '') return false;
      if ((p.kind === 'code' || p.kind === 'artifact') && p.body.trim() !== '') return false;
      if (p.kind !== 'text' && p.kind !== 'code' && p.kind !== 'artifact') return false;
    }
  }
  return true;
}

/** Gemini's scroller: the chat history container whose scrollHeight exceeds its
 * clientHeight. Probe known candidates, then ancestors of the last turn. */
export function findGeminiScroller(doc: Document): HTMLElement {
  const candidates = [
    doc.querySelector<HTMLElement>('chat-window [class*="scroll"]'),
    doc.querySelector<HTMLElement>('main [class*="scroll"]'),
    doc.querySelector<HTMLElement>('[class*="conversation-container"]'),
    doc.querySelector<HTMLElement>('chat-window'),
    doc.querySelector<HTMLElement>('main'),
  ];
  for (const el of candidates) {
    if (el instanceof HTMLElement && el.scrollHeight > el.clientHeight + 4) return el;
  }
  const last = [...doc.querySelectorAll('model-response')].pop();
  let curr: HTMLElement | null = last?.parentElement ?? null;
  while (curr && curr !== doc.body && curr !== doc.documentElement) {
    if (curr.scrollHeight > curr.clientHeight + 4) return curr;
    curr = curr.parentElement;
  }
  return (doc.querySelector<HTMLElement>('main') ?? doc.documentElement);
}
