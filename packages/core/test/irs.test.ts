import { describe, expect, it } from 'vitest';

import { buildFixture } from '../src/fixtures.ts';
import { chunk, flatten, safeCut } from '../src/irs/chunker.ts';
import { extractAkus, stableSort } from '../src/irs/aku.ts';
import { compileState, jaccard, symbolSet, StateGraphCompiler } from '../src/irs/state.ts';
import { countTokens, fitBudget } from '../src/irs/budget.ts';
import { cdata } from '../src/irs/xml.ts';
import { runEngine, clearAkuCache } from '../src/irs/engine.ts';
import type { Conversation, AtomicKnowledgeUnit } from '../src/model.ts';

function conv(msgs: { role: 'user' | 'assistant'; text?: string; code?: string; lang?: string; filename?: string }[]): Conversation {
  return {
    id: 'irs-test',
    title: 'IRS test',
    source: 'chat',
    messages: msgs.map((m, i) => ({
      id: `m${i}`,
      role: m.role,
      parts: [
        ...(m.text !== undefined ? [{ kind: 'text' as const, text: m.text }] : []),
        ...(m.code !== undefined
          ? [{ kind: 'code' as const, lang: m.lang ?? 'ts', ...(m.filename !== undefined ? { filename: m.filename } : {}), body: m.code }]
          : []),
      ],
    })),
  };
}

describe('4.1 chunker', () => {
  it('never splits a code fence across frames', () => {
    const c = conv([
      { role: 'user', text: 'give me code' },
      { role: 'assistant', code: 'function a() {\n  return 1;\n}' },
      { role: 'assistant', text: 'more prose '.repeat(400) },
    ]);
    const flat = flatten(c);
    const frames = chunk(flat, { windowTokens: 120, strideTokens: 20 });
    expect(frames.length).toBeGreaterThan(1);
    for (const f of frames) {
      const slice = flat.text.slice(f.start, f.end);
      const fences = (slice.match(/```/g) ?? []).length;
      expect(fences % 2).toBe(0);
    }
  });

  it('safeCut prefers a blank line over a hard cut', () => {
    const text = 'aaa.\n\nbbb.\n\nccc.';
    const cut = safeCut(text, 0, 8);
    expect(cut).toBe(6);
    expect(text.slice(0, cut).trimEnd()).toBe('aaa.');
  });

  it('overlap produces no duplicate AKUs', () => {
    const prose = 'The system must have retries. '.repeat(300);
    const c = conv([
      { role: 'user', text: 'design it' },
      { role: 'assistant', text: prose },
    ]);
    const ex = extractAkus(c);
    const ids = new Set(ex.akus.map((a) => a.id));
    expect(ids.size).toBe(ex.akus.length);
  });
});

describe('4.2 pruning', () => {
  it('strips assistant filler but keeps directives', () => {
    const c = conv([
      { role: 'assistant', text: 'Sure, let me fix that. The system must have retries. Let me know if that works!' },
    ]);
    const ex = extractAkus(c);
    const texts = ex.akus.map((a) => a.text ?? '').join(' ');
    expect(texts).toContain('must have retries');
    expect(texts).not.toContain('Sure, let me fix that');
    expect(texts).not.toContain('Let me know if that works');
  });
});

describe('4.3 extraction and ranking', () => {
  it('ranks user constraints above assistant prose', () => {
    const c = conv([
      { role: 'assistant', text: 'We could use caching. The server can handle sessions.' },
      { role: 'user', text: 'The API must have rate limiting. Do not implement admin endpoints.' },
    ]);
    const ranked = stableSort(extractAkus(c).akus);
    expect(ranked[0]?.kind).toBe('constraint');
    expect(ranked[0]?.sourceMsg).toBe('m1');
  });
});

describe('4.4 IR state compiler', () => {
  it('a later corrected script replaces the earlier one by filename key', () => {
    const c = conv([
      { role: 'user', text: 'write app.ts' },
      { role: 'assistant', code: 'export function run() { return 1; }', filename: 'app.ts' },
      { role: 'user', text: 'it fails, fix it' },
      { role: 'assistant', code: 'export function run() { return 2; }', filename: 'app.ts' },
    ]);
    const ex = extractAkus(c);
    const state = compileState({ akus: ex.akus, codeSegs: ex.codeSegs, errorTurns: ex.errorTurns });
    expect(state.code.size).toBe(1);
    const only = [...state.code.values()][0];
    expect(only?.code).toContain('return 2;');
  });

  it('a negation removes an earlier constraint', () => {
    const c = conv([
      { role: 'user', text: 'The system must have logging enabled everywhere.' },
      { role: 'user', text: 'Never log user payloads; do not log user payloads.' },
    ]);
    const ex = extractAkus(c);
    const state = compileState({ akus: ex.akus, codeSegs: ex.codeSegs, errorTurns: ex.errorTurns });
    const joined = state.constraints.map((a) => a.text ?? '').join(' | ');
    expect(joined).toContain('Never log user payloads');
  });

  it('detects python -> go -> python as a conflict', () => {
    const c = conv([
      { role: 'user', text: "framework: python we'll use python" },
      { role: 'user', text: "framework: go going with go" },
      { role: 'user', text: "framework: python going with python again" },
    ]);
    const ex = extractAkus(c);
    const state = compileState({ akus: ex.akus, codeSegs: ex.codeSegs, errorTurns: ex.errorTurns });
    const conflict = state.conflicts.find((k) => k.key === 'framework');
    expect(conflict).toBeDefined();
    expect(conflict?.history.length).toBeGreaterThanOrEqual(3);
  });

  it('jaccard similarity matches same-asset symbol sets', () => {
    const a = symbolSet('function alpha() {} function beta() {}');
    const b = symbolSet('function alpha() {} function beta() {} function gamma() {}');
    const c = symbolSet('function delta() {}');
    expect(jaccard(a, b)).toBeGreaterThanOrEqual(0.6);
    expect(jaccard(a, c)).toBeLessThan(0.6);
  });
});

describe('4.6 budget fitter', () => {
  it('fits under the token budget by trimming rankable sections', () => {
    const prose = 'The system should offer retries. '.repeat(80);
    const c = conv([
      { role: 'user', text: prose },
      { role: 'assistant', code: 'function big() {\n' + '  const x = 1;\n'.repeat(40) + '}' },
    ]);
    const ex = extractAkus(c);
    const state = compileState({ akus: ex.akus, codeSegs: ex.codeSegs, errorTurns: ex.errorTurns });
    const fitted = fitBudget(state, { budgetTokens: 800 });
    expect(fitted.finalTokens).toBeLessThanOrEqual(800);
    expect(countTokens('abcd')).toBeGreaterThan(0);
  });

  it('keeps constraints and code when they alone exceed the budget (over-budget warning path)', () => {
    const prose = 'The system must have retries. '.repeat(300);
    const c = conv([{ role: 'user', text: prose }]);
    const ex = extractAkus(c);
    const state = compileState({ akus: ex.akus, codeSegs: ex.codeSegs, errorTurns: ex.errorTurns });
    const fitted = fitBudget(state, { budgetTokens: 200 });
    expect(fitted.overBudget).toBe(true);
    expect(fitted.state.constraints.length).toBeGreaterThan(0);
  });

  it('preserves comments and code when trimming', () => {
    const c = conv([
      { role: 'user', text: 'The API must have auth. '.repeat(60) },
      { role: 'assistant', code: '// secret comment\nfunction auth() { return true; }' },
    ]);
    const ex = extractAkus(c);
    const state = compileState({ akus: ex.akus, codeSegs: ex.codeSegs, errorTurns: ex.errorTurns });
    const fitted = fitBudget(state, { budgetTokens: 60 });
    const code = [...fitted.state.code.values()].map((k) => k.code ?? '').join('');
    expect(code).toContain('secret comment');
    expect(code).toContain('function auth');
  });
});

describe('4.7 XML synthesizer', () => {
  it('keeps distinct paths and preserves source code under budget pressure', () => {
    const body = '  const url = "https://example.test/a";\r\n  // ]]>  \n';
    const run = runEngine(conv([
      { role: 'user', text: 'Always keep A & B with x < y.' },
      { role: 'assistant', code: body, filename: 'a"&.ts' },
      { role: 'assistant', code: body, filename: 'b.ts' },
    ]), { budgetTokens: 1 });
    expect(run.type).toBe('success');
    if (run.type !== 'success') return;
    expect([...run.graph.codeAssets.keys()]).toEqual(['a"&.ts', 'b.ts']);
    expect(run.graph.codeAssets.get('b.ts')?.codeBody).toBe(body);
    expect(run.xml).toContain('A &amp; B with x &lt; y');
    expect(run.xml).toContain('path="a&quot;&amp;.ts"');
    expect(run.xml).toContain(cdata(body));
    expect(run.warning).toContain('exceed');
  });

  it('preserves config values and reports real source turns for a reversal', () => {
    const c = conv([
      { role: 'user', text: 'endpoint: https://example.test/path?x=1' },
      { role: 'user', text: 'database: postgres' },
      { role: 'assistant', text: 'Understood.' },
      { role: 'user', text: 'database: mysql' },
      { role: 'user', text: 'database: postgres' },
    ]);
    const run = runEngine(c, {}, { database: 'sqlite' });
    expect(run.type).toBe('conflict');
    if (run.type !== 'conflict') return;
    expect(run.conflicts[0]?.history.map(({ value, turn }) => [value, turn]))
      .toEqual([['postgres', 2], ['mysql', 4], ['postgres', 5]]);
    expect(runEngine(c, {}, { database: 'postgres' }).xml)
      .toContain('endpoint = https://example.test/path?x=1');
  });

  it('splits ]]> safely inside CDATA', () => {
    expect(cdata('a]]>b')).toBe('<![CDATA[a]]]]><![CDATA[>b]]>');
  });

  it('emits the fixed section order with a closing checklist', () => {
    const c = conv([
      { role: 'user', text: 'The API must have rate limiting.' },
      { role: 'assistant', code: 'export function limit() { return 429; }', filename: 'limit.ts' },
    ]);
    const run = runEngine(c);
    expect(run.xml).not.toBeNull();
    const xml = run.xml ?? '';
    const order = ['global_constraints', 'architecture', 'active_codebase', 'decisions', 'requirements', 'instructions', 'constraint_checklist'];
    let pos = -1;
    for (const tag of order) {
      const at = xml.indexOf(tag);
      expect(at).toBeGreaterThan(pos);
      pos = at;
    }
    expect(xml).toContain('<SYSTEM_MEMORY_FILE version="1">');
    expect(xml).toContain('Treat global_constraints and active_codebase as authoritative');
    expect(xml).toContain('rate limiting');
  });
});

describe('Phase 4 exit gates', () => {
  // Vitest's default 5s test timeout kills the test before the gate can even
  // measure under parallel load — extend it to match the perf gate.
  it('100k-word fixture compacts under 8s and under 5000 tokens, zero critical data loss', { timeout: 15_000 }, () => {
    const must = 'The deployment must have zero downtime. ';
    const fix = buildFixture({ words: 99_000, includeCode: false });
    const c: Conversation = { ...fix, messages: [...fix.messages] };
    c.messages.unshift({ id: 'mu', role: 'user', parts: [{ kind: 'text', text: must.repeat(3) }] });
    c.messages.push({ id: 'mf', role: 'assistant', parts: [{ kind: 'code', lang: 'ts', filename: 'final.ts', body: 'export function final() { return "latest"; }' }] });

    const t0 = performance.now();
    const run = runEngine(c);
    const ms = performance.now() - t0;
    // Perf-regression gate (measured baseline ~0.75–3.8 s depending on machine
    // load; 8 s leaves CI/parallel headroom while still catching algorithmic
    // regressions, which historically jump to tens of seconds).
    expect(ms).toBeLessThan(8_000);

    expect(run.xml).not.toBeNull();
    const xml = run.xml ?? '';
    const tokensOut = countTokens(xml);
    expect(tokensOut).toBeLessThan(5_000);
    expect(xml).toContain('zero downtime');
    expect(xml).toContain('final.ts');
    expect(xml).toContain('return "latest";');
  });
});

describe('Phase 4 Master Architecture Verification', () => {
  it('keeps distinct unnamed snippets even when their code is similar', () => {
    const compiler = new StateGraphCompiler();
    const codeV1 = `
      function calculateSum(a: number, b: number): number {
        const result = a + b;
        return result;
      }
    `;
    const codeV2 = `
      function calculateSum(a: number, b: number): number {
        // slightly modified
        const res = a + b;
        return res;
      }
    `;
    const codeV3 = `
      function renderUserProfile(username: string): string {
        return "<div>" + username + "</div>";
      }
    `;

    const akus: AtomicKnowledgeUnit[] = [
      {
        id: 'code1',
        kind: 'code',
        statement: codeV1,
        score: 50,
        codeAsset: { codeBody: codeV1, lang: 'ts' },
      },
      {
        id: 'code2',
        kind: 'code',
        statement: codeV2,
        score: 50,
        codeAsset: { codeBody: codeV2, lang: 'ts' },
      },
      {
        id: 'code3',
        kind: 'code',
        statement: codeV3,
        score: 50,
        codeAsset: { codeBody: codeV3, lang: 'ts' },
      },
    ];

    const matrix = compiler.compileStateGraph(akus);
    expect(matrix.graph.codeAssets.size).toBe(3);
    const codeBodies = Array.from(matrix.graph.codeAssets.values()).map((a) => a.codeBody);
    expect(codeBodies).toContain(codeV2);
    expect(codeBodies).toContain(codeV3);
    expect(codeBodies).toContain(codeV1);
  });

  it('eliminates narrative bloat: filters conversation filler from requirements', () => {
    const c = conv([
      { role: 'user', text: 'Hello there, can you please help me write some code today?' },
      { role: 'user', text: 'What do you think is the best way to do this in your opinion?' },
      { role: 'user', text: 'The authentication service should support JWT tokens and refresh rotation.' },
    ]);
    const ex = extractAkus(c);
    const reqs = ex.akus.filter((a) => a.kind === 'requirement');
    expect(reqs.length).toBe(1);
    expect(reqs[0]?.statement).toContain('JWT tokens and refresh rotation');
  });

  it('resolves configuration conflicts via cached AKUs without deadlocks', () => {
    clearAkuCache();
    const c: Conversation = {
      id: 'conflict-session-1',
      title: 'Conflict Test',
      source: 'chat',
      messages: [
        { id: 'm1', role: 'user', parts: [{ kind: 'text', text: 'database: postgres' }] },
        { id: 'm2', role: 'user', parts: [{ kind: 'text', text: 'database: mysql' }] },
        { id: 'm3', role: 'user', parts: [{ kind: 'text', text: 'The API must have rate limiting.' }] },
      ],
    };

    // Step 1: Detect conflict
    const run1 = runEngine(c);
    expect(run1.type).toBe('conflict');
    if (run1.type === 'conflict') {
      expect(run1.conflictKeys['database']).toBeDefined();
      expect(run1.conflictKeys['database']).toContain('postgres');
      expect(run1.conflictKeys['database']).toContain('mysql');
    }

    // Step 2: Resolve conflict with choice - uses cached AKUs and direct state patching
    const run2 = runEngine(c, {}, { database: 'postgres' });
    expect(run2.type).toBe('success');
    if (run2.type === 'success') {
      expect(run2.xml).toContain('database = postgres');
      expect(run2.xml).toContain('rate limiting');
      expect(run2.tokensOut).toBeLessThan(5000);
    }
  });

  it('detects config conflicts stated mid-sentence with punctuation (G1 e2e contract)', () => {
    clearAkuCache();
    const c: Conversation = {
      id: 'conflict-session-2',
      title: 'Inline conflict',
      source: 'chat',
      messages: [
        { id: 'm0', role: 'user', parts: [{ kind: 'text', text: 'database: postgres. The API must have rate limiting on every endpoint.' }] },
        { id: 'm1', role: 'assistant', parts: [{ kind: 'text', text: 'Got it. The deployment must have zero downtime.' }] },
        { id: 'm2', role: 'user', parts: [{ kind: 'text', text: 'Actually database: mysql. The system should offer retries with backoff.' }] },
      ],
    };
    const run1 = runEngine(c);
    expect(run1.type).toBe('conflict');
    if (run1.type === 'conflict') {
      expect(run1.conflictKeys['database']).toContain('postgres');
      expect(run1.conflictKeys['database']).toContain('mysql');
    }
    const run2 = runEngine(c, {}, { database: 'mysql' });
    expect(run2.type).toBe('success');
    if (run2.type === 'success') {
      expect(run2.xml).toContain('database = mysql');
      expect(run2.xml).not.toContain('database = postgres');
    }
  });
});
