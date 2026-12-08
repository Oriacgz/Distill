// 1.2 Lazy loading: scroll programmatically in throttled rAF steps until all
// assistant turns carry content. Reports progress; aborts cleanly on cancel.
export interface LazyCancel {
  cancelled: boolean;
}

const MAX_IDLE_STEPS = 3;
const MAX_TOTAL_STEPS = 120; // safety ceiling: ~2-3 seconds max, prevents infinite hang

export async function loadAll(
  doc: Document,
  scroller: HTMLElement,
  onProgress: (done: number, total: number) => void,
  cancel: LazyCancel,
  turnSelector = '[data-test-render-id]',
): Promise<'end' | 'limited'> {
  // Scroll to top first so virtualized messages above the viewport get rendered.
  scroller.scrollTop = 0;
  await nextFrame();
  await nextFrame(); // two frames for the DOM to settle after jump

  let idle = 0;
  let last = -1;
  let steps = 0;
  while (!cancel.cancelled && steps++ < MAX_TOTAL_STEPS) {
    const turns = doc.querySelectorAll(turnSelector);
    let loaded = 0;
    for (const t of turns) if ((t.textContent ?? '').trim() !== '') loaded++;
    if (loaded !== last) onProgress(loaded, turns.length);
    last = loaded;

    // If no turns found after waiting, exit early instead of looping forever
    if (turns.length === 0) {
      idle++;
      if (idle > MAX_IDLE_STEPS) return 'limited';
      await nextFrame();
      continue;
    }

    const prevScrollTop = scroller.scrollTop;
    const atBottom = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 10;
    if (loaded === turns.length && atBottom) {
      // All currently-rendered turns are loaded AND we're at the bottom — done.
      idle++;
      if (idle > MAX_IDLE_STEPS) return 'end';
    } else {
      scroller.scrollTop = Math.min(scroller.scrollTop + scroller.clientHeight, scroller.scrollHeight);
      // If scrollTop did not advance (non-scrollable container or at maximum scroll)
      if (scroller.scrollTop === prevScrollTop) {
        idle++;
        if (idle > MAX_IDLE_STEPS) return 'limited';
      } else {
        idle = 0;
      }
    }
    await nextFrame();
  }
  return 'limited';
}

export function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => { cancelAnimationFrame(frame); resolve(); }, 100);
    const frame = requestAnimationFrame(() => { clearTimeout(timer); resolve(); });
  });
}
