// E1: History view renderer. Builds the list/search UI inside #history-view.
// textContent-only DOM construction (CSP-safe); escape hatch via callbacks.
import type { Conversation } from '@aice/core';
import type { HistoryEntry } from './history.ts';
import { searchHistory } from './history.ts';
import { setState } from './store.ts';

export interface HistoryViewCallbacks {
  onLoad(conversation: Conversation): void;
  onExportAgain(entry: HistoryEntry): void;
  onDelete(key: string): Promise<void> | void;
  /** 2.3: remove every entry (two-step confirm in the view). */
  onClearAll(): Promise<void> | void;
  onBackup?(): Promise<void>;
  onRestore?(file: File): Promise<string>;
}

export function formatHistoryDate(iso: string): string {
  return iso.replaceAll('-', '.').replace('T', ' ').slice(0, 16);
}

export function initHistoryView(
  container: HTMLElement,
  entries: () => Promise<HistoryEntry[]>,
  cb: HistoryViewCallbacks,
): void {
  const search = document.createElement('input');
  search.type = 'search';
  search.className = 'settings-text-input';
  search.placeholder = 'Search past conversations…';
  search.style.width = '100%';

  // 2.3: clear-all with a two-step confirm (armed state resets after 3s).
  const clearAll = document.createElement('button');
  clearAll.type = 'button';
  clearAll.className = 'header-btn history-delete';
  clearAll.textContent = 'Clear all';
  let clearArmed = false;
  let clearArmTimer: ReturnType<typeof setTimeout> | undefined;
  clearAll.addEventListener('click', () => {
    if (!clearArmed) {
      clearArmed = true;
      clearAll.textContent = 'Really clear all?';
      clearArmTimer = setTimeout(() => {
        clearArmed = false;
        clearAll.textContent = 'Clear all';
      }, 3_000);
      return;
    }
    clearTimeout(clearArmTimer);
    clearArmed = false;
    clearAll.textContent = 'Clear all';
    void Promise.resolve(cb.onClearAll()).then(render);
  });

  const headRow = document.createElement('div');
  headRow.className = 'history-head-row';
  headRow.append(search, clearAll);
  const list = document.createElement('div');
  list.id = 'history-list';
  container.append(headRow);
  if (cb.onBackup !== undefined && cb.onRestore !== undefined) {
    const backup = document.createElement('button');
    backup.type = 'button';
    backup.className = 'header-btn';
    backup.textContent = 'Back up history';
    const restore = document.createElement('button');
    restore.type = 'button';
    restore.className = 'header-btn';
    restore.textContent = 'Restore backup';
    const input = document.createElement('input');
    input.id = 'history-restore-file';
    input.type = 'file';
    input.accept = '.json,application/json';
    input.hidden = true;
    const feedback = document.createElement('p');
    feedback.setAttribute('role', 'status');
    const actions = document.createElement('div');
    actions.className = 'conversation-tool-actions';
    actions.append(backup, restore, input);
    container.append(actions, feedback);
    const reportError = (error: unknown): void => { feedback.textContent = String(error); };
    backup.addEventListener('click', () => {
      void cb.onBackup?.().then(() => { feedback.textContent = 'History backup downloaded.'; }, reportError);
    });
    restore.addEventListener('click', () => input.click());
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      input.value = '';
      if (file === undefined) return;
      restore.disabled = true;
      void cb.onRestore?.(file).then((result) => {
        feedback.textContent = result;
        return render();
      }, reportError).finally(() => { restore.disabled = false; });
    });
  }
  container.append(list);

  let renderSequence = 0;
  const render = async (): Promise<void> => {
    const request = ++renderSequence;
    const all = await entries();
    if (request !== renderSequence) return;
    const visible = searchHistory(all, search.value);
    list.textContent = '';
    if (visible.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'history-empty';
      empty.textContent = all.length === 0 ? 'No exports in this history yet.' : 'No matches.';
      list.append(empty);
      return;
    }
    for (const e of visible) {
      const row = document.createElement('div');
      row.className = 'history-row';

      const main = document.createElement('button');
      main.type = 'button';
      main.className = 'history-main link-btn';
      main.title = `${e.conversation.title} — ${e.formats.join(', ')}`;
      const title = document.createElement('span');
      title.className = 'history-title';
      title.textContent = e.conversation.title;
      const meta = document.createElement('span');
      meta.className = 'history-meta';
      meta.textContent = `${formatHistoryDate(e.exportedAt)} · ${e.conversation.messages.length} msgs · ${e.formats.join('/')}`;
      main.append(title, meta);
      main.addEventListener('click', () => {
        // Load-back: into the panel state, with everything selected.
        setState({ conversation: e.conversation, capture: undefined, source: e.conversation.source, selection: e.conversation.messages.map((_, i) => i) });
        setState({ status: `${e.conversation.messages.length} messages from history · ${e.conversation.source}` });
        cb.onLoad(e.conversation);
      });

      const again = document.createElement('button');
      again.type = 'button';
      again.className = 'header-btn';
      again.textContent = 'Export again';
      again.addEventListener('click', () => cb.onExportAgain(e));

      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'header-btn history-delete';
      del.textContent = 'Delete';
      del.setAttribute('aria-label', `Delete ${e.conversation.title}`);
      del.addEventListener('click', () => {
        void Promise.resolve(cb.onDelete(e.key)).then(render);
      });

      row.append(main, again, del);
      list.append(row);
    }
  };

  // 2.3: debounce search — history scans up to 200 entries' bodies per keystroke.
  let searchTimer: ReturnType<typeof setTimeout> | undefined;
  search.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => void render(), 150);
  });
  void render();
  // Refresh whenever the panel opens the history view.
  const overlay = container.closest('#history-view') ?? container;
  const observer = new MutationObserver(() => {
    if (!overlay.classList.contains('hidden')) void render();
  });
  observer.observe(overlay, { attributes: true, attributeFilter: ['class'] });
  container.addEventListener('history-saved', () => {
    if (!overlay.classList.contains('hidden')) void render();
  });
}
