// Windowed list: ~30 visible rows, constant DOM size, keyboard nav, Shift+Click ranges.

import { createRow } from './rows.ts';
import { getState, onRowClick, setState, subscribe } from './store.ts';

const ROW_H = 40;
const OVERSCAN = 5;
let lastShiftIndex: number | null = null;

export function initList(container: HTMLElement): (index: number) => void {
  container.style.position = 'relative';
  let rendered: HTMLButtonElement[] = [];
  let lastStart = -1;
  let lastEnd = -1;

  const renderWindow = (): void => {
    const { conversation, selection } = getState();
    const msgs = conversation?.messages ?? [];
    const scrollTop = container.scrollTop;
    const start = Math.max(0, Math.floor(scrollTop / ROW_H) - OVERSCAN);
    const visible = Math.ceil(container.clientHeight / ROW_H) + OVERSCAN * 2;
    const end = Math.min(msgs.length, start + visible);

    if (start === lastStart && end === lastEnd && rendered.length > 0) {
      for (const r of rendered) {
        const i = Number(r.dataset.index);
        r.classList.toggle('selected', selection.includes(i));
      }
      return;
    }
    lastStart = start;
    lastEnd = end;

    const spacer = container.firstElementChild as HTMLElement | null;
    if (spacer === null || spacer.tagName !== 'DIV') {
      container.textContent = '';
      const div = document.createElement('div');
      div.style.height = `${msgs.length * ROW_H}px`;
      container.append(div);
    } else {
      spacer.style.height = `${msgs.length * ROW_H}px`;
    }

    for (const r of rendered) r.remove();
    rendered = [];
    const frag = document.createDocumentFragment();
    for (let i = start; i < end; i++) {
      const m = msgs[i];
      if (m === undefined) continue;
      const row = createRow(m, i, selection.includes(i));
      row.style.top = `${i * ROW_H}px`;
      frag.append(row);
    }
    container.append(frag);
    rendered = [...container.querySelectorAll<HTMLButtonElement>('button.row')];
  };

  container.addEventListener('scroll', renderWindow, { passive: true });

  container.addEventListener('keydown', (e: KeyboardEvent) => {
    const { selection } = getState();
    const msgs = getState().conversation?.messages ?? [];
    const cur = selection[selection.length - 1] ?? -1;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = e.key === 'ArrowDown' ? Math.min(msgs.length - 1, cur + 1) : Math.max(0, cur - 1);
      if (e.shiftKey) setState({ selection: [...new Set([...selection, next])].sort((a, b) => a - b) });
      else setState({ selection: [next] });
      lastShiftIndex = next;
      const row = rendered.find((r) => r.dataset.index === String(next));
      row?.scrollIntoView({ block: 'nearest' });
      renderWindow();
    } else if (e.key === ' ') {
      e.preventDefault();
      const target = lastShiftIndex ?? cur;
      if (target >= 0) onRowClick(target, false);
      renderWindow();
    }
  });

  container.addEventListener('click', (e: MouseEvent) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>('button.row');
    if (row === null) return;
    const idx = Number(row.dataset.index);
    const shift = e.shiftKey;
    if (shift && lastShiftIndex !== null) onRowClick(lastShiftIndex, true);
    else onRowClick(idx, shift);
    lastShiftIndex = idx;
    renderWindow();
  });

  const update = (): void => {
    lastStart = -1;
    renderWindow();
  };

  subscribe(update);
  update();
  return (index) => {
    container.scrollTop = Math.max(0, index * ROW_H - container.clientHeight / 2);
    renderWindow();
    rendered.find((row) => row.dataset.index === String(index))?.focus({ preventScroll: true });
  };
}
