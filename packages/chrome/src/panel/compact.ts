// "Compact for AI": runs the IRS engine in the dedicated worker (4.8) and shows
// conflicts (4.5) before final compilation. Progress is a 4-step coarse channel.
import type { Conversation } from '@aice/core';
import { download } from './download.ts';
import { exportFilename } from '@aice/core/export/filename';
import { getState, setState, selectedConversation } from './store.ts';
import type { IrsRequest, IrsResponse } from '../protocol.ts';
import { recordTrim } from './trim.ts';

let worker: Worker | null = null;

function getWorker(): Worker {
  if (worker === null) worker = new Worker(chrome.runtime.getURL('irs.worker.js'));
  return worker;
}

function post(req: IrsRequest): void {
  getWorker().postMessage(req);
}

export function terminateIrsWorker(): void {
  worker?.terminate();
  worker = null;
}

/** Runs compaction; resolves with the XML or rejects with a user-facing message.
 *  Honors the current selection: only the selected messages are compacted
 *  (bugfix — it previously always compacted the FULL conversation regardless
 *  of what was selected). */
export function compact(): Promise<string> {
  const conversation = selectedConversation();
  const { settings } = getState();
  if (conversation === null || conversation.messages.length === 0) {
    return Promise.reject(new Error('Load a conversation and select at least one message first.'));
  }
  return new Promise((resolve, reject) => {
    setState({ busy: 'compact', status: 'Compacting…', progress: { done: 0, total: 4 } });
    const w = getWorker();
    const onMsg = (e: MessageEvent<IrsResponse>): void => {
      const r = e.data;
      if (r.type === 'progress') {
        setState({ progress: { done: r.done, total: r.total } });
      } else if (r.type === 'conflicts') {
        w.removeEventListener('message', onMsg);
        setState({ busy: null, progress: null });
        void resolveConflicts(r.conflicts).then((choices) => {
          if (choices === null) {
            setState({ status: 'Compaction cancelled.' });
            reject(new Error('cancelled'));
            return;
          }
          setState({ busy: 'compact', status: 'Recompiling with your choices…' });
          post({ type: 'resolve', choices });
          w.addEventListener('message', onMsg);
        });
        return;
      } else if (r.type === 'done') {
        w.removeEventListener('message', onMsg);
        // 5.1 memory hygiene: terminate the worker after the run so repeated
        // compactions cannot accumulate workers or tiktoken instances.
        terminateIrsWorker();
        const ratio = r.tokensIn > 0 ? `${(r.tokensIn / Math.max(1, r.tokensOut)).toFixed(0)}×` : '';
        setState({
          busy: null,
          progress: null,
          status: `Compacted: ${r.tokensIn} → ${r.tokensOut} tokens (${ratio})${r.trimmed.length > 0 ? `, trimmed: ${r.trimmed.join(', ')}` : ''}`,
        });
        recordTrim(r.trimmedItems);
        if (r.warning !== null) download('compaction-warning.txt', 'text/plain', r.warning);
        resolve(r.xml);
      } else if (r.type === 'error') {
        w.removeEventListener('message', onMsg);
        terminateIrsWorker();
        setState({ busy: null, progress: null, status: `Compaction failed: ${r.message}` });
        reject(new Error(r.message));
      }
    };
    w.addEventListener('message', onMsg);
    post({
      type: 'start',
      conversation,
      windowTokens: settings.windowW,
      strideTokens: settings.strideS,
      budgetTokens: settings.tokenBudget,
    });
  });
}

/** 4.5 verification panel: one radio group per conflict, "use latest" default. */
function resolveConflicts(
  conflicts: { key: string; history: { value: string; turn: number }[] }[],
): Promise<Record<string, string> | null> {
  if (conflicts.length === 0) return Promise.resolve({});
  return new Promise((resolve) => {
    const host = document.getElementById('conflict-list');
    const dialog = document.getElementById('conflict-dialog');
    if (host === null || dialog === null) {
      resolve(null);
      return;
    }
    host.textContent = '';
    for (const c of conflicts) {
      const group = document.createElement('fieldset');
      const legend = document.createElement('legend');
      legend.textContent = c.key;
      group.append(legend);
      c.history.forEach((h, i) => {
        const label = document.createElement('label');
        const radio = document.createElement('input');
        radio.type = 'radio';
        radio.name = `conflict-${c.key}`;
        radio.value = h.value;
        // "Use latest" is the default selection.
        radio.checked = i === c.history.length - 1;
        // 3.5: role-labelled options with a longer preview so the choice is readable.
        const which = i === c.history.length - 1 ? 'Latest' : 'Earlier';
        const preview = h.value.slice(0, 120);
        label.append(radio, document.createTextNode(` ${which} (turn ${h.turn}): ${preview}`));
        group.append(label);
      });
      host.append(group);
    }
    dialog.classList.remove('hidden');
    const done = (choices: Record<string, string> | null): void => {
      dialog.classList.add('hidden');
      host.textContent = '';
      resolve(choices);
    };
    dialog.querySelector('#conflict-ok')?.addEventListener('click', () => {
      const choices: Record<string, string> = {};
      for (const c of conflicts) {
        const sel = host.querySelector<HTMLInputElement>(`input[name="conflict-${c.key}"]:checked`);
        if (sel !== null) choices[c.key] = sel.value;
      }
      done(choices);
    }, { once: true });
    dialog.querySelector('#conflict-cancel')?.addEventListener('click', () => done(null), { once: true });
  });
}

export function downloadXml(c: Conversation, xml: string): void {
  download(exportFilename(c.title, 'xml'), 'application/xml', xml);
}
