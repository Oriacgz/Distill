// Engine facade: extract -> compile -> [conflicts] -> fit -> XML. Pure, worker-agnostic.
import type { Conversation, AtomicKnowledgeUnit, CompiledStateGraph, TrimmedItem } from '../model.ts';
import { extractAndRankAkus } from './aku.ts';
import { StateGraphCompiler, type Conflict } from './state.ts';
import { fitBudgetAndSynthesize, countTokens, type BudgetConfig } from './budget.js';

export type EngineConfig = BudgetConfig;

export type EngineOptions = EngineConfig;

export const defaultEngineOptions: EngineConfig = {
  budgetTokens: 5_000,
};

export type EngineResult =
  | {
      readonly type: 'success';
      readonly xml: string;
      readonly graph: CompiledStateGraph;
      readonly beforeTrim: CompiledStateGraph;
      readonly tokensIn: number;
      readonly tokensOut: number;
      readonly totalTokensIn: number;
      readonly fitted: {
        finalTokens: number;
        originalTokens: number;
        trimmed: string[];
        trimmedItems: readonly TrimmedItem[];
        overBudget: boolean;
      };
      readonly trimmed: string[];
      readonly trimmedItems: readonly TrimmedItem[];
      readonly warning: string | null;
      readonly conflictKeys: Record<string, string[]>;
    }
  | {
      readonly type: 'conflict';
      readonly xml: null;
      readonly conflicts: Conflict[];
      readonly tokensIn: number;
      readonly tokensOut: number;
      readonly totalTokensIn: number;
      readonly fitted: null;
      readonly trimmed: string[];
      readonly warning: string | null;
      readonly conflictKeys: Record<string, string[]>;
    };

// Prevent the Conflict-Resolution Deadlock Loop by caching evaluated AKUs
interface CacheEntry {
  readonly akus: readonly AtomicKnowledgeUnit[];
  readonly tokensIn: number;
}
// Perf: the parse pass (flatten + full-conversation tiktoken count + AKU ranking)
// runs once per conversation; conflict resolution reuses both values.
let AKU_CACHE = new WeakMap<Conversation, CacheEntry>();

export function clearAkuCache(): void {
  AKU_CACHE = new WeakMap();
}

export function runEngine(
  conversation: Conversation,
  opts: Partial<EngineConfig> = {},
  resolvedChoices?: Record<string, string>,
): EngineResult {
  const config: EngineConfig = {
    ...defaultEngineOptions,
    ...opts,
  };

  let cached = AKU_CACHE.get(conversation);
  if (!cached || !resolvedChoices) {
    // Extract and rank conversation knowledge.
    const akus = extractAndRankAkus(conversation);
    cached = { akus, tokensIn: countTokens(flattenText(conversation)) };
    AKU_CACHE.set(conversation, cached);
  }
  const { akus, tokensIn } = cached;

  const choiceMap = resolvedChoices ? new Map(Object.entries(resolvedChoices)) : new Map<string, string>();
  const compiler = new StateGraphCompiler(choiceMap);
  const stateMatrix = compiler.compileStateGraph(akus);

  if (stateMatrix.hasActiveConflicts) {
    return {
      type: 'conflict',
      xml: null,
      tokensIn,
      tokensOut: 0,
      totalTokensIn: tokensIn,
      fitted: null,
      trimmed: [],
      warning: null,
      conflicts: stateMatrix.conflicts,
      conflictKeys: Object.fromEntries(stateMatrix.conflicts.map(({ key, history }) => [key, history.map(({ value }) => value)])),
    };
  }

  const synthesized = fitBudgetAndSynthesize(stateMatrix.graph, config, tokensIn);

  return {
    type: 'success',
    xml: synthesized.xml,
    graph: synthesized.graph,
    beforeTrim: stateMatrix.graph,
    tokensIn,
    tokensOut: synthesized.tokensOut,
    totalTokensIn: tokensIn,
    fitted: {
        finalTokens: synthesized.tokensOut,
        originalTokens: tokensIn,
        trimmed: synthesized.trimmed,
        trimmedItems: synthesized.trimmedItems,
        overBudget: synthesized.warning !== null,
      },
      trimmed: synthesized.trimmed,
      trimmedItems: synthesized.trimmedItems,
      warning: synthesized.warning,
    conflictKeys: {},
  };
}

function flattenText(c: Conversation): string {
  const parts: string[] = [];
  for (const m of c.messages) {
    for (const p of m.parts) {
      if (p.kind === 'text') parts.push(p.text);
      else if (p.kind === 'code') parts.push(p.body);
      else if (p.kind === 'artifact') parts.push(p.body);
    }
  }
  return parts.join('\n\n');
}
