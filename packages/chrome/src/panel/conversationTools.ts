import type { Conversation, Part } from '@aice/core';
import { exportText, partToTxt } from '@aice/core/export/txt';
import { exportHtml } from '@aice/core/export/html';
import { exportMarkdown } from '@aice/core/export/md';
import { exportJson } from '@aice/core/export/json';
import { exportCsv } from '@aice/core/export/csv';
import { filteredMessages, type ExportOptions } from '@aice/core/export/options';
import { getState, selectedConversation, setState, subscribe } from './store.ts';

function redactConversation(conversation: Conversation, term: string): Conversation {
  const replace = (value: string): string => value.replaceAll(term, '[REDACTED]');
  const scrub = (value: unknown, key: string): unknown => {
    if (typeof value === 'string') {
      if (key === 'kind') return value;
      if (key === 'url' || key === 'src') return value.includes(term) ? '' : value;
      return replace(value);
    }
    if (Array.isArray(value)) return value.map((entry) => scrub(entry, key));
    if (value !== null && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value).map(([field, item]) => [field, scrub(item, field)]));
    }
    return value;
  };
  const result: Conversation = {
    ...conversation,
    title: replace(conversation.title),
    messages: conversation.messages.map((message) => ({
      ...message,
      parts: message.parts.map((part) => scrub(part, '') as Part),
    })),
  };
  if (result.url?.includes(term)) delete result.url;
  if (conversation.files !== undefined) {
    result.files = conversation.files.map((file) => ({ ...file, path: replace(file.path), content: replace(file.content) }));
  }
  return result;
}

export function bindConversationTools(jump: (index: number) => void, options: () => ExportOptions, exportSelection: () => Promise<void>): void {
  const search = document.querySelector<HTMLInputElement>('#chat-search')!;
  const previous = document.querySelector<HTMLButtonElement>('#chat-search-prev')!;
  const next = document.querySelector<HTMLButtonElement>('#chat-search-next')!;
  const select = document.querySelector<HTMLButtonElement>('#chat-search-select')!;
  const radius = document.querySelector<HTMLSelectElement>('#chat-search-context')!;
  const count = document.querySelector<HTMLOutputElement>('#chat-search-count')!;
  const preview = document.querySelector<HTMLButtonElement>('#preview-btn')!;
  const dialog = document.querySelector<HTMLDialogElement>('#preview-dialog')!;
  const summary = document.querySelector<HTMLElement>('#preview-summary')!;
  const body = document.querySelector<HTMLElement>('#preview-transcript')!;
  const redact = document.querySelector<HTMLInputElement>('#preview-redaction')!;
  const apply = document.querySelector<HTMLButtonElement>('#preview-redact')!;
  const print = document.querySelector<HTMLButtonElement>('#preview-print')!;
  const exportButton = document.querySelector<HTMLButtonElement>('#preview-export')!;
  let indexed: Conversation | null = null;
  let index: string[] = [];
  let matches: number[] = [];
  let current = -1;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function displayMatch(): void {
    count.textContent = search.value.trim() === '' ? '' : current < 0 ? matches.length + (matches.length === 1 ? ' match' : ' matches') :
      (current + 1) + ' of ' + matches.length;
    previous.disabled = next.disabled = select.disabled = matches.length === 0;
  }

  function find(): void {
    const { conversation } = getState();
    const query = search.value.trim().toLowerCase();
    if (query !== '' && indexed !== conversation) {
      indexed = conversation;
      index = conversation?.messages.map((message) => message.parts.map(partToTxt).join('\n').toLowerCase()) ?? [];
    }
    matches = query === '' ? [] : index.flatMap((text, i) => text.includes(query) ? [i] : []);
    current = -1;
    displayMatch();
  }
  function move(delta: number): void {
    if (matches.length === 0) return;
    current = current < 0 ? (delta > 0 ? 0 : matches.length - 1) :
      (current + delta + matches.length) % matches.length;
    const match = matches[current];
    if (match !== undefined) jump(match);
    displayMatch();
  }
  search.addEventListener('input', () => {
    clearTimeout(timer);
    matches = [];
    current = -1;
    displayMatch();
    timer = setTimeout(() => { timer = undefined; find(); }, 120);
  });
  search.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    if (timer !== undefined) {
      clearTimeout(timer);
      find();
      timer = undefined;
    }
    move(event.shiftKey ? -1 : 1);
  });
  previous.addEventListener('click', () => move(-1));
  next.addEventListener('click', () => move(1));
  select.addEventListener('click', () => {
    const { conversation } = getState();
    if (conversation === null) return;
    const context = Number(radius.value);
    const selected = new Set<number>();
    for (const match of matches) {
      for (let i = Math.max(0, match - context); i <= Math.min(conversation.messages.length - 1, match + context); i++) {
        selected.add(i);
      }
    }
    setState({ selection: [...selected].sort((a, b) => a - b) });
  });

  const updatePreview = (): void => {
    const conversation = selectedConversation();
    const opts = options();
    const included = conversation === null ? 0 : filteredMessages(conversation, opts).length;
    const scope = getState().capture;
    const scopeLabel = scope === 'visible' ? 'Visible messages only' : scope === 'limited' ? 'Capture limit reached' :
      scope === 'unverified' ? 'Full history unverified' : 'Loaded snapshot';
    const format = getState().format;
    const workingText = format !== 'md' && format !== 'json' && format !== 'csv' && format !== 'txt';
    summary.textContent = scopeLabel + ' · ' + included + ' included messages · ' +
      (workingText ? 'transcript input for ' : '') + format.toUpperCase();
    if (conversation === null) body.textContent = '';
    else if (format === 'md') body.textContent = exportMarkdown(conversation, opts);
    else if (format === 'json') body.textContent = exportJson(conversation, opts);
    else if (format === 'csv') body.textContent = new TextDecoder().decode(exportCsv(conversation, opts));
    else body.textContent = exportText(conversation, opts);
    print.disabled = included === 0;
    apply.disabled = included === 0;
    exportButton.disabled = included === 0;
  };
  preview.addEventListener('click', () => {
    updatePreview();
    redact.value = '';
    dialog.showModal();
  });
  apply.addEventListener('click', () => {
    const { conversation } = getState();
    if (conversation === null || redact.value === '' || redact.value.trim() === '') return;
    setState({ conversation: redactConversation(conversation, redact.value), status: 'Redaction applied to the loaded chat.' });
    redact.value = '';
  });
  exportButton.addEventListener('click', () => {
    dialog.close();
    void exportSelection();
  });
  print.addEventListener('click', () => {
    const conversation = selectedConversation();
    if (conversation === null) return;
    const html = exportHtml(conversation, {
      ...options(), offlineHtml: true, printLayout: true, colorScheme: 'light',
    });
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
    void chrome.tabs.create({ url }).then(() => {
      dialog.close();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    }).catch((error: unknown) => {
      URL.revokeObjectURL(url);
      summary.textContent = 'Could not open the print view. ' + String(error);
    });
  });

  let snapshot = getState().conversation;
  let selection = getState().selection;
  let settings = getState().settings;
  subscribe(() => {
    const state = getState();
    preview.disabled = state.conversation === null || state.selection.length === 0 || state.busy !== null;
    const changed = state.conversation !== snapshot;
    if (changed) {
      snapshot = state.conversation;
      find();
    }
    if (dialog.open && (state.selection !== selection || state.settings !== settings ||
      changed)) updatePreview();
    selection = state.selection;
    settings = state.settings;
  });
  preview.disabled = true;
  displayMatch();
}
