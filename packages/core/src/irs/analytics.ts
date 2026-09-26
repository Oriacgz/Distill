// Phase F: Token analytics. Reuses the module-level o200k encoder singleton
// from budget.ts (never a second instance — the tables are ~2.5 MB gz).
// Costs are clearly-labeled ESTIMATES from a hard-coded price table.
import type { Conversation, Message } from '../model.ts';
import { countTokens } from './budget.ts';

export interface MessageTokens {
  readonly id: string;
  readonly role: 'user' | 'assistant';
  readonly tokens: number;
  readonly preview: string;
}

export interface RoleBreakdown {
  readonly user: number;
  readonly assistant: number;
}

export interface KindBreakdown {
  readonly text: number;
  readonly code: number;
  readonly thinking: number;
  readonly toolUse: number;
}

export interface CostEstimate {
  readonly model: string;
  readonly inputUsdPer1M: number;
  readonly costUsd: number;
}

export interface TokenReport {
  readonly totalTokens: number;
  readonly byRole: RoleBreakdown;
  readonly byKind: KindBreakdown;
  readonly perMessage: MessageTokens[];
  readonly heaviest: MessageTokens[];
  readonly estimatedCosts: CostEstimate[];
}

/** Input price per 1M tokens; snapshots, clearly labeled as estimates in the UI.
 *  The models people actually use today (September 2026 snapshot): OpenAI's
 *  GPT-5.5 flagship + cheap Mini tier, Anthropic's Opus/Sonnet 4.6, and
 *  Google's Gemini 3 Pro/Flash. Prices drift — re-check before relying on a
 *  specific number; the UI labels every figure an estimate. */
const PRICE_TABLE: readonly { model: string; inputUsdPer1M: number }[] = [
  { model: 'GPT-5.5', inputUsdPer1M: 5.0 },
  { model: 'GPT-5 Mini', inputUsdPer1M: 0.25 },
  { model: 'Claude Opus 4.6', inputUsdPer1M: 5.0 },
  { model: 'Claude Sonnet 4.6', inputUsdPer1M: 3.0 },
  { model: 'Gemini 3 Pro', inputUsdPer1M: 2.0 },
  { model: 'Gemini 3 Flash', inputUsdPer1M: 0.25 },
];

const PREVIEW_LEN = 80;

function previewOf(m: Message): string {
  for (const p of m.parts) {
    if (p.kind === 'text' || p.kind === 'thinking') {
      const t = p.text.trim();
      if (t !== '') return t.length > PREVIEW_LEN ? `${t.slice(0, PREVIEW_LEN)}…` : t;
    }
    if (p.kind === 'code' || p.kind === 'artifact') {
      const t = p.body.trim();
      if (t !== '') return t.length > PREVIEW_LEN ? `${t.slice(0, PREVIEW_LEN)}…` : t;
    }
  }
  return '(no text)';
}

function partText(p: Message['parts'][number]): string {
  switch (p.kind) {
    case 'text':
      return p.text;
    case 'code':
      return p.body;
    case 'artifact':
      return p.body;
    case 'thinking':
      return p.text;
    case 'toolUse':
      return `${p.name}\n${p.input}\n${p.output}`;
    case 'math':
      return p.tex;
    case 'chart':
      return p.spec;
    case 'table':
      return [p.header.join(' '), ...p.rows.map((r) => r.join(' '))].join('\n');
    case 'searchSource':
      return `${p.title} ${p.url}`;
    case 'image':
      return p.alt;
  }
}

function partKind(p: Message['parts'][number]): keyof KindBreakdown {
  switch (p.kind) {
    case 'text':
    case 'math':
    case 'chart':
    case 'searchSource':
    case 'image':
    case 'table':
      return 'text';
    case 'code':
    case 'artifact':
      return 'code';
    case 'thinking':
      return 'thinking';
    case 'toolUse':
      return 'toolUse';
  }
}

export function analyzeConversation(c: Conversation): TokenReport {
  const roleAcc: { user: number; assistant: number } = { user: 0, assistant: 0 };
  const kindAcc: Record<keyof KindBreakdown, number> = { text: 0, code: 0, thinking: 0, toolUse: 0 };
  const perMessage: MessageTokens[] = [];
  let total = 0;

  for (const m of c.messages) {
    let tokens = 0;
    for (const p of m.parts) {
      const t = countTokens(partText(p));
      tokens += t;
      kindAcc[partKind(p)] += t;
    }
    roleAcc[m.role] += tokens;
    total += tokens;
    perMessage.push({ id: m.id, role: m.role, tokens, preview: previewOf(m) });
  }

  // Stable: heaviest first, ties broken by message order.
  const heaviest = [...perMessage].sort((a, b) => b.tokens - a.tokens).slice(0, 5);
  const estimatedCosts = PRICE_TABLE.map((row) => ({
    model: row.model,
    inputUsdPer1M: row.inputUsdPer1M,
    costUsd: (total / 1_000_000) * row.inputUsdPer1M,
  }));

  return { totalTokens: total, byRole: roleAcc, byKind: kindAcc, perMessage, heaviest, estimatedCosts };
}
