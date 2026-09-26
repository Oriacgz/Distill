// 4.8 Worker orchestration. Started only on "Compact for AI"; yields between frames
// so progress is reported without blocking, and reports conflicts before final compile.
import { runEngine, type EngineOptions } from '@aice/core/irs/engine';
import type { Conversation } from '@aice/core';
import type { IrsRequest, IrsResponse } from '../protocol.ts';

const post = (msg: IrsResponse): void => self.postMessage(msg);

let lastConversation: Conversation | null = null;
let lastOptions: Omit<EngineOptions, 'jaccardThreshold'> | null = null;

async function yieldToLoop(): Promise<void> {
  await new Promise<void>((r) => setTimeout(r, 0));
}

self.onmessage = async (e: MessageEvent<IrsRequest>): Promise<void> => {
  const req = e.data;
  try {
    if (req.type === 'start') {
      lastConversation = req.conversation;
      lastOptions = { windowTokens: req.windowTokens, strideTokens: req.strideTokens, budgetTokens: req.budgetTokens };
      post({ type: 'progress', done: 1, total: 4 });
      await yieldToLoop();

      const run = runEngine(req.conversation, { ...lastOptions, jaccardThreshold: 0.6 });
      post({ type: 'progress', done: 3, total: 4 });
      await yieldToLoop();

      if (run.type === 'conflict' || run.xml === null) {
        post({ type: 'conflicts', conflicts: conflictsOf(run.conflictKeys, req.conversation) });
        return;
      }
      post({
        type: 'done',
        xml: run.xml,
        tokensIn: run.tokensIn,
        tokensOut: run.tokensOut,
        trimmed: run.trimmed,
        trimmedItems: [...run.trimmedItems],
        warning: run.warning,
      });
      return;
    }

    if (req.type === 'resolve') {
      if (lastConversation === null || lastOptions === null) {
        post({ type: 'error', message: 'No compaction run to resolve.' });
        return;
      }
      post({ type: 'progress', done: 2, total: 4 });
      await yieldToLoop();

      // Multi-thread caching: patch choices directly into StateGraphCompiler via runEngine
      const run = runEngine(lastConversation, { ...lastOptions, jaccardThreshold: 0.6 }, req.choices);
      if (run.type === 'conflict' || run.xml === null) {
        post({ type: 'conflicts', conflicts: conflictsOf(run.conflictKeys, lastConversation) });
        return;
      }
      post({
        type: 'done',
        xml: run.xml,
        tokensIn: run.tokensIn,
        tokensOut: run.tokensOut,
        trimmed: run.trimmed,
        trimmedItems: [...run.trimmedItems],
        warning: run.warning,
      });
      return;
    }
  } catch (err) {
    post({ type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};

/** Conflict timeline for the verification panel (4.5). */
function conflictsOf(
  keys: Record<string, string[]> | string[],
  c: Conversation,
): { key: string; history: { value: string; turn: number }[] }[] {
  void c;
  if (Array.isArray(keys)) {
    return keys.map((key) => ({ key, history: [] }));
  }
  return Object.entries(keys).map(([key, values]) => ({
    key,
    history: values.map((val, idx) => ({ value: val, turn: idx + 1 })),
  }));
}
