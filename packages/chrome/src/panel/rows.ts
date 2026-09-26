// Row creation + one-line previews for the message selector.
import type { Message } from '@aice/core';

function preview(m: Message): string {
  const p = m.parts[0];
  if (p === undefined) return '(empty)';
  if (p.kind === 'text') return p.text;
  if (p.kind === 'code') return `[code${p.lang ? `:${p.lang}` : ''}] ${p.body.split('\n')[0] ?? ''}`;
  if (p.kind === 'table') return `[table] ${p.header.join(' | ')}`;
  if (p.kind === 'thinking') return '[thinking]';
  if (p.kind === 'artifact') return `[artifact] ${p.title}`;
  if (p.kind === 'toolUse') return `[tool] ${p.name}`;
  if (p.kind === 'searchSource') return `[source] ${p.title}`;
  if (p.kind === 'math') return `[math] ${p.tex}`;
  if (p.kind === 'image') return `[image] ${p.alt}`;
  return '[chart]';
}

export function createRow(m: Message, index: number, selected: boolean): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `row${selected ? ' selected' : ''}`;
  btn.dataset.index = String(index);

  // Full text for hover tooltip
  const fullText = preview(m);
  btn.title = fullText.length > 200 ? `${fullText.slice(0, 200)}…` : fullText;

  // Checkbox indicator
  const check = document.createElement('span');
  check.className = 'row-check';
  check.setAttribute('aria-hidden', 'true');

  // Role icon bubble: person for user, sparkle for assistant
  const icon = document.createElement('span');
  icon.className = `row-icon ${m.role}`;
  icon.setAttribute('aria-label', m.role === 'user' ? 'Human' : 'Assistant');
  icon.textContent = m.role === 'user' ? '◎' : '✦';

  // Truncated preview text
  const prev = document.createElement('span');
  prev.className = 'preview';
  prev.textContent = fullText;

  btn.append(check, icon, prev);
  return btn;
}

