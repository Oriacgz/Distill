import { describe, expect, it, beforeEach } from 'vitest';

import { recordTrim, renderTrimDiff, clearTrim } from '../src/panel/trim.ts';
import { getState, setState } from '../src/panel/store.ts';

describe('Phase B4: trim diff view', () => {
  beforeEach(() => {
    document.body.textContent = '';
    const wrap = document.createElement('div');
    wrap.id = 'trim-diff';
    document.body.append(wrap);
    setState({ lastTrimmed: [], settings: { ...getState().settings, verificationPanel: true } });
  });

  it('renders one line per trimmed item, textContent only, truncated at 120 chars', () => {
    const long = 'x'.repeat(200);
    recordTrim([
      { kind: 'requirement', statement: long, strategy: 3 },
      { kind: 'decision', statement: 'Use Postgres', strategy: 4 },
    ]);
    const lines = document.querySelectorAll('#trim-diff .trim-line');
    expect(lines.length).toBe(2);
    const first = lines[0] as HTMLElement;
    expect(first.textContent).toContain('…');
    expect(first.querySelector('.trim-kind')?.textContent).toBe('[requirement]');
    expect((lines[1] as HTMLElement).textContent).toContain('[decision]');
    expect((lines[1] as HTMLElement).textContent).toContain('Use Postgres');
    // full text available via title tooltip, not raw innerHTML
    expect(first.title).toBe(long);
  });

  it('hidden when verificationPanel is off or nothing was trimmed', () => {
    setState({ settings: { ...getState().settings, verificationPanel: false } });
    recordTrim([{ kind: 'decision', statement: 'd', strategy: 4 }]);
    expect(document.getElementById('trim-diff')?.classList.contains('hidden')).toBe(true);

    clearTrim();
    setState({ settings: { ...getState().settings, verificationPanel: true } });
    renderTrimDiff();
    expect(document.getElementById('trim-diff')?.classList.contains('hidden')).toBe(true);
    expect(document.getElementById('trim-diff')?.textContent).toBe('');
  });

  it('clearTrim empties the view and state', () => {
    recordTrim([{ kind: 'comment', statement: 'a.ts', strategy: 2 }]);
    expect(getState().lastTrimmed.length).toBe(1);
    clearTrim();
    expect(getState().lastTrimmed.length).toBe(0);
    expect(document.getElementById('trim-diff')?.classList.contains('hidden')).toBe(true);
  });
});
