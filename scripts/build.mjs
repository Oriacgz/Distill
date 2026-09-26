// One esbuild call per target; emits a gzip size report and fails on budget overruns.
import { build } from 'esbuild';
import { gzipSync } from 'node:zlib';
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';

// Clean output first: stale hashed chunks from prior builds must never ship.
rmSync('dist', { recursive: true, force: true });

// Static extension assets (manifest, side-panel host page) ship verbatim alongside the bundles.
mkdirSync('dist', { recursive: true });
cpSync('packages/chrome/public', 'dist', { recursive: true });

const CHROME = 'packages/chrome/src';

/** @type {import('esbuild').BuildOptions[]} */
const targets = [
  {
    entryPoints: [`${CHROME}/content/content.ts`],
    outfile: 'dist/content.js',
    format: 'iife',
    target: ['chrome120'],
  },
  {
    entryPoints: [`${CHROME}/panel/panel.ts`],
    outdir: 'dist',
    // splitting emits dynamic imports (ZIP, PDF transport) as separate lazy chunks.
    splitting: true,
    format: 'esm',
    target: ['chrome120'],
  },
  {
    entryPoints: [`${CHROME}/background/service-worker.ts`],
    outfile: 'dist/service-worker.js',
    format: 'esm',
    target: ['chrome120'],
  },
  {
    entryPoints: [`${CHROME}/workers/irs.worker.ts`],
    outfile: 'dist/irs.worker.js',
    format: 'iife',
    target: ['chrome120'],
  },
];

/** Raw gzipped-byte budgets; sizes are reported against `gz`. */
const budgets = { 'dist/content.js': 30_720, 'dist/panel.js': 81_920 };
/** Caps by name prefix for hashed splitting chunks (zip/pdf/shared). */
const prefixCaps = { 'dist/chunk-': 120_000, 'dist/zip-': 60_000, 'dist/pdf-': 60_000 };

let failed = false;

for (const t of targets) {
  await build({ ...t, bundle: true, minify: true, treeShaking: true, sourcemap: false, logLevel: 'error' });
}

/** Raw gzipped-byte caps for lazy chunks; exceeded = lazy loading regressed.
 *  irs.worker carries js-tiktoken's o200k_base rank tables (spec section 2 accepted this
 *  size for client-side exact counting); it is only downloaded when the user compacts.
 *  The same applies to hashed dynamic chunks that import the encoder (analytics /
 *  instructions): they may weigh up to the IRS cap but must stay lazy — the main
 *  panel chunk's 80 KB budget is what actually guards non-lazy regressions. */
const lazyCaps = { 'dist/irs.worker.js': 3_000_000, 'dist/service-worker.js': 10_000 };
const IRS_CARRYING_CHUNK_CAP = 3_000_000;
const isIrsCarryingChunk = (path, gz) => gz > IRS_CARRYING_CHUNK_CAP * 0.5 && path.startsWith('dist/chunk-');

const rows = [];
for (const t of targets) {
  const outs = t.outdir !== undefined ? readdirSync(t.outdir).filter((f) => f.endsWith('.js')).map((f) => `dist/${f}`) : [t.outfile];
  for (const path of outs) {
    if (rows.some((r) => r.file === path)) continue;
    const raw = statSync(path).size;
    const gz = gzipSync(readFileSync(path)).length;
    const limit = budgets[path] ?? lazyCaps[path] ?? Object.entries(prefixCaps).find(([p]) => path.startsWith(p))?.[1];
    // An IRS-carrying hashed chunk is allowed up to the tiktoken cap; anything else over its cap fails.
    const over = limit !== undefined && gz > limit && !(isIrsCarryingChunk(path, gz) && gz <= IRS_CARRYING_CHUNK_CAP);
    if (over) failed = true;
    rows.push({ file: path, raw, gz, limit, ok: !over });
  }
}

const width = Math.max(...rows.map((r) => r.file.length));
for (const r of rows) {
  const note = r.limit === undefined ? '' : r.ok ? ` (ok vs ${r.limit} gz)` : ` !! OVER ${r.limit} gz`;
  console.log(`${r.file.padEnd(width)}  raw ${String(r.raw).padStart(7)} B   ${String(r.gz).padStart(6)} B gz${note}`);
}
if (failed) {
  console.error('\nbuild FAILED: a bundle exceeded its budget.');
  process.exit(1);
}
