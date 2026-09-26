// 2.4 ZIP bundler (fflate). Lazy-loaded by callers via dynamic import; level tuned 1-3 for text.
import { strToU8, unzipSync, zipSync } from 'fflate';

import type { Conversation } from '../model.ts';
import { exportCsv } from './csv.ts';
import { exportJson } from './json.ts';
import { exportMarkdown } from './md.ts';
import { defaultExportOptions, type ExportOptions } from './options.ts';
import { exportText } from './txt.ts';

export interface ZipEntry {
  name: string;
  data: string | Uint8Array;
}

export interface ZipOptions {
  /** 1-3 per spec; 6 for better ratio when size matters more than speed. */
  level?: 1 | 2 | 3 | 6;
}

export function buildZip(entries: ZipEntry[], opts: ZipOptions = {}): Uint8Array {
  const files: Record<string, Uint8Array> = {};
  for (const e of entries) {
    if (Object.hasOwn(files, e.name)) throw new Error(`duplicate zip entry: ${e.name}`);
    files[e.name] = typeof e.data === 'string' ? strToU8(e.data) : e.data;
  }
  return zipSync(files, { level: opts.level ?? 2 });
}

export function readZip(bytes: Uint8Array): Record<string, Uint8Array> {
  return unzipSync(bytes);
}

/** One export per format + a manifest, for the "all formats" action. */
export function buildAllFormatsZip(c: Conversation, o: ExportOptions = defaultExportOptions): Uint8Array {
  const safe = c.title.replace(/[^\w-]+/g, '_').slice(0, 60) || 'conversation';
  return buildZip(
    [
      { name: `${safe}.md`, data: exportMarkdown(c, o) },
      { name: `${safe}.txt`, data: exportText(c, o) },
      { name: `${safe}.json`, data: exportJson(c, o) },
      { name: `${safe}.csv`, data: exportCsv(c, o) },
      { name: 'manifest.json', data: JSON.stringify({ id: c.id, title: c.title, source: c.source, exportedAt: new Date().toISOString() }) },
    ],
    { level: 2 },
  );
}
