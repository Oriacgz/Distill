import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const dist = (f: string): string => readFileSync(`dist/${f}`, 'utf8');

const allJs = (): string[] => (existsSync('dist') ? readdirSync('dist').filter((f) => f.endsWith('.js')) : []);

describe('Phase 5.2 security and privacy audit', () => {
  it('contains no eval, new Function, or remote code loading in any bundle', () => {
    for (const b of allJs()) {
      const src = dist(b);
      expect(src.includes('eval('), `${b}: eval(`).toBe(false);
      expect(src.includes('new Function'), `${b}: new Function`).toBe(false);
      expect(/document\.write/.test(src), `${b}: document.write`).toBe(false);
      expect(/import\s*\(\s*['"`]https?:/.test(src), `${b}: remote dynamic import`).toBe(false);
      expect(/script\.src\s*=\s*['"`]https?:/.test(src), `${b}: remote script injection`).toBe(false);
    }
  });

  it('network primitives appear ONLY in the lazy PDF chunk', () => {
    const netish = /\bfetch\b|XMLHttpRequest|WebSocket|EventSource/;
    let sawPdfChunk = false;
    for (const b of allJs()) {
      const hasNet = netish.test(dist(b));
      if (b.startsWith('pdf-')) {
        sawPdfChunk = sawPdfChunk || hasNet;
        continue;
      }
      expect(hasNet, `${b} must not contain network calls`).toBe(false);
    }
    expect(sawPdfChunk, 'a pdf-*.js chunk carrying the transport must exist').toBe(true);
  });

  it('panel.html loads only local scripts and styles', () => {
    const html = dist('panel.html');
    expect(/src="https?:/.test(html)).toBe(false);
    expect(/href="https?:/.test(html)).toBe(false);
    expect(html).toContain('panel.js');
  });

  it('manifest enforces strict CSP and minimal permissions', () => {
    const m = JSON.parse(dist('manifest.json')) as {
      permissions: string[];
      content_security_policy: { extension_pages: string };
    };
    expect(m.permissions.sort()).toEqual(['sidePanel', 'storage']);
    expect(m.content_security_policy.extension_pages).toContain("script-src 'self'");
    expect(m.content_security_policy.extension_pages).not.toContain('unsafe-inline');
  });
});
