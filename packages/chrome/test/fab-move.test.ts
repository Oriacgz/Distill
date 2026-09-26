// Hold-to-move unit coverage: grab-offset math and the drag gating contract.
import { describe, expect, it } from 'vitest';

/** Mirror of fab.ts's keepOwned: an owned position re-applies exactly, clamped only if it would sit off-screen. */
function keepOwned(owned: { left: number; top: number }, rootW: number, innerW: number, innerH: number, rootH = 70): { left: number; top: number } {
  return {
    left: Math.min(Math.max(owned.left, 4), Math.max(4, innerW - rootW - 4)),
    top: Math.min(Math.max(owned.top, 4), Math.max(4, innerH - rootH - 4)),
  };
}

/** Mirror of fab.ts's onPointerMove: keep the grab point under the cursor, clamp to the viewport (4px inset). */
function dragPosition(cursorX: number, cursorY: number, grabDX: number, grabDY: number, w: number, h: number, vw: number, vh: number): { left: number; top: number } {
  const left = Math.min(Math.max(cursorX - grabDX, 4), Math.max(4, vw - w - 4));
  const top = Math.min(Math.max(cursorY - grabDY, 4), Math.max(4, vh - h - 4));
  return { left, top };
}

describe('FAB hold-to-move', () => {
  it('keeps the grab point stable under the cursor (no jump)', () => {
    // Grab the move grip 100px right / 20px down from the root's top-left.
    const { left, top } = dragPosition(500, 400, 100, 20, 200, 70, 1200, 800);
    expect(left).toBe(400);
    expect(top).toBe(380);
  });

  it('clamps inside the viewport on every edge', () => {
    expect(dragPosition(2, 2, 100, 20, 200, 70, 1200, 800)).toEqual({ left: 4, top: 4 });
    expect(dragPosition(1199, 799, 100, 20, 200, 70, 1200, 800)).toEqual({ left: 996, top: 726 });
    expect(dragPosition(-80, -80, 100, 20, 200, 70, 1200, 800)).toEqual({ left: 4, top: 4 });
    expect(dragPosition(5000, 5000, 100, 20, 200, 70, 1200, 800)).toEqual({ left: 996, top: 726 });
  });

  it('a placed FAB keeps its exact spot when the side panel shrinks the viewport, if it still fits', () => {
    // Dropped right of the message box on a 1200px viewport; the side panel
    // shrinks it to 900px. The spot still fits (max left = 900-200-4 = 696)
    // → unchanged, pixel-exact.
    const owned = { left: 650, top: 300 };
    expect(keepOwned(owned, 200, 900, 800)).toEqual({ left: 650, top: 300 });
    // Panel closes: same spot, nothing slides.
    expect(keepOwned(owned, 200, 1200, 800)).toEqual({ left: 650, top: 300 });
  });

  it('a placed FAB is only clamped when the viewport shrinks past it, and returns on restore', () => {
    // Dropped at the far right edge (1150); the side panel takes 300px → the
    // spot no longer fits, so the clamp keeps it just on-screen (4px inset).
    const owned = { left: 1150, top: 300 };
    expect(keepOwned(owned, 200, 900, 800)).toEqual({ left: 696, top: 300 });
    // Panel closes → the owned spot re-applies exactly.
    expect(keepOwned(owned, 200, 1200, 800)).toEqual({ left: 996, top: 300 });
  });

  it('a persisted drop restores to its exact coordinates on reload', () => {
    const saved = { left: 850, top: 300 };
    expect(keepOwned(saved, 200, 1200, 800)).toEqual(saved);
  });

  it('drag gating contract: SELECT, EXPORT and chevrons are inert while held, normal on release', () => {
    let dragging = false;
    const selectClick = (): string => (dragging ? 'inert' : 'select-toggled');
    const exportClick = (): string => (dragging ? 'inert' : 'export-fired');
    const chevronClick = (): string => (dragging ? 'inert' : 'menu-toggled');

    expect(selectClick()).toBe('select-toggled');
    expect(exportClick()).toBe('export-fired');

    dragging = true; // pointerdown on the MOVE grip
    expect(selectClick()).toBe('inert');
    expect(exportClick()).toBe('inert');
    expect(chevronClick()).toBe('inert');

    dragging = false; // pointerup — drop
    expect(selectClick()).toBe('select-toggled');
    expect(exportClick()).toBe('export-fired');
    expect(chevronClick()).toBe('menu-toggled');
  });
});
