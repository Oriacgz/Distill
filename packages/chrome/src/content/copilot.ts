// Microsoft Copilot (copilot.microsoft.com) DOM parser. Mirrors chatgpt.ts's
// contract. Copilot renders turns as grouped content blocks: user prompts in
// [data-content="user-message"]/..."user" containers, assistant answers in
// [data-content="ai-message"]/ac-textblock (Fluent) containers. Selectors cover
// both the current data-content scheme and the older aria-label scheme.
import type { Conversation, Message, Part } from '@aice/core';
import { extractCreatedAt, type ParseContext } from './dom.ts';

export const copilotSelectors = {
  turn: '[data-content="user-message"], [data-content="ai-message"], [data-is-user="true"], [data-is-user="false"]',
  userTurn: '[data-content="user-message"], [data-is-user="true"], [aria-label="User message"]',
  assistantTurn: '[data-content="ai-message"], [data-is-user="false"], [aria-label="Assistant message"]',
  codeBlock: 'pre',
  codeLang: 'code[class*="language-"]',
  table: 'table',
  img: 'img',
} as const;

/** Drop assistant turns that merely wrap or duplicate user turns (overlapping
 * selector schemes); keeps the interleaving clean. */
function dedupeTurns(users: HTMLElement[], assistants: HTMLElement[]): { users: HTMLElement[]; assistants: HTMLElement[] } {
  const userSet = new Set(users);
  return {
    users: users.filter((u) => !assistants.includes(u)),
    assistants: assistants.filter((a) => !userSet.has(a) && !a.querySelector('[data-content="user-message"], [data-is-user="true"]')),
  };
}

/** Collapse inline content to text preserving line structure (user turns). */
function inlineText(el: Element): string {
  const clone = el.cloneNode(true) as Element;
  for (const b of clone.querySelectorAll('button, svg, [role="button"], [aria-label]')) b.remove();
  for (const br of clone.querySelectorAll('br')) br.replaceWith(document.createTextNode('\n'));
  for (const p of clone.querySelectorAll('p')) p.appendChild(document.createTextNode('\n'));
  return (clone.textContent ?? '').replace(/[ \t]+\n/g, '\n').trim();
}

/** Parse one assistant turn's ordered parts (text/code/table/img). */
function parseAssistant(el: Element): Part[] {
  const parts: Part[] = [];
  let text: string[] = [];
  const flush = (): void => {
    const t = text.join('\n').trim();
    if (t !== '') parts.push({ kind: 'text', text: t });
    text = [];
  };

  for (const node of el.querySelectorAll('*')) {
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
    const clone = el.cloneNode(true) as Element;
    for (const b of clone.querySelectorAll('button, svg, [role="button"]')) b.remove();
    const t = clone.textContent?.trim() ?? '';
    if (t !== '') parts.push({ kind: 'text', text: t });
  }
  return parts;
}

export function parseCopilot(root: ParentNode, id: string, title: string, ctx: ParseContext = {}): Conversation {
  // Turn-level classification: prefer the explicit data-content/data-is-user
  // markers; aria-label is the legacy fallback. Overlapping schemes are cleaned.
  const rawUsers = [...root.querySelectorAll<HTMLElement>(copilotSelectors.userTurn)];
  const rawAssistants = [...root.querySelectorAll<HTMLElement>(copilotSelectors.assistantTurn)];
  const { users, assistants } = dedupeTurns(rawUsers, rawAssistants);
  const usersClean = users;

  const messages: Message[] = [];
  let ui = 0;
  let ai = 0;
  for (;;) {
    const u = usersClean[ui];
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

  return { id, title, source: 'copilot', messages, createdAt: extractCreatedAt(root), url: ctx.url };
}

/** True when no message carries any non-empty part (selector-drift signal). */
export function isCopilotConversationEmpty(c: Conversation): boolean {
  for (const m of c.messages) {
    for (const p of m.parts) {
      if (p.kind === 'text' && p.text.trim() !== '') return false;
      if ((p.kind === 'code' || p.kind === 'artifact') && p.body.trim() !== '') return false;
      if (p.kind !== 'text' && p.kind !== 'code' && p.kind !== 'artifact') return false;
    }
  }
  return true;
}

/** Copilot's scroller: probe known candidates, then ancestors of the last turn. */
export function findCopilotScroller(doc: Document): HTMLElement {
  const candidates = [
    doc.querySelector<HTMLElement>('main [class*="scroll"]'),
    doc.querySelector<HTMLElement>('[class*="conversation"] [class*="scroll"]'),
    doc.querySelector<HTMLElement>('[role="log"]'),
    doc.querySelector<HTMLElement>('main'),
  ];
  for (const el of candidates) {
    if (el instanceof HTMLElement && el.scrollHeight > el.clientHeight + 4) return el;
  }
  const last = [...doc.querySelectorAll(copilotSelectors.assistantTurn)].pop();
  let curr: HTMLElement | null = last?.parentElement ?? null;
  while (curr && curr !== doc.body && curr !== doc.documentElement) {
    if (curr.scrollHeight > curr.clientHeight + 4) return curr;
    curr = curr.parentElement;
  }
  return (doc.querySelector<HTMLElement>('main') ?? doc.documentElement);
}
