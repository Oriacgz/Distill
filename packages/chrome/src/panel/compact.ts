import type { Conversation } from '@aice/core';
import { download } from './download.ts';
import { filteredMessages } from '@aice/core/export/options';
import { partToTxt } from '@aice/core/export/txt';
import { exportFilename } from '@aice/core/export/filename';
import { getState, setState, selectedConversation } from './store.ts';
import type { IrsRequest, IrsResponse, Progress, ReviewItem } from '../protocol.ts';
import { recordTrim } from './trim.ts';

type CompactionResult = Extract<IrsResponse, { type: 'done' }>;
type Conflict = Extract<IrsResponse, { type: 'conflicts' }>['conflicts'][number];
let panelRun: AbortController | null = null;

export function terminateIrsWorker(): void {
  panelRun?.abort();
}

export function runCompaction(
  conversation: Conversation,
  budgetTokens: number,
  signal: AbortSignal,
  onProgress?: (progress: Progress) => void,
  cancelBatch?: () => void,
  review = false,
): Promise<CompactionResult> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const worker = new Worker(chrome.runtime.getURL('irs.worker.js'));
    let timer: ReturnType<typeof setTimeout>;
    let active = true;
    const cleanup = (): void => {
      active = false;
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      worker.terminate();
    };
    const fail = (error: Error): void => {
      cleanup();
      reject(error);
    };
    const abort = (): void => fail(new DOMException('Compaction cancelled.', 'AbortError'));
    const send = (request: IrsRequest): void => {
      timer = setTimeout(() => fail(new Error('Compaction timed out.')), 60_000);
      worker.postMessage(request);
    };
    signal.addEventListener('abort', abort, { once: true });
    worker.onerror = (event) => fail(new Error(event.message || 'Compaction worker failed.'));
    worker.onmessageerror = () => fail(new Error('Could not read the compaction result.'));
    worker.onmessage = ({ data }: MessageEvent<IrsResponse>) => {
      if (data.type === 'progress') onProgress?.(data);
      else if (data.type === 'error') fail(new Error(data.message));
      else if (data.type === 'done') {
        cleanup();
        resolve(data);
      } else if (data.type === 'conflicts') {
        clearTimeout(timer);
        void chooseConflicts(data.conflicts, signal, cancelBatch).then((choices) => {
          if (!active) return;
          if (choices === null) fail(new Error(cancelBatch !== undefined ? 'Skipped unresolved chat.' : 'Compaction cancelled.'));
          else send({ type: 'resolve', choices });
        });
      } else if (data.type === 'review') {
        clearTimeout(timer);
        void showReview(data.items, conversation, signal).then((pinnedIds) => {
          if (!active) return;
          if (pinnedIds === null) fail(new Error('Compaction cancelled.'));
          else send({ type: 'fit', pinnedIds });
        });
      }
    };
    send({ type: 'start', conversation, budgetTokens, review });
  });
}

export async function compact(review = false): Promise<string> {
  const { conversation: snapshot, selection, settings } = getState();
  const conversation = selectedConversation();
  if (conversation === null || conversation.messages.length === 0) {
    throw new Error('Load a conversation and select at least one message first.');
  }
  terminateIrsWorker();
  const controller = new AbortController();
  panelRun = controller;
  setState({ busy: 'compact', status: 'Compacting…', progress: { done: 0, total: 4 } });
  try {
    const input = { ...conversation, messages: filteredMessages(conversation, settings) };
    const result = await runCompaction(input, settings.tokenBudget, controller.signal,
      (progress) => setState({ progress }), undefined, review);
    const current = getState();
    if (current.conversation !== snapshot || current.selection.join(',') !== selection.join(',') ||
      (['tokenBudget', 'includeThinking', 'includeToolUse', 'includeArtifacts'] as const)
        .some((key) => current.settings[key] !== settings[key])) {
      throw new Error('Selection or compaction settings changed. Run compaction again.');
    }
    setState({ status: 'Compacted: ' + result.tokensIn + ' → ' + result.tokensOut + ' tokens' +
      (result.warning === null ? '' : ' · ' + result.warning) });
    recordTrim(result.trimmedItems);
    return result.xml;
  } catch (error) {
    if (panelRun === controller) setState({ status: error instanceof Error ? error.message : String(error) });
    throw error;
  } finally {
    if (panelRun === controller) {
      panelRun = null;
      setState({ busy: null, progress: null });
    }
  }
}

function showReview(items: ReviewItem[], input: Conversation, signal: AbortSignal): Promise<string[] | null> {
  const dialog = document.querySelector<HTMLDialogElement>('#compaction-review-dialog');
  const list = document.getElementById('compaction-review-items');
  if (dialog === null || list === null || signal.aborted) return Promise.resolve(null);
  list.replaceChildren();
  const pins = new Map<HTMLInputElement, string>();
  const rows = document.createDocumentFragment();
  for (const item of items) {
    const row = document.createElement('article');
    row.className = 'compaction-review-item';
    const text = document.createElement('p');
    text.textContent = item.statement;
    const status = document.createElement('small');
    status.textContent = item.kind + ' · ' + item.trim;
    row.append(status, text);
    if (item.kind !== 'rule') {
      const label = document.createElement('label');
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      label.append(checkbox, ' Pin item');
      row.append(label);
      pins.set(checkbox, item.id);
    }
    const source = item.turn === undefined ? undefined : input.messages[item.turn - 1];
    if (source !== undefined) {
      const details = document.createElement('details');
      const summary = document.createElement('summary');
      summary.textContent = 'Source message ' + item.turn + ' · ' + source.role;
      details.append(summary);
      details.addEventListener('toggle', () => {
        if (!details.open || details.childElementCount > 1) return;
        const transcript = document.createElement('pre');
        transcript.textContent = source.parts.map(partToTxt).join('\n');
        details.append(transcript);
      });
      row.append(details);
    }
    rows.append(row);
  }
  if (items.length === 0) rows.append('No rules, decisions, or requirements were found.');
  list.append(rows);
  dialog.returnValue = '';
  dialog.showModal();
  return new Promise((resolve) => {
    const abort = (): void => dialog.close('cancel');
    signal.addEventListener('abort', abort, { once: true });
    dialog.addEventListener('close', () => {
      signal.removeEventListener('abort', abort);
      const result = dialog.returnValue === 'apply' && !signal.aborted
        ? [...pins].flatMap(([checkbox, id]) => checkbox.checked ? [id] : []) : null;
      list.replaceChildren();
      resolve(result);
    }, { once: true });
  });
}

function chooseConflicts(conflicts: Conflict[], signal: AbortSignal, cancelBatch?: () => void): Promise<Record<string, string> | null> {
  const host = document.getElementById('conflict-list');
  const dialog = document.getElementById('conflict-dialog');
  const cancel = document.getElementById('conflict-cancel');
  const stop = document.getElementById('conflict-cancel-batch');
  const confirm = document.getElementById('conflict-ok');
  if (host === null || dialog === null || cancel === null || confirm === null) return Promise.resolve(null);
  return new Promise((resolve) => {
    const listeners = new AbortController();
    const options = { signal: listeners.signal };
    const groups = new Map<string, HTMLFieldSetElement>();
    host.textContent = '';
    conflicts.forEach((conflict, groupIndex) => {
      const group = document.createElement('fieldset');
      groups.set(conflict.key, group);
      const legend = document.createElement('legend');
      legend.textContent = conflict.key;
      group.append(legend);
      conflict.history.forEach((entry, index) => {
        const label = document.createElement('label');
        const radio = document.createElement('input');
        radio.type = 'radio';
        radio.name = 'conflict-' + groupIndex;
        radio.value = entry.value;
        radio.checked = index === conflict.history.length - 1;
        const when = radio.checked ? 'Latest' : 'Earlier';
        label.append(radio, document.createTextNode(' ' + when + ' (turn ' + entry.turn + '): ' + entry.value.slice(0, 120)));
        group.append(label);
      });
      host.append(group);
    });
    const done = (choices: Record<string, string> | null): void => {
      listeners.abort();
      signal.removeEventListener('abort', abort);
      dialog.classList.add('hidden');
      host.textContent = '';
      resolve(choices);
    };
    const abort = (): void => done(null);
    signal.addEventListener('abort', abort, { once: true });
    cancel.textContent = cancelBatch !== undefined ? 'Skip chat' : 'Cancel';
    stop?.classList.toggle('hidden', cancelBatch === undefined);
    if (cancelBatch !== undefined) stop?.addEventListener('click', cancelBatch, options);
    cancel.addEventListener('click', abort, options);
    confirm.addEventListener('click', () => {
      const choices = new Map<string, string>();
      for (const [key, group] of groups) {
        const selected = group.querySelector<HTMLInputElement>('input:checked');
        if (selected !== null) choices.set(key, selected.value);
      }
      done(Object.fromEntries(choices));
    }, options);
    dialog.classList.remove('hidden');
  });
}

export function downloadXml(c: Conversation, xml: string): void {
  download(exportFilename(c.title, 'xml'), 'application/xml', xml);
}
