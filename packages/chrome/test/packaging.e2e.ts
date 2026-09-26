import { existsSync, readFileSync, statSync } from 'node:fs';
import { expect, test } from '@playwright/test';

interface Manifest {
  background: { service_worker: string };
  side_panel: { default_path: string };
  content_scripts: { js: string[] }[];
}

// Packaging smoke test: every file the manifest references must exist in the build output.
test('dist contains every manifest-referenced asset, non-empty', () => {
  const manifest = JSON.parse(readFileSync('dist/manifest.json', 'utf8')) as Manifest;
  const referenced = [
    manifest.background.service_worker,
    manifest.side_panel.default_path,
    ...manifest.content_scripts.flatMap((cs) => cs.js),
  ];
  expect([...new Set(referenced)].sort()).toEqual(['content.js', 'panel.html', 'service-worker.js']);
  for (const file of [...new Set(referenced)]) {
    const path = `dist/${file}`;
    expect(existsSync(path), path).toBe(true);
    expect(statSync(path).size, path).toBeGreaterThan(0);
  }
});
