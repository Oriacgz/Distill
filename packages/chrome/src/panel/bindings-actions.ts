// Phase 4: action-header bindings extracted from panel.ts — a pure move with
// no behavior change. Binds the AI ▾ dropdown, error banner, and header
// controls; panel.ts keeps the export pipeline itself.
import { getState, onSelectAll, onSelectNone, selectedConversation, setState } from './store.ts';
import { compact, downloadXml } from './compact.ts';
import { copyToClipboard } from './download.ts';
import { clearTrim } from './trim.ts';
import { onToggleLazy } from './store.ts';

/** Toggle a dropdown menu with outside-click dismissal (shared by all menus). */
export function toggleMenu(menuId: string, triggerBtnId: string): void {
  const menu = document.getElementById(menuId);
  const btn  = document.getElementById(triggerBtnId);
  if (menu === null || btn === null) return;
  const nowOpen = menu.classList.toggle('hidden') === false;
  btn.setAttribute('aria-expanded', String(nowOpen));
  if (nowOpen) {
    // Close on outside click
    const outside = (e: MouseEvent): void => {
      if (!menu.contains(e.target as Node) && e.target !== btn) {
        menu.classList.add('hidden');
        btn.setAttribute('aria-expanded', 'false');
      }
      document.removeEventListener('click', outside, { capture: true });
    };
    setTimeout(() => document.addEventListener('click', outside, { capture: true }), 0);
  }
}

/** 3.1: true when the status message describes a failure (banner, not status line). */
export function isErrorStatus(status: string): boolean {
  return /^⚠|^failed:|^Export failed|^Copy failed|^Batch failed|^Could not read|^No conversation found|^Compaction failed/i.test(status);
}

export function showErrorBanner(message: string): void {
  const banner = document.getElementById('error-banner');
  const text = document.getElementById('error-banner-text');
  if (banner === null || text === null) return;
  text.textContent = message;
  banner.classList.remove('hidden');
}

export function dismissErrorBanner(): void {
  document.getElementById('error-banner')?.classList.add('hidden');
}

/** Hide the post-compaction Copy XML / Save XML shortcuts. */
export function hideXmlActions(): void {
  document.getElementById('copy-xml')?.classList.add('hidden');
  document.getElementById('save-xml')?.classList.add('hidden');
}

/** Reveal them after a successful compaction. */
export function revealXmlActions(): void {
  document.getElementById('copy-xml')?.classList.remove('hidden');
  document.getElementById('save-xml')?.classList.remove('hidden');
}

/** Everything in boot() that wires header-level actions. `deps` are the
 * panel-owned callbacks the header needs (recordExport, runExport, runCopy,
 * activeTab, selectByRole). Pure move: same listeners, same order. */
export function bindActionHeader(deps: {
  recordExport: (conv: import('@aice/core').Conversation) => void;
  runExport: (format: import('./store.ts').Format) => Promise<void> | void;
  runCopy: (format: import('./store.ts').Format) => Promise<void> | void;
  activeTab: () => Promise<number | null>;
  selectByRole: (role: 'user' | 'assistant') => void;
  listEl: HTMLElement;
}): void {
  const { recordExport, runExport, runCopy, activeTab, selectByRole, listEl } = deps;

  // Compact for AI: runs the engine, caches the result, and reveals the two
  // deliberate follow-ups (Copy XML / Save XML). Nothing downloads automatically —
  // the user decides whether they want a file at all.
  const startCompaction = (review: boolean): void => {
    if (getState().busy !== null) return;
    void compact(review)
      .then((xml) => {
        setState({ lastIrsXml: xml });
        revealXmlActions();
        const conv = selectedConversation();
        if (conv !== null) recordExport(conv);
      })
      .then(() => {})
      .catch(() => {});
  };
  document.getElementById('compact')?.addEventListener('click', () => startCompaction(false));
  document.getElementById('compact-review')?.addEventListener('click', () => startCompaction(true));

  // Save XML shortcut (visible after a successful compaction); the download is
  // its own feedback — the Compacted status from the run stays visible.
  document.getElementById('save-xml')?.addEventListener('click', () => {
    const xml = getState().lastIrsXml;
    const conv = getState().conversation;
    if (xml === null || conv === null) return;
    downloadXml(conv, xml);
  });

  // Copy XML shortcut (visible after a successful compaction)
  document.getElementById('copy-xml')?.addEventListener('click', () => {
    const xml = getState().lastIrsXml;
    if (xml === null) return;
    void copyToClipboard(xml)
      .then((n) => {
        setState({ status: `Copied ${n.toLocaleString()} characters (~${Math.ceil(n / 4).toLocaleString()} tokens est.)` });
      })
      .catch((e: unknown) => {
        setState({ status: `Copy failed: ${e instanceof Error ? e.message : String(e)}` });
      });
  });

  // 3.1: dismiss the error banner
  document.getElementById('error-banner-dismiss')?.addEventListener('click', dismissErrorBanner);

  // Lazy-load toggle (in settings drawer)
  document.getElementById('lazy')?.addEventListener('change', onToggleLazy);

  // Toggle-all checkbox in bottom bar
  const toggleAll = document.getElementById('all') as HTMLInputElement | null;
  toggleAll?.addEventListener('change', () => {
    if (toggleAll.checked) onSelectAll();
    else onSelectNone();
  });

  // Expand / collapse preview
  document.getElementById('expand-toggle')?.addEventListener('click', () => {
    listEl.classList.toggle('expanded');
    const btn = document.getElementById('expand-toggle');
    if (btn !== null) btn.textContent = listEl.classList.contains('expanded') ? 'Collapse' : 'Expand';
  });

  // Format dropdown
  document.getElementById('format-menu-btn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleMenu('format-menu', 'format-menu-btn');
  });
  for (const item of document.querySelectorAll<HTMLButtonElement>('#format-menu .menu-item')) {
    item.addEventListener('click', () => {
      const fmt = (item.dataset.menuFormat ?? item.dataset.format) as import('./store.ts').Format | undefined;
      if (fmt === undefined) return;
      setState({ format: fmt });
      // Update label and active state
      const labelBtn = document.getElementById('format-label-btn');
      if (labelBtn !== null) labelBtn.textContent = FORMAT_LABELS[fmt];
      for (const i of document.querySelectorAll<HTMLButtonElement>('#format-menu .menu-item')) {
        i.classList.toggle('active', (i.dataset.menuFormat ?? i.dataset.format) === fmt);
      }
      document.getElementById('format-menu')?.classList.add('hidden');
      document.getElementById('format-menu-btn')?.setAttribute('aria-expanded', 'false');
    });
  }

  // Format label button → also opens the dropdown
  document.getElementById('format-label-btn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleMenu('format-menu', 'format-menu-btn');
  });

  // Select-preset dropdown (the ▾ next to CANCEL)
  document.getElementById('select-menu-btn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleMenu('select-menu', 'select-menu-btn');
  });
  for (const item of document.querySelectorAll<HTMLButtonElement>('#select-menu .menu-item')) {
    item.addEventListener('click', () => {
      const sel = item.dataset.select;
      if (sel === 'all')       onSelectAll();
      else if (sel === 'user') selectByRole('user');
      else if (sel === 'assistant') selectByRole('assistant');
      else if (sel === 'none') onSelectNone();
      document.getElementById('select-menu')?.classList.add('hidden');
      document.getElementById('select-menu-btn')?.setAttribute('aria-expanded', 'false');
    });
  }

  // CANCEL button → deselect all and reset conversation so focus-reload works on next open
  document.getElementById('cancel-btn')?.addEventListener('click', () => {
    onSelectNone();
    setState({ conversation: null, lastIrsXml: null });
    clearTrim();
    hideXmlActions();
    void activeTab().then((tabId) => {
      if (tabId !== null) {
        chrome.tabs.sendMessage(tabId, {
          type: 'syncSelection',
          selectedCount: 0,
          totalCount: 0,
          format: getState().format,
        }).catch(() => {});
      }
    });
    chrome.runtime.sendMessage({ type: 'closeSidePanel' }).catch(() => {});
    window.close();
  });

  // EXPORT button → export (download) with current format
  document.getElementById('export-btn')?.addEventListener('click', () => {
    void runExport(getState().format);
  });

  // Copy menu item → copy the current format's output to the clipboard instead of downloading
  document.getElementById('copy-item')?.addEventListener('click', () => {
    document.getElementById('format-menu')?.classList.add('hidden');
    document.getElementById('format-menu-btn')?.setAttribute('aria-expanded', 'false');
    void runCopy(getState().format);
  });
}

const FORMAT_LABELS: Record<import('./store.ts').Format, string> = {
  md:       'MARKDOWN',
  txt:      'PLAIN TEXT',
  json:     'JSON',
  csv:      'CSV',
  zip:      'ZIP (ALL)',
  pdf:      'PDF',
  'irs-xml': 'IRS XML',
  'irs-md':  'IRS MD',
  html:         'HTML',
  instructions: 'INSTRUCTIONS',
};
