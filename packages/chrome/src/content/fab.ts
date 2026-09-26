// Injected floating split-buttons on supported chat pages: SELECT/CANCEL and EXPORT.
// Each host gets its own brand accent so the buttons feel native to the platform.
import type { Format } from '../panel/store.ts';

/** Returns false when the extension has been reloaded and this injected script is orphaned. */
const isContextValid = (): boolean => {
  try { return typeof chrome.runtime.id === 'string'; } catch { return false; }
};

/** Per-host FAB theme: brand accent + surface colors. */
interface FabTheme {
  readonly accent: string;
  readonly accentHover: string;
  readonly accentSoft: string;
  readonly surface: string;
  readonly menuBg: string;
  readonly menuBorder: string;
  readonly menuHover: string;
}

const FAB_THEMES: Record<string, FabTheme> = {
  claude: {
    accent: '#d97757',
    accentHover: '#c86845',
    accentSoft: 'rgba(217, 119, 83, 0.12)',
    surface: '#1c1d22',
    menuBg: '#25272e',
    menuBorder: '#3d414c',
    menuHover: '#363944',
  },
  chatgpt: {
    accent: '#10a37f',
    accentHover: '#0e8f70',
    accentSoft: 'rgba(16, 163, 127, 0.12)',
    surface: '#212121',
    menuBg: '#2f2f2f',
    menuBorder: '#424242',
    menuHover: '#3a3a3a',
  },
  gemini: {
    accent: '#8ab4f8',
    accentHover: '#a5c5fa',
    accentSoft: 'rgba(138, 180, 248, 0.12)',
    surface: '#1e1f20',
    menuBg: '#282a2c',
    menuBorder: '#3c4043',
    menuHover: '#35373a',
  },
  copilot: {
    accent: '#6cb6f5',
    accentHover: '#8ac2f7',
    accentSoft: 'rgba(108, 182, 245, 0.12)',
    surface: '#181c25',
    menuBg: '#232833',
    menuBorder: '#39414f',
    menuHover: '#2c3341',
  },
};

function hostTheme(): FabTheme {
  const h = location.hostname;
  if (h === 'chatgpt.com' || h === 'chat.openai.com' || h.endsWith('.chatgpt.com')) return FAB_THEMES.chatgpt as FabTheme;
  if (h === 'gemini.google.com' || h.endsWith('.gemini.google.com')) return FAB_THEMES.gemini as FabTheme;
  if (h === 'copilot.microsoft.com' || h.endsWith('.copilot.microsoft.com')) return FAB_THEMES.copilot as FabTheme;
  return FAB_THEMES.claude as FabTheme;
}

const FORMAT_LABELS: Record<Format, string> = {
  md: 'Markdown',
  txt: 'Plain Text',
  json: 'JSON',
  csv: 'CSV',
  zip: 'All Formats (ZIP)',
  pdf: 'PDF (layout server)',
  'irs-xml': 'Compacted XML (IRS)',
  'irs-md': 'Compacted Markdown (IRS)',
  html: 'HTML (styled)',
  instructions: 'Project Instructions',
};

/** CSS with ${accent} placeholders, filled from the host's theme at injection time. */
function fabCss(t: FabTheme): string {
  return `
#aice-fab-root {
  position: fixed;
  bottom: 24px;
  right: 28px;
  z-index: 2147483640;
  display: flex;
  flex-direction: column;
  gap: 8px;
  align-items: flex-start;
  font-family: ui-sans-serif, system-ui, -apple-system, sans-serif;
  user-select: none;
}
.aice-fab-group {
  position: relative;
  display: inline-flex;
}
.aice-fab-split {
  display: flex;
  align-items: stretch;
  border-radius: 8px;
  overflow: hidden;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.35);
  transition: transform 0.1s ease, box-shadow 0.15s ease;
}
.aice-fab-split:hover {
  transform: translateY(-1px);
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.45);
}
.aice-fab-chevron svg {
  pointer-events: none;
}
.aice-select-split {
  border: 1.5px solid ${t.accent};
  background: ${t.surface};
}
.aice-select-split .aice-fab-main {
  background: transparent;
  border: none;
  color: ${t.accent};
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.05em;
  padding: 7px 12px;
  cursor: pointer;
  line-height: 1.2;
}
.aice-select-split .aice-fab-main:hover {
  background: ${t.accentSoft};
}
.aice-select-split .aice-fab-chevron {
  background: transparent;
  border: none;
  border-left: 1.5px solid ${t.accent};
  color: ${t.accent};
  padding: 7px 8px;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
}
.aice-select-split .aice-fab-chevron:hover {
  background: ${t.accentSoft};
}
.aice-export-split.aice-disabled {
  background: #33363f;
  border: 1.5px solid transparent;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.2);
}
.aice-export-split.aice-disabled .aice-fab-main,
.aice-export-split.aice-disabled .aice-fab-chevron {
  background: transparent;
  border: none;
  color: #7b808e;
  cursor: not-allowed;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.05em;
  padding: 7px 12px;
  line-height: 1.2;
}
.aice-export-split.aice-disabled .aice-fab-chevron {
  border-left: 1px solid rgba(255, 255, 255, 0.07);
  padding: 7px 8px;
  display: flex;
  align-items: center;
}
.aice-export-split:not(.aice-disabled) {
  background: ${t.accent};
  border: 1.5px solid ${t.accent};
  cursor: pointer;
}
.aice-export-split:not(.aice-disabled) .aice-fab-main {
  background: transparent;
  border: none;
  color: #ffffff;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.05em;
  padding: 7px 12px;
  cursor: pointer;
  line-height: 1.2;
}
.aice-export-split:not(.aice-disabled) .aice-fab-chevron {
  background: transparent;
  border: none;
  border-left: 1px solid rgba(255, 255, 255, 0.25);
  color: #ffffff;
  padding: 7px 8px;
  cursor: pointer;
  display: flex;
  align-items: center;
}
.aice-export-split:not(.aice-disabled):hover {
  background: ${t.accentHover};
}
.aice-dropdown {
  position: absolute;
  bottom: calc(100% + 8px);
  left: 0;
  min-width: 140px;
  background: ${t.menuBg};
  border: 1px solid ${t.menuBorder};
  border-radius: 8px;
  padding: 4px;
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.55);
  display: flex;
  flex-direction: column;
  gap: 2px;
  z-index: 2147483647;
}
.aice-align-right .aice-dropdown {
  left: auto;
  right: 0;
}
.aice-hidden {
  display: none !important;
}
.aice-menu-item {
  background: transparent;
  border: none;
  color: #dcd9d2;
  font-size: 13px;
  font-family: inherit;
  padding: 7px 12px;
  text-align: left;
  border-radius: 6px;
  cursor: pointer;
  transition: background 0.1s;
}
.aice-menu-item:hover {
  background: ${t.menuHover};
  color: #ffffff;
}
.aice-menu-item.active {
  color: ${t.accent};
  font-weight: 600;
}
.aice-fab-move {
  border: none;
  border-left: 1.5px solid ${t.accent};
  background: transparent;
  color: ${t.accent};
  padding: 7px 8px;
  cursor: grab;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: background 0.15s, color 0.15s;
}
.aice-fab-move:hover {
  background: ${t.accentSoft};
}
.aice-fab-move:active {
  cursor: grabbing;
}
.aice-fab-move svg {
  pointer-events: none;
  display: block;
}
.aice-fab-move.aice-move-active {
  background: ${t.accentSoft};
}
#aice-fab-root.aice-moving {
  cursor: grabbing;
}
#aice-fab-root.aice-moving .aice-fab-split {
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.5);
}
#aice-move-banner {
  /* Out of the flex flow: showing it must never push SELECT/EXPORT around. */
  position: absolute;
  bottom: calc(100% + 8px);
  left: 0;
  white-space: nowrap;
  z-index: 2147483646;
  font-size: 10.5px;
  font-weight: 600;
  letter-spacing: 0.03em;
  background: ${t.surface};
  color: ${t.accent};
  border: 1px solid ${t.accent};
  border-radius: 8px;
  padding: 6px 10px;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.35);
}
#aice-fab-root.aice-align-right #aice-move-banner {
  left: auto;
  right: 0;
}
#aice-first-run-hint {
  position: absolute;
  bottom: calc(100% + 8px);
  left: 0;
  white-space: nowrap;
  z-index: 2147483646;
  font-size: 10.5px;
  font-weight: 600;
  letter-spacing: 0.03em;
  background: ${t.surface};
  color: ${t.accent};
  border: 1px solid ${t.accent};
  border-radius: 8px;
  padding: 6px 10px;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.35);
}
#aice-fab-root.aice-align-right #aice-first-run-hint {
  left: auto;
  right: 0;
}
`;
}

export function initFab(): void {
  if (document.getElementById('aice-fab-root') !== null) return;

  const theme = hostTheme();
  const style = document.createElement('style');
  style.textContent = fabCss(theme);
  document.head.appendChild(style);

  const root = document.createElement('div');
  root.id = 'aice-fab-root';

  root.innerHTML = `
    <!-- hold-to-move hint (visible only while dragging) -->
    <div id="aice-move-banner" class="aice-hidden">Release to drop the buttons here</div>
    <!-- 3.4: one-time first-run hint, removed after the first move or right-click -->
    <div id="aice-first-run-hint" class="aice-hidden">Hold ⠿ to move · right-click to reset</div>

    <!-- SELECT / CANCEL + hold-to-MOVE -->
    <div class="aice-fab-group" id="aice-select-group">
      <div class="aice-fab-split aice-select-split" id="aice-select-split">
        <button class="aice-fab-main" id="aice-select-btn" type="button">SELECT</button>
        <button class="aice-fab-chevron" id="aice-select-chevron" type="button" aria-haspopup="true" aria-label="Select preset">
          <svg width="9" height="6" viewBox="0 0 9 6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M.5.8l4 4 4-4"/></svg>
        </button>
        <button class="aice-fab-move" id="aice-move-btn" type="button" title="Hold and drag to move the buttons — right-click to reset position" aria-label="Hold and drag to move the buttons, right-click to reset position">
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M6 1.2v9.6M1.2 6h9.6"/>
            <path d="M4.2 3L6 1.2 7.8 3M4.2 9L6 10.8 7.8 9M3 4.2L1.2 6 3 7.8M9 4.2L10.8 6 9 7.8"/>
          </svg>
        </button>
      </div>
      <div class="aice-dropdown aice-hidden" id="aice-select-menu" role="menu">
        <button class="aice-menu-item active" data-preset="all" type="button">All (default)</button>
        <button class="aice-menu-item" data-preset="user" type="button">Human</button>
        <button class="aice-menu-item" data-preset="assistant" type="button">Assistant</button>
        <button class="aice-menu-item" data-preset="none" type="button">None</button>
      </div>
    </div>

    <!-- EXPORT -->
    <div class="aice-fab-group" id="aice-export-group">
      <div class="aice-fab-split aice-export-split aice-disabled" id="aice-export-split">
        <button class="aice-fab-main" id="aice-export-btn" type="button" disabled>EXPORT</button>
        <button class="aice-fab-chevron" id="aice-export-chevron" type="button" aria-haspopup="true" aria-label="Export format" disabled>
          <svg width="9" height="6" viewBox="0 0 9 6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M.5.8l4 4 4-4"/></svg>
        </button>
      </div>
      <div class="aice-dropdown aice-hidden" id="aice-format-menu" role="menu">
        ${(Object.keys(FORMAT_LABELS) as Format[])
          .map((fmt) => `<button class="aice-menu-item ${fmt === 'md' ? 'active' : ''}" data-format="${fmt}" type="button">${FORMAT_LABELS[fmt]}</button>`)
          .join('')}
      </div>
    </div>
  `;

  document.body.appendChild(root);

  let hasSelection = false;
  let currentFormat: Format = 'md';

  const selectBtn = root.querySelector('#aice-select-btn') as HTMLButtonElement;
  const selectChevron = root.querySelector('#aice-select-chevron') as HTMLButtonElement;
  const selectMenu = root.querySelector('#aice-select-menu') as HTMLDivElement;

  const exportSplit = root.querySelector('#aice-export-split') as HTMLDivElement;
  const exportBtn = root.querySelector('#aice-export-btn') as HTMLButtonElement;
  const exportChevron = root.querySelector('#aice-export-chevron') as HTMLButtonElement;
  const formatMenu = root.querySelector('#aice-format-menu') as HTMLDivElement;
  const moveBtn = root.querySelector('#aice-move-btn') as HTMLButtonElement;
  const moveBanner = root.querySelector('#aice-move-banner') as HTMLDivElement;
  const firstRunHint = root.querySelector('#aice-first-run-hint') as HTMLDivElement;

  // ---- Hold-to-move ----
  // While the MOVE grip is held: SELECT/EXPORT (and their menus) are inert and
  // the whole FAB root follows the pointer (grab-offset preserved), so it can
  // be dropped anywhere on the page. Releasing ends the move — and persists
  // the position per host, so it survives page reloads.
  let dragging = false;
  let positionRestored = false;
  // The position the FAB owns: set when the user drops it or when the initial
  // auto-anchor succeeds. Nothing moves the FAB away from this spot except the
  // move grip — resizes (e.g. the Chrome side panel opening) only clamp it if
  // it would sit off-screen, and it returns to the exact spot when they undo.
  let ownedPos: { left: number; top: number } | null = null;
  const POS_KEY = `aice_fab_pos:${location.hostname}`;

  const clampToViewport = (left: number, top: number): { left: number; top: number } => {
    const w = root.offsetWidth;
    const h = root.offsetHeight;
    return {
      left: Math.min(Math.max(left, 4), Math.max(4, window.innerWidth - w - 4)),
      top: Math.min(Math.max(top, 4), Math.max(4, window.innerHeight - h - 4)),
    };
  };

  const applyFabPosition = (left: number, top: number): void => {
    root.style.left = `${left}px`;
    root.style.top = `${top}px`;
    root.style.bottom = 'auto';
    root.style.right = 'auto';
  };

  const onPointerMove = (e: PointerEvent): void => {
    if (!dragging) return;
    // Keep the grab point stable under the cursor (no jump-to-center).
    const { left, top } = clampToViewport(e.clientX - grabDX, e.clientY - grabDY);
    applyFabPosition(left, top);
  };

  // 3.4: one-time hint above the FAB. Shown until the user moves (or right-click
  // resets) the buttons once — the flag persists in storage.local, so the hint
  // never nags again. Failures leave the hint undismissed (harmless retry).
  const HINT_SEEN_KEY = 'aice_fab_hint_seen';
  const dismissFirstRunHint = (): void => {
    firstRunHint.classList.add('aice-hidden');
    void chrome.storage.local.set({ [HINT_SEEN_KEY]: true }).catch(() => {});
  };
  void chrome.storage.local.get(HINT_SEEN_KEY).then((res: Record<string, unknown>) => {
    if (res[HINT_SEEN_KEY] !== true) firstRunHint.classList.remove('aice-hidden');
  }).catch(() => {});

  const endDrag = (): void => {
    if (!dragging) return;
    dragging = false;
    root.classList.remove('aice-moving');
    moveBtn.classList.remove('aice-move-active');
    moveBanner.classList.add('aice-hidden');
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', endDrag);
    window.removeEventListener('pointercancel', endDrag);
    // Persist per host so the dropped spot survives reloads.
    const rect = root.getBoundingClientRect();
    ownedPos = { left: rect.left, top: rect.top };
    void chrome.storage.local.set({ [POS_KEY]: { ...ownedPos } }).catch(() => {});
  };

  let grabDX = 0;
  let grabDY = 0;

  // Right-click the MOVE grip to clear the saved spot and re-anchor to the
  // prompt box (the default behavior). Also clears the persisted key so the
  // reset survives reloads.
  moveBtn.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (dragging) return;
    void chrome.storage.local.remove(POS_KEY).catch(() => {});
    positionRestored = false;
    dismissFirstRunHint();
    updateFabPosition();
  });

  moveBtn.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return; // hold-to-move is a primary-button gesture
    e.preventDefault();
    e.stopPropagation();
    closeDropdowns();
    dismissFirstRunHint();
    // Requirement: starting a move while the side panel is open closes it first.
    chrome.runtime.sendMessage({ type: 'closeSidePanel' }).catch(() => {});
    const rect = root.getBoundingClientRect();
    grabDX = e.clientX - rect.left;
    grabDY = e.clientY - rect.top;
    dragging = true;
    root.classList.add('aice-moving');
    moveBtn.classList.add('aice-move-active');
    moveBanner.classList.remove('aice-hidden');
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', endDrag);
  });

  // Re-apply the owned position: exact when it fits the current viewport,
  // minimally clamped when it doesn't (e.g. the side panel overlaps it).
  const keepOwned = (): void => {
    if (ownedPos === null) return;
    const { left, top } = clampToViewport(ownedPos.left, ownedPos.top);
    applyFabPosition(left, top);
  };

  const setSelectionActive = (active: boolean): void => {
    hasSelection = active;
    selectBtn.textContent = active ? 'CANCEL' : 'SELECT';
    if (active) {
      exportSplit.classList.remove('aice-disabled');
      exportBtn.removeAttribute('disabled');
      exportChevron.removeAttribute('disabled');
    } else {
      exportSplit.classList.add('aice-disabled');
      exportBtn.setAttribute('disabled', 'true');
      exportChevron.setAttribute('disabled', 'true');
      formatMenu.classList.add('aice-hidden');
    }
  };

  const closeDropdowns = (): void => {
    selectMenu.classList.add('aice-hidden');
    formatMenu.classList.add('aice-hidden');
  };

  // Click outside closes dropdowns (no-op during move mode; menus are closed there anyway)
  document.addEventListener('click', (e) => {
    if (!root.contains(e.target as Node) && !dragging) {
      closeDropdowns();
    }
  });

  const sendOpenPanelAndPreset = (preset: 'all' | 'user' | 'assistant' | 'none'): void => {
    if (!isContextValid()) return;
    // The preset rides on the openSidePanel message (relayed to session storage
    // by the service worker — content scripts cannot write chrome.storage.session)
    // and is also broadcast as applyPreset for an already-open panel.
    chrome.runtime.sendMessage({ type: 'openSidePanel', preset }).catch(() => {});
    chrome.runtime.sendMessage({ type: 'applyPreset', preset }).catch(() => {});
  };

  // Main SELECT/CANCEL button — inert during move mode
  selectBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (dragging) return; // move-drag: SELECT/EXPORT disabled
    closeDropdowns();
    if (!isContextValid()) return;
    if (hasSelection) {
      // CANCEL: clear selection and close side panel
      setSelectionActive(false);
      chrome.runtime.sendMessage({ type: 'applyPreset', preset: 'none' }).catch(() => {});
      chrome.runtime.sendMessage({ type: 'closeSidePanel' }).catch(() => {});
    } else {
      // SELECT: open panel with all selected
      setSelectionActive(true);
      sendOpenPanelAndPreset('all');
    }
  });

  // Select chevron -> dropdown (disabled during a move-drag)
  selectChevron.addEventListener('click', (e) => {
    e.stopPropagation();
    if (dragging) return;
    formatMenu.classList.add('aice-hidden');
    selectMenu.classList.toggle('aice-hidden');
  });

  // Select menu items
  for (const item of selectMenu.querySelectorAll<HTMLButtonElement>('.aice-menu-item')) {
    item.addEventListener('click', (e) => {
      e.stopPropagation();
      closeDropdowns();
      const preset = item.dataset.preset as 'all' | 'user' | 'assistant' | 'none' | undefined;
      if (!preset) return;
      if (!isContextValid()) return;
      for (const i of selectMenu.querySelectorAll('.aice-menu-item')) i.classList.remove('active');
      item.classList.add('active');
      if (preset === 'none') {
        setSelectionActive(false);
        chrome.runtime.sendMessage({ type: 'applyPreset', preset: 'none' }).catch(() => {});
        chrome.runtime.sendMessage({ type: 'closeSidePanel' }).catch(() => {});
      } else {
        setSelectionActive(true);
        sendOpenPanelAndPreset(preset);
      }
    });
  }

  // Export chevron -> format dropdown (disabled during move mode)
  exportChevron.addEventListener('click', (e) => {
    e.stopPropagation();
    if (dragging) return;
    if (exportChevron.hasAttribute('disabled')) return;
    selectMenu.classList.add('aice-hidden');
    formatMenu.classList.toggle('aice-hidden');
  });

  // Format menu items
  for (const item of formatMenu.querySelectorAll<HTMLButtonElement>('.aice-menu-item')) {
    item.addEventListener('click', (e) => {
      e.stopPropagation();
      closeDropdowns();
      const fmt = item.dataset.format as Format | undefined;
      if (!fmt) return;
      if (!isContextValid()) return;
      currentFormat = fmt;
      for (const i of formatMenu.querySelectorAll('.aice-menu-item')) i.classList.remove('active');
      item.classList.add('active');
      chrome.runtime.sendMessage({ type: 'setFormat', format: fmt }).catch(() => {});
    });
  }

  // Export button (disabled during move mode)
  exportBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (dragging) return;
    closeDropdowns();
    if (!hasSelection || !isContextValid()) return;
    chrome.runtime.sendMessage({ type: 'triggerExport', format: currentFormat }).catch(() => {});
  });

  const updateFabPosition = (): void => {
    if (dragging || positionRestored) return; // a placed FAB never moves on its own
    const input = document.querySelector('fieldset, form [contenteditable="true"], [contenteditable="true"], textarea') as HTMLElement | null;
    const promptEl = input ? ((input.closest('fieldset, form') as HTMLElement | null) ?? input) : null;
    if (promptEl !== null) {
      const rect = promptEl.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        root.style.bottom = `${Math.max(20, window.innerHeight - rect.bottom + 20)}px`;
        const leftPos = rect.right + 14;
        if (leftPos + 130 > window.innerWidth) {
          root.style.left = 'auto';
          root.style.right = '8px';
          root.classList.add('aice-align-right');
        } else {
          root.style.left = `${leftPos}px`;
          root.style.right = 'auto';
          root.classList.remove('aice-align-right');
        }
        // First successful anchor to the prompt box: the FAB is now placed and
        // owns its spot — no scroll, mutation or resize moves it afterwards.
        const placed = root.getBoundingClientRect();
        ownedPos = { left: placed.left, top: placed.top };
        positionRestored = true;
        return;
      }
    }
    // No prompt found yet: park bottom-right and keep retrying on mutations.
    root.style.left = 'auto';
    root.style.bottom = '36px';
    root.style.right = '20px';
    root.classList.add('aice-align-right');
  };

  // Support Show / Hide Export Buttons setting
  chrome.storage.local.get(['showExportButtons']).then((res: { showExportButtons?: boolean }) => {
    if (res.showExportButtons === false) {
      root.classList.add('aice-hidden');
    }
  }).catch(() => {});

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && 'showExportButtons' in changes) {
      if (changes.showExportButtons.newValue === false) {
        root.classList.add('aice-hidden');
      } else {
        root.classList.remove('aice-hidden');
      }
    }
  });

  // Restore a persisted drop position (per host) before the first auto-anchor:
  // when present, the user's placement wins and auto-anchoring stays off.
  void chrome.storage.local.get(POS_KEY).then((res: Record<string, unknown>) => {
    const saved = res[POS_KEY] as { left?: unknown; top?: unknown } | undefined;
    if (
      saved &&
      typeof saved.left === 'number' && Number.isFinite(saved.left) &&
      typeof saved.top === 'number' && Number.isFinite(saved.top)
    ) {
      const { left, top } = clampToViewport(saved.left, saved.top);
      applyFabPosition(left, top);
      ownedPos = { left, top };
      positionRestored = true;
    }
  }).catch(() => {});

  updateFabPosition();
  window.addEventListener('resize', () => {
    // A placed FAB never re-positions on resize (opening the side panel is a
    // resize). It re-appears at its owned spot — which is exact whenever the
    // spot fits the viewport and minimally clamped when it doesn't.
    if (positionRestored) {
      keepOwned();
      return;
    }
    updateFabPosition();
  }, { passive: true });
  window.addEventListener('scroll', updateFabPosition, { passive: true, capture: true });

  // Perf: the page body mutates constantly on streaming chat sites. Coalesce
  // observer callbacks into one rAF-throttled position update instead of doing
  // a querySelector + getBoundingClientRect (forced layout) per mutation batch.
  let rafPending = false;
  const scheduleUpdate = (): void => {
    if (rafPending) return;
    rafPending = true;
    requestAnimationFrame(() => {
      rafPending = false;
      updateFabPosition();
    });
  };
  const mutObs = new MutationObserver(scheduleUpdate);
  mutObs.observe(document.body, { childList: true, subtree: true });

  // Sync with side panel
  chrome.runtime.onMessage.addListener((msg: unknown) => {
    if (typeof msg === 'object' && msg !== null && 'type' in msg) {
      const m = msg as { type: string; selectedCount?: number; format?: Format };
      if (m.type === 'syncSelection' && typeof m.selectedCount === 'number') {
        setSelectionActive(m.selectedCount > 0);
        if (m.format) {
          currentFormat = m.format;
          for (const i of formatMenu.querySelectorAll<HTMLButtonElement>('.aice-menu-item')) {
            i.classList.toggle('active', i.dataset.format === m.format);
          }
        }
      }
    }
  });
}
