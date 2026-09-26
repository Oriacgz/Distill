import { describe, expect, it } from 'vitest';

import { fitBudgetAndSynthesize } from '../src/irs/budget.ts';
import type { CompiledStateGraph } from '../src/model.ts';

function graphWith(decisions: string[], requirements: string[]): CompiledStateGraph {
  return {
    constraints: new Map([['RULE_1', 'The API must have rate limiting.']]),
    decisions: decisions.map((d, i) => ({ id: `d${i}`, kind: 'decision' as const, statement: d, score: 10 - i, turnIndex: i })),
    codeAssets: new Map([
      ['commented.ts', { filename: 'commented.ts', lang: 'ts', codeBody: '// secret comment\nfunction auth() { return true; }' }],
    ]),
    requirements: requirements.map((r, i) => ({ id: `r${i}`, kind: 'requirement' as const, statement: r, score: 10 - i, turnIndex: i })),
  };
}

describe('Phase B4: structured trim tracking', () => {
  it('reports requirements dropped under pressure with their statements', () => {
    const reqs = Array.from({ length: 30 }, (_, i) => `Requirement number ${i} needs handling. ` + 'detail '.repeat(20));
    const g = graphWith(['Use event sourcing.'], reqs);
    const res = fitBudgetAndSynthesize(g, { budgetTokens: 150, jaccardThreshold: 0.6 });
    const dropped = res.trimmedItems.filter((t) => t.kind === 'requirement');
    expect(dropped.length).toBeGreaterThan(0);
    for (const d of dropped) expect(d.strategy).toBe(3);
    // Every dropped statement must genuinely be absent from the final XML
    for (const d of dropped.slice(0, 3)) expect(res.xml).not.toContain(d.statement.slice(0, 30));
  });

  it('reports decisions dropped with their statements at strategy 4', () => {
    const g = graphWith(
      ['Decision alpha about caching. ' + 'context '.repeat(30), 'Decision beta about queues. ' + 'context '.repeat(30)],
      [],
    );
    const res = fitBudgetAndSynthesize(g, { budgetTokens: 60, jaccardThreshold: 0.6 });
    const dropped = res.trimmedItems.filter((t) => t.kind === 'decision');
    expect(dropped.length).toBeGreaterThan(0);
    for (const d of dropped) expect(d.strategy).toBe(4);
    expect(res.xml).not.toContain('Decision alpha');
  });

  it('reports code comment stripping per file', () => {
    const g = graphWith([], []);
    const res = fitBudgetAndSynthesize(g, { budgetTokens: 30, jaccardThreshold: 0.6 });
    const comments = res.trimmedItems.filter((t) => t.kind === 'comment');
    expect(comments).toContainEqual({ kind: 'comment', statement: 'commented.ts', strategy: 2 });
    expect(res.xml).not.toContain('secret comment');
    expect(res.xml).toContain('function auth');
  });

  it('reports elaboration truncation when requirements get cut to first sentence', () => {
    const g = graphWith([], ['First part stays. Second part should go. ' + 'more '.repeat(10)]);
    const res = fitBudgetAndSynthesize(g, { budgetTokens: 80, jaccardThreshold: 0.6 });
    const elabs = res.trimmedItems.filter((t) => t.kind === 'elaboration');
    expect(elabs.length).toBe(1);
    expect(elabs[0]?.statement).toBe('First part stays');
  });
});
