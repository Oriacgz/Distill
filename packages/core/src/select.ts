// Pure selection logic for the message selector. No DOM, no chrome.*.

/** Selection state: sorted indices (empty array = none selected). */
export type Selection = readonly number[];

export interface ClickMods {
  shift: boolean;
  ctrl: boolean;
}

/** Returns a new sorted selection after a plain/Shift/Ctrl click at index. */
export function clickSelect(current: Selection, index: number, mods: ClickMods): number[] {
  if (mods.shift) {
    const anchor = current.length > 0 ? current[current.length - 1] ?? 0 : 0;
    return rangeBetween(anchor, index);
  }
  if (mods.ctrl) {
    const set = new Set(current);
    if (set.has(index)) set.delete(index);
    else set.add(index);
    return [...set].sort((a, b) => a - b);
  }
  return [index];
}

/** Adds a Shift+Click range to the current selection (union, keeps toggles). */
export function extendSelect(current: Selection, index: number): number[] {
  const anchor = current.length > 0 ? current[current.length - 1] ?? 0 : 0;
  return [...new Set([...current, ...rangeBetween(anchor, index)])].sort((a, b) => a - b);
}

export const selectAll = (n: number): number[] => Array.from({ length: n }, (_, i) => i);
export const selectNone = (): number[] => [];
export const invertSelect = (n: number, current: Selection): number[] => {
  const set = new Set(current);
  return selectAll(n).filter((i) => !set.has(i));
};

function rangeBetween(a: number, b: number): number[] {
  const [lo, hi] = a <= b ? [a, b] : [b, a];
  const out: number[] = [];
  for (let i = lo; i <= hi; i++) out.push(i);
  return out;
}
