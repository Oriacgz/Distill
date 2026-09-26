import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const manifest = JSON.parse(readFileSync(new URL('../public/manifest.json', import.meta.url), 'utf8')) as {
  manifest_version: number;
  permissions: string[];
  host_permissions: string[];
  content_scripts: { matches: string[]; js: string[] }[];
  side_panel: { default_path: string };
  background: { service_worker: string; type: string };
};

describe('Phase 0 Chrome skeleton manifest', () => {
  it('is MV3 with the minimal permission set', () => {
    expect(manifest.manifest_version).toBe(3);
    expect(manifest.permissions).toEqual(['sidePanel', 'storage']);
    expect(manifest.host_permissions).toEqual([
      'https://claude.ai/*',
      'https://chatgpt.com/*',
      'https://chat.openai.com/*',
      'https://gemini.google.com/*',
      'https://copilot.microsoft.com/*',
    ]);
  });

  it('wires the side panel and content scripts for all four supported hosts', () => {
    expect(manifest.side_panel.default_path).toBe('panel.html');
    expect(manifest.background).toEqual({ service_worker: 'service-worker.js', type: 'module' });
    expect(manifest.content_scripts).toEqual([
      { matches: ['https://claude.ai/*'], js: ['content.js'], run_at: 'document_idle' },
      { matches: ['https://chatgpt.com/*', 'https://chat.openai.com/*'], js: ['content.js'], run_at: 'document_idle' },
      { matches: ['https://gemini.google.com/*'], js: ['content.js'], run_at: 'document_idle' },
      { matches: ['https://copilot.microsoft.com/*'], js: ['content.js'], run_at: 'document_idle' },
    ]);
  });
});
