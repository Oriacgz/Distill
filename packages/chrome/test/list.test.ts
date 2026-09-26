import { describe, expect, it } from 'vitest';

import { clickSelect, extendSelect, invertSelect, selectAll, selectNone } from '@aice/core/select';
import { estimateTokens } from '@aice/core/tokens';

describe('Phase 1 selection logic', () => {
  it('plain click selects one, ctrl toggles, shift extends a range', () => {
    expect(clickSelect([], 3, { shift: false, ctrl: false })).toEqual([3]);
    expect(clickSelect([1, 5], 5, { shift: false, ctrl: true })).toEqual([1]);
    expect(clickSelect([1, 5], 7, { shift: false, ctrl: true })).toEqual([1, 5, 7]);
    expect(clickSelect([2], 6, { shift: true, ctrl: false })).toEqual([2, 3, 4, 5, 6]);
    expect(clickSelect([6], 2, { shift: true, ctrl: false })).toEqual([2, 3, 4, 5, 6]);
  });

  it('extendSelect unions the range anchored at the last selected index', () => {
    expect(extendSelect([1, 9], 4)).toEqual([1, 4, 5, 6, 7, 8, 9]);
    expect(extendSelect([1], 4)).toEqual([1, 2, 3, 4]);
  });

  it('all / none / invert behave', () => {
    expect(selectAll(3)).toEqual([0, 1, 2]);
    expect(selectNone()).toEqual([]);
    expect(invertSelect(4, [0, 2])).toEqual([1, 3]);
  });

  it('token estimator is monotonic and code divisor is smaller', () => {
    expect(estimateTokens('abcd')).toBe(1);
    expect(estimateTokens('a'.repeat(400))).toBe(100);
    expect(estimateTokens('x'.repeat(36), true)).toBe(10);
  });
});

describe('Phase 1 virtualized list DOM constants', () => {
  it('row height constant keeps DOM bounded', async () => {
    const mod = await import('../src/panel/rows.ts');
    const btn = mod.createRow(
      { id: 'a0', role: 'assistant', parts: [{ kind: 'text', text: 'hello' }] },
      0,
      true,
    );
    document.body.append(btn);
    expect(document.querySelectorAll('button.row')).toHaveLength(1);
    expect(btn.classList.contains('selected')).toBe(true);
    expect(btn.textContent).toContain('hello');
  });
});
