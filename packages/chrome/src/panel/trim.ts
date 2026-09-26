// B4: Trim diff view — records structured pruning actions and renders a
// collapsible "Trimmed (N)" section. textContent only; gated by the
// verificationPanel setting.
import { getState, setState, subscribe } from './store.ts';
import type { WireTrimmedItem } from '../protocol.ts';

/** Called by the compaction client when a run finishes. */
export function recordTrim(items: readonly WireTrimmedItem[]): void {
  setState({ lastTrimmed: [...items] });
  renderTrimDiff();
}

const LABELS: Record<WireTrimmedItem['kind'], string> = {
  requirement: 'requirement',
  decision: 'decision',
  comment: 'code comments',
  elaboration: 'elaboration',
};

export function renderTrimDiff(): void {
  const wrap = document.getElementById('trim-diff');
  if (wrap === null) return;
  const { lastTrimmed, settings } = getState();
  if (!settings.verificationPanel || lastTrimmed.length === 0) {
    wrap.classList.add('hidden');
    wrap.textContent = '';
    return;
  }
  wrap.classList.remove('hidden');
  wrap.textContent = '';

  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'link-btn';
  toggle.textContent = `Trimmed (${lastTrimmed.length}) ▸`;
  const body = document.createElement('div');
  body.className = 'trim-body hidden';
  toggle.addEventListener('click', () => {
    const open = body.classList.toggle('hidden') === false;
    toggle.textContent = `Trimmed (${lastTrimmed.length}) ${open ? '▾' : '▸'}`;
  });
  wrap.append(toggle, body);

  for (const item of lastTrimmed) {
    const line = document.createElement('div');
    line.className = 'trim-line';
    line.title = item.statement;
    const tag = document.createElement('span');
    tag.className = 'trim-kind';
    tag.textContent = `[${LABELS[item.kind]}]`;
    const text = document.createElement('span');
    text.textContent = item.statement.length > 120 ? `${item.statement.slice(0, 120)}…` : item.statement;
    line.append(tag, text);
    body.append(line);
  }
}

export function clearTrim(): void {
  setState({ lastTrimmed: [] });
  renderTrimDiff();
}

export function initTrimDiff(): void {
  subscribe(renderTrimDiff);
}
