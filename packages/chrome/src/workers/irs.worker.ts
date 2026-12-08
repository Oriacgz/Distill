import { runEngine, type EngineOptions } from '@aice/core/irs/engine';
import type { Conversation } from '@aice/core';
import type { IrsRequest, IrsResponse, ReviewItem } from '../protocol.ts';

const post = (message: IrsResponse): void => self.postMessage(message);
let conversation: Conversation | undefined;
let options: EngineOptions | undefined;
let choices: Record<string, string> = {};
let review = false;

self.onmessage = ({ data }: MessageEvent<IrsRequest>): void => {
  try {
    if (data.type === 'start') {
      conversation = data.conversation;
      options = { budgetTokens: data.budgetTokens };
      review = data.review === true;
      choices = {};
    } else if (data.type === 'resolve') {
      choices = { ...choices, ...data.choices };
    } else if (options !== undefined) {
      options = { ...options, pinnedIds: data.pinnedIds };
      review = false;
    }

    if (conversation === undefined || options === undefined) throw new Error('No compaction run to resolve.');
    post({ type: 'progress', done: 1, total: 4 });
    const run = runEngine(conversation, options, data.type === 'start' ? undefined : choices);
    if (run.type === 'conflict') {
      post({ type: 'conflicts', conflicts: run.conflicts });
      return;
    }
    if (review) {
      const items: ReviewItem[] = [...run.graph.constraints].map(([id, statement]) => ({
        id, statement, kind: 'rule', trim: 'kept', turn: run.graph.constraintSources?.get(id),
      }));
      for (const section of ['decisions', 'requirements'] as const) {
        const fitted = new Map(run.graph[section].map((item) => [item.id, item.statement]));
        for (const item of run.beforeTrim[section]) {
          const statement = fitted.get(item.id);
          items.push({
            id: item.id, statement: item.statement, turn: item.turn,
            kind: section === 'decisions' ? 'decision' : 'requirement',
            trim: statement === undefined ? 'removed' : statement === item.statement ? 'kept' : 'shortened',
          });
        }
      }
      post({ type: 'review', items });
      return;
    }
    post({
      type: 'done', xml: run.xml, tokensIn: run.tokensIn, tokensOut: run.tokensOut,
      trimmed: run.trimmed, trimmedItems: [...run.trimmedItems], warning: run.warning,
    });
  } catch (error) {
    post({ type: 'error', message: error instanceof Error ? error.message : String(error) });
  }
};
