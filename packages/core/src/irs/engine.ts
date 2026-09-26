// Engine facade: extract -> compile -> [conflicts] -> fit -> XML. Pure, worker-agnostic.
import type { Conversation, AtomicKnowledgeUnit, TrimmedItem } from '../model.ts';
import { extractAndRankAkus } from './aku.ts';
import { StateGraphCompiler } from './state.ts';
import { fitBudgetAndSynthesize, countTokens, type BudgetConfig } from './budget.js';

export interface EngineConfig extends BudgetConfig {
  readonly windowTokens: number;
  readonly strideTokens: number;
}

export type EngineOptions = EngineConfig;

export const defaultEngineOptions: EngineConfig = {
  windowTokens: 15_000,
  strideTokens: 1_500,
  budgetTokens: 5_000,
  jaccardThreshold: 0.6,
};

export type EngineResult =
  | {
      readonly type: 'success';
      readonly xml: string;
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
const AKU_CACHE = new Map<string, CacheEntry>();

export function clearAkuCache(): void {
  AKU_CACHE.clear();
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

  let cached = AKU_CACHE.get(conversation.id);
  if (!cached || !resolvedChoices) {
    // Stage 1 & 2: Sliding Window Token Chunker & AKU Ranking Pipeline
    const akus = extractAndRankAkus(conversation, config.windowTokens, config.strideTokens);
    cached = { akus, tokensIn: countTokens(flattenText(conversation)) };
    AKU_CACHE.set(conversation.id, cached);
  }
  const { akus, tokensIn } = cached;

  const choiceMap = resolvedChoices ? new Map(Object.entries(resolvedChoices)) : new Map<string, string>();
  const compiler = new StateGraphCompiler(config.jaccardThreshold, choiceMap);
  const stateMatrix = compiler.compileStateGraph(akus);

  if (stateMatrix.hasActiveConflicts && !resolvedChoices) {
    return {
      type: 'conflict',
      xml: null,
      tokensIn,
      tokensOut: 0,
      totalTokensIn: tokensIn,
      fitted: null,
      trimmed: [],
      warning: null,
      conflictKeys: stateMatrix.conflicts,
    };
  }

  const synthesized = fitBudgetAndSynthesize(stateMatrix.graph, config, tokensIn);

  return {
    type: 'success',
    xml: synthesized.xml,
    tokensIn,
    tokensOut: synthesized.tokensOut,
    totalTokensIn: tokensIn,      fitted: {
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
