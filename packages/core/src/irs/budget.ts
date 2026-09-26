// 4.6 Progressive Leaks-Free Budget Fitter with tiktoken o200k_base
import { getEncoding } from 'js-tiktoken';
import type { CompiledStateGraph, AtomicKnowledgeUnit, TrimmedItem } from '../model.ts';
import type { CompiledState } from './state.ts';

export interface BudgetConfig {
  readonly budgetTokens: number;
  readonly jaccardThreshold: number;
}

const encoder = getEncoding('o200k_base');
export const countTokens = (s: string): number => encoder.encode(s).length;

function stripComments(code: string, lang: string): string {
  if (/^(typescript|javascript|js|ts|tsx|jsx)$/i.test(lang)) {
    return code
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*/g, '')
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .join('\n');
  }
  return code
    .split('\n')
    .filter((l) => !/^\s*(?:\/\/|#|--)/.test(l))
    .map((l) => l.trim())
    .filter(Boolean)
    .join('\n');
}

export interface FittedBudgetResult {
  readonly type: 'success';
  readonly xml: string;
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
  const decisions = [...graph.decisions];
  let requirements = [...graph.requirements];
  const mutableCodeAssets = new Map(graph.codeAssets);
  const trimmed: string[] = [];
  const trimmedItems: TrimmedItem[] = [];
  let strategy = 1;

  while (true) {
    let xml = `<SYSTEM_MEMORY_FILE version="1">\n  <global_constraints>\n`;
    for (const [id, stmt] of graph.constraints.entries()) {
      xml += `    <rule id="${id}">${stmt}</rule>\n`;
    }
    xml += `  </global_constraints>\n  <architecture>\n  </architecture>\n  <active_codebase>\n`;
    for (const [path, asset] of mutableCodeAssets.entries()) {
      const safeBody = asset.codeBody.replaceAll(']]>', ']]]]><![CDATA[>');
      xml += `    <file path="${path}"><![CDATA[\n${safeBody}\n]]></file>\n`;
    }
    xml += `  </active_codebase>\n  <decisions>\n`;
    for (const d of decisions) {
      xml += `    <decision milestone="${d.id}">${d.statement}</decision>\n`;
    }
    xml += `  </decisions>\n  <requirements>\n`;
    for (const r of requirements) {
      xml += `    <requirement>${r.statement}</requirement>\n`;
    }
    xml += `  </requirements>\n`;
    xml += `  <instructions>Treat global_constraints and active_codebase as authoritative. Requirements elaborate the constraints; decisions explain why the code looks the way it does.</instructions>\n`;
    xml += `  <constraint_checklist>\n`;
    const constraintsList = Array.from(graph.constraints.values()).slice(0, 8);
    for (const c of constraintsList) {
      xml += `    - ${c}\n`;
    }
    xml += `  </constraint_checklist>\n</SYSTEM_MEMORY_FILE>`;

    const currentTokens = countTokens(xml);
    if (currentTokens <= config.budgetTokens || strategy > 4) {
      const overBudget = currentTokens > config.budgetTokens;
      return {
        type: 'success',
        xml,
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
        let changedReq = false;
        requirements = requirements.map((r) => {
          const first = r.statement.split(/[.!?]/, 1)[0]?.trim();
          if (first && first.length < r.statement.length) {
            changedReq = true;
            trimmed.push('requirement elaboration');
            trimmedItems.push({ kind: 'elaboration', statement: first, strategy: 1 });
            return { ...r, statement: first };
          }
          return r;
        });
        strategy = changedReq ? 1 : 2;
        break;
      }
      case 2: { // Lossless comment strip inside code modules
        let changedCode = false;
        for (const [path, asset] of mutableCodeAssets.entries()) {
          const clean = stripComments(asset.codeBody, asset.lang);
          if (clean.length < asset.codeBody.length) {
            mutableCodeAssets.set(path, { ...asset, codeBody: clean });
            changedCode = true;
            trimmed.push('code comments/blank lines');
            trimmedItems.push({ kind: 'comment', statement: path, strategy: 2 });
          }
        }
        strategy = changedCode ? 2 : 3;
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
    { budgetTokens: opts.budgetTokens, jaccardThreshold: 0.6 },
  );

  const updatedCode = new Map<string, AtomicKnowledgeUnit>();
  for (const [k, c] of state.code.entries()) {
    const body = stripComments(c.code ?? c.statement ?? '', c.lang ?? 'ts');
    updatedCode.set(k, { ...c, code: body, statement: body });
  }

  return {
    state: {
      ...state,
      code: updatedCode,
    },
    finalTokens: res.tokensOut,
    originalTokens: res.tokensIn,
    trimmed: res.trimmed,
    trimmedItems: res.trimmedItems,
    overBudget: res.tokensOut > opts.budgetTokens,
  };
}
