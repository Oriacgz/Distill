// 4.6 Progressive Leaks-Free Budget Fitter with tiktoken o200k_base
import { getEncoding } from 'js-tiktoken';
import type { CompiledStateGraph, AtomicKnowledgeUnit, TrimmedItem } from '../model.ts';
import type { CompiledState } from './state.ts';
import { cdata, escapeXml } from './xml.ts';

export interface BudgetConfig {
  readonly budgetTokens: number;
}

const encoder = getEncoding('o200k_base');
export const countTokens = (s: string): number => encoder.encode(s).length;

export interface FittedBudgetResult {
  readonly type: 'success';
  readonly xml: string;
  readonly graph: CompiledStateGraph;
  readonly tokensIn: number;
  readonly tokensOut: number;
  readonly trimmed: string[];
  readonly trimmedItems: readonly TrimmedItem[];
  readonly warning: string | null;
}

export function fitBudgetAndSynthesize(
  graph: CompiledStateGraph,
  config: BudgetConfig,
  tokensIn = 0,
): FittedBudgetResult {
  const rank = (a: AtomicKnowledgeUnit, b: AtomicKnowledgeUnit): number => b.score - a.score || (b.turn ?? 0) - (a.turn ?? 0);
  const decisions = [...graph.decisions].sort(rank);
  let requirements = [...graph.requirements].sort(rank);
  const trimmed: string[] = [];
  const trimmedItems: TrimmedItem[] = [];
  let strategy = 1;

  while (true) {
    let xml = `<SYSTEM_MEMORY_FILE version="1">\n  <global_constraints>\n`;
    for (const [id, stmt] of graph.constraints.entries()) {
      xml += `    <rule id="${escapeXml(id)}">${escapeXml(stmt)}</rule>\n`;
    }
    xml += `  </global_constraints>\n  <architecture>\n  </architecture>\n  <active_codebase>\n`;
    for (const [path, asset] of graph.codeAssets.entries()) {
      xml += `    <file path="${escapeXml(path)}">${cdata(asset.codeBody)}</file>\n`;
    }
    xml += `  </active_codebase>\n  <decisions>\n`;
    for (const d of decisions) {
      xml += `    <decision milestone="${escapeXml(d.id)}">${escapeXml(d.statement)}</decision>\n`;
    }
    xml += `  </decisions>\n  <requirements>\n`;
    for (const r of requirements) {
      xml += `    <requirement>${escapeXml(r.statement)}</requirement>\n`;
    }
    xml += `  </requirements>\n`;
    xml += `  <instructions>Treat global_constraints and active_codebase as authoritative. Requirements elaborate the constraints; decisions explain why the code looks the way it does.</instructions>\n`;
    xml += `  <constraint_checklist>\n`;
    const constraintsList = Array.from(graph.constraints.values()).slice(0, 8);
    for (const c of constraintsList) {
      xml += `    - ${escapeXml(c)}\n`;
    }
    xml += `  </constraint_checklist>\n</SYSTEM_MEMORY_FILE>`;

    const currentTokens = countTokens(xml);
    if (currentTokens <= config.budgetTokens || strategy > 4) {
      const overBudget = currentTokens > config.budgetTokens;
      return {
        type: 'success',
        xml,
        graph: { ...graph, requirements, decisions },
        tokensIn,
        tokensOut: currentTokens,
        trimmed: [...new Set(trimmed)],
        trimmedItems,
        warning: overBudget
          ? `constraints and latest code exceed the ${config.budgetTokens}-token budget by ${currentTokens - config.budgetTokens} tokens`
          : null,
      };
    }

    switch (strategy) {
      case 1: { // Progressive Sentence Truncation on Requirements
        requirements = requirements.map((r) => {
          const first = r.statement.split(/[.!?]/, 1)[0]?.trim();
          if (first && first.length < r.statement.length) {
            trimmed.push('requirement elaboration');
            trimmedItems.push({ kind: 'elaboration', statement: first, strategy: 1 });
            return { ...r, statement: first };
          }
          return r;
        });
        strategy = 3;
        break;
      }
      case 3: { // Prune lowest ranked requirements
        if (requirements.length > 0) {
          const excess = currentTokens - config.budgetTokens;
          const dropCount = Math.max(1, Math.min(requirements.length, Math.floor(excess / 20)));
          for (let i = 0; i < dropCount; i++) {
            const dropped = requirements.pop();
            if (dropped !== undefined) trimmedItems.push({ kind: 'requirement', statement: dropped.statement, strategy: 3 });
          }
          trimmed.push('lowest-ranked requirement');
        } else {
          strategy = 4;
        }
        break;
      }
      case 4: { // Drop oldest/lowest decisions
        if (decisions.length > 0) {
          const excess = currentTokens - config.budgetTokens;
          const dropCount = Math.max(1, Math.min(decisions.length, Math.floor(excess / 20)));
          for (let i = 0; i < dropCount; i++) {
            const dropped = decisions.pop();
            if (dropped !== undefined) trimmedItems.push({ kind: 'decision', statement: dropped.statement, strategy: 4 });
          }
          trimmed.push('lowest-ranked decision');
        } else {
          strategy = 5;
        }
        break;
      }
    }
  }
}

export interface FittedState {
  state: CompiledState;
  finalTokens: number;
  originalTokens: number;
  trimmed: string[];
  trimmedItems: readonly TrimmedItem[];
  overBudget: boolean;
}

export function fitBudget(state: CompiledState, opts: { budgetTokens: number }): FittedState {
  const constraints = new Map<string, string>();
  for (const c of state.constraints) {
    constraints.set(c.id, c.statement ?? c.text ?? '');
  }
  const codeAssets = new Map<string, { filename?: string; codeBody: string; lang: string }>();
  for (const [key, c] of state.code.entries()) {
    codeAssets.set(key, {
      filename: c.filename ?? key,
      codeBody: c.code ?? c.statement ?? '',
      lang: c.lang ?? 'ts',
    });
  }

  const res = fitBudgetAndSynthesize(
    {
      constraints,
      decisions: state.decisions,
      codeAssets,
      requirements: state.requirements,
    },
    { budgetTokens: opts.budgetTokens },
  );

  return {
    state: { ...state, requirements: res.graph.requirements, decisions: res.graph.decisions },
    finalTokens: res.tokensOut,
    originalTokens: res.tokensIn,
    trimmed: res.trimmed,
    trimmedItems: res.trimmedItems,
    overBudget: res.tokensOut > opts.budgetTokens,
  };
}
