import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Window } from 'happy-dom';
import { describe, expect, it } from 'vitest';

import { detectSource } from '../src/content/detect.ts';
import { isEmptyConversation, parseConversation } from '../src/content/dom.ts';

function dom(name: string): Document {
  const w = new Window();
  w.document.write(readFileSync(join(process.cwd(), 'packages', 'chrome', 'test', 'fixtures', `${name}.html`), 'utf8'));
  return w.document as unknown as Document;
}

/** Mirrors the content script's error decision for a loaded page. */
function outcome(name: string, url: string): { ok: boolean; drift: boolean } {
  const doc = dom(name);
  const source = detectSource(new URL(url), doc);
  if (source === 'unknown') return { ok: false, drift: false };
  const c = parseConversation(doc, source, 't', 't');
  if (isEmptyConversation(c)) return { ok: false, drift: true };
  return { ok: true, drift: false };
}

describe('Phase 5.3 robustness fixture matrix', () => {
  it('healthy fixtures parse for every source', () => {
    expect(outcome('chat', 'https://claude.ai/chat/1').ok).toBe(true);
    expect(outcome('shared', 'https://claude.ai/share/1').ok).toBe(true);
    expect(outcome('cowork', 'https://claude.ai/chat/1').ok).toBe(true);
    // project pages report files, not messages — exercised in adapters.test.ts
  });

  it('a recognized shell with no parseable messages reports selector drift', () => {
    const o = outcome('drift', 'https://claude.ai/chat/1');
    expect(o.ok).toBe(false);
    expect(o.drift).toBe(true);
  });

  it('a blank page reports unknown, not drift', () => {
    const o = outcome('blank', 'https://claude.ai/chat/1');
    expect(o.ok).toBe(false);
    expect(o.drift).toBe(false);
  });
});
