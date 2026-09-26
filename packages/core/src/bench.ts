// Phase 0 baseline harness. Measures the fixture pipeline end to end.
// Per-phase section measurements (parse/exporters/IRS) are appended in Phases 1, 2 and 4
// and asserted against their phase budgets by tests.
import { performance } from 'node:perf_hooks';

import { exportCsv } from './export/csv.ts';
import { exportJson } from './export/json.ts';
import { defaultExportOptions } from './export/options.ts';
import { exportMarkdown } from './export/md.ts';
import { exportText } from './export/txt.ts';
import { buildAllFormatsZip, readZip } from './export/zip.ts';
import { runEngine } from './irs/engine.ts';
import { buildFixture, fixtureWordCount, type FixtureConversation } from './fixtures.ts';

function run(c: FixtureConversation): number {
  let chars = 0;
  for (const m of c.messages) {
    for (const p of m.parts) {
      if (p.kind === 'text') chars += p.text.length;
      else if (p.kind === 'code') chars += p.body.length;
    }
  }
  return chars;
}

function measureFixture(words: number): { words: number; genMs: number; walkMs: number; chars: number } {
  const t0 = performance.now();
  const c = buildFixture({ words, includeCode: true, includeTable: true, includeThinking: true, includeArtifacts: true });
  const t1 = performance.now();
  const chars = run(c);
  const t2 = performance.now();
  return { words: fixtureWordCount(c), genMs: t1 - t0, walkMs: t2 - t1, chars };
}

if (process.argv[1]?.endsWith('bench.ts')) {
  for (const k of [1_000, 10_000, 100_000]) {
    const r = measureFixture(k);
    console.log(
      `fixture ${String(r.words).padStart(7)} words | gen ${r.genMs.toFixed(1)} ms | walk ${r.walkMs.toFixed(1)} ms | ${r.chars} chars`,
    );
  }

  // Phase 2 exporter sections against the 100k fixture (budget: 300 ms each).
  const big = buildFixture({ words: 100_000, includeCode: true, includeTable: true, includeThinking: true, includeArtifacts: true });
  const conv = { ...big };
  const exporters = [
    ['md', exportMarkdown],
    ['txt', exportText],
    ['json', exportJson],
    ['csv', (c: typeof conv, o: typeof defaultExportOptions) => exportCsv(c, o).length],
  ] as const;
  for (const [name, fn] of exporters) {
    const t0 = performance.now();
    const out = fn(conv, defaultExportOptions);
    const ms = performance.now() - t0;
    const size = typeof out === 'string' ? out.length : out;
    const flag = ms > 300 ? ' !! OVER 300 ms' : '';
    console.log(`export ${name.padEnd(4)} ${ms.toFixed(1).padStart(7)} ms | ${String(size).padStart(9)} chars${flag}`);
  }

  // Phase 2.4 ZIP section: bundle all four formats + verify round-trip.
  const tz = performance.now();
  const zipBytes = buildAllFormatsZip(big, defaultExportOptions);
  const names = Object.keys(readZip(zipBytes)).length;
  const zipMs = performance.now() - tz;
  console.log(`zip all-formats ${zipMs.toFixed(1).padStart(5)} ms | ${String(zipBytes.length).padStart(9)} B | ${names} entries${zipMs > 300 ? ' !! OVER 300 ms' : ''}`);

  // Phase 4 IRS section: full compaction pipeline (budget: 3000 ms).
  const ti = performance.now();
  const run = runEngine(big);
  const irsMs = performance.now() - ti;
  const outTokens = run.fitted?.finalTokens ?? 0;
  console.log(`irs compact     ${irsMs.toFixed(1).padStart(5)} ms | in ${String(run.totalTokensIn).padStart(7)} tok | out ${String(outTokens).padStart(5)} tok${irsMs > 3_000 ? ' !! OVER 3000 ms' : ''}${outTokens >= 5_000 ? ' !! OVER 5000 tok' : ''}`);
}
