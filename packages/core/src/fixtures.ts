export interface FixtureOptions {
  words: number;
  turns?: number;
  includeCode?: boolean;
  includeTable?: boolean;
  includeThinking?: boolean;
  includeArtifacts?: boolean;
}

export interface Turn {
  id: `m${number}`;
  role: 'user' | 'assistant';
  parts: Part[];
}

export interface FixtureConversation {
  id: string;
  title: string;
  source: 'chat';
  messages: Turn[];
}

import type { Part } from './model.ts';

const WORDS: readonly string[] = [
  'performance', 'budget', 'semantic', 'chunker', 'token', 'window', 'stride', 'constraint',
  'export', 'compression', 'pipeline', 'artifact', 'latency', 'worker', 'stream', 'memory',
  'skeleton', 'dispatch', 'pruning', 'timestamp',
];

function wordAt(i: number): string {
  return WORDS[i % WORDS.length] ?? 'word';
}

function sentenceFrom(seed: number): string {
  const count = 8 + (seed % 9);
  const parts: string[] = [];
  for (let i = 0; i < count; i++) parts.push(wordAt(seed + i * 3));
  const s = parts.join(' ');
  return s.charAt(0).toUpperCase() + s.slice(1) + (seed % 5 === 0 ? '.' : ' should produce a stable output.');
}

function codeBody(seed: number): string {
  const a = wordAt(seed);
  const b = wordAt(seed + 4);
  return `// ${a}-module\nexport function ${a}_${b}(n: number): number {\n  let acc = 0;\n  for (let i = 0; i < n; i++) acc += i * ${seed % 7};\n  return acc;\n}`;
}

export function buildFixture(opts: FixtureOptions): FixtureConversation {
  const turns = opts.turns ?? Math.max(4, Math.ceil(opts.words / 60));
  const turnsWithCode = Math.max(1, Math.floor(turns / 8));
  const codeWords = opts.includeCode === false ? 0 : Math.floor(turnsWithCode * 55);
  const perTurn = Math.max(12, Math.ceil((opts.words - codeWords) / turns));
  const messages: Turn[] = [];
  let emitted = 0;
  let seed = 0;
  for (let t = 0; t < turns; t++) {
    const role: 'user' | 'assistant' = t % 2 === 0 ? 'user' : 'assistant';
    const parts: Part[] = [];
    const remaining = opts.words - emitted;
    if (remaining <= 0) break;
    const take = Math.min(perTurn, remaining);
    const ss: string[] = [];
    let taken = 0;
    for (let s = 0; taken < take; s++) {
      ss.push(sentenceFrom(seed + s));
      taken += 8 + ((seed + s) % 9) + ((seed + s) % 5 === 0 ? 0 : 5);
    }
    parts.push({ kind: 'text', text: ss.join(' ') });
    emitted += taken;
    const isCodeTurn = opts.includeCode !== false && t > 0 && t % 8 === 0 && remaining > 60;
    if (isCodeTurn) {
      parts.push({ kind: 'code', lang: 'ts', body: codeBody(seed) });
      emitted += 55;
      seed += 5;
    }
    if (opts.includeTable === true && t === 4) {
      parts.push({
        kind: 'table',
        header: ['name', 'value'],
        rows: [
          ['alpha', '1'],
          ['beta', '2'],
        ],
      });
    }
    if (opts.includeThinking === true && role === 'assistant' && t % 4 === 3) {
      parts.push({ kind: 'thinking', text: `${sentenceFrom(seed + 7)} ${sentenceFrom(seed + 8)}` });
    }
    if (opts.includeArtifacts === true && t === 6) {
      parts.push({ kind: 'artifact', id: 'a1', title: 'main.ts', mime: 'application/vnd.ant.code', body: codeBody(seed + 2) });
      emitted += 55;
    }
    messages.push({ id: `m${t}`, role, parts });
    seed += 31;
  }
  return { id: 'fixture', title: 'Fixture conversation', source: 'chat', messages };
}

export function fixtureWordCount(c: FixtureConversation): number {
  let n = 0;
  for (const m of c.messages) {
    for (const p of m.parts) {
      if (p.kind === 'text') n += p.text.split(/\s+/).length;
      else if (p.kind === 'code') n += p.body.split(/\s+/).length;
      else if (p.kind === 'artifact') n += p.body.split(/\s+/).length;
    }
}
  return n;
}
