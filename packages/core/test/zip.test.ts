import { strFromU8 } from 'fflate';
import { describe, expect, it } from 'vitest';

import { buildAllFormatsZip, buildZip, readZip, type ZipEntry } from '../src/export/zip.ts';
import type { Conversation } from '../src/model.ts';

const conv: Conversation = {
  id: 'z1',
  title: 'Zip/bundle: test?',
  source: 'chat',
  messages: [
    { id: 'u0', role: 'user', parts: [{ kind: 'text', text: 'hello zip' }] },
    { id: 'a0', role: 'assistant', parts: [{ kind: 'code', lang: 'ts', body: 'const y = 2;' }] },
  ],
};

describe('Phase 2.4 ZIP bundler', () => {
  it('round-trips string and binary entries', () => {
    const icon = new Uint8Array([1, 2, 3, 255, 0]);
    const entries: ZipEntry[] = [
      { name: 'a.md', data: '# hi' },
      { name: 'icon.png', data: icon },
    ];
    const zipped = buildZip(entries, { level: 2 });
    const unzipped = readZip(zipped);
    expect(strFromU8(unzipped['a.md'] as Uint8Array)).toBe('# hi');
    expect([...(unzipped['icon.png'] as Uint8Array)]).toEqual([...icon]);
  });

  it('rejects duplicate entries', () => {
    expect(() => buildZip([{ name: 'x', data: '1' }, { name: 'x', data: '2' }])).toThrow(/duplicate/);
  });

  it('bundles all four formats plus a manifest with a sanitized title', () => {
    const bytes = buildAllFormatsZip(conv);
    const names = Object.keys(readZip(bytes)).sort();
    expect(names).toEqual([
      'Zip_bundle_test_.csv',
      'Zip_bundle_test_.json',
      'Zip_bundle_test_.md',
      'Zip_bundle_test_.txt',
      'manifest.json',
    ]);
    const manifest = JSON.parse(strFromU8(readZip(bytes)['manifest.json'] as Uint8Array)) as { source: string };
    expect(manifest.source).toBe('chat');
  });
});
