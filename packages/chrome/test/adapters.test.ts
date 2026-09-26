import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Window } from 'happy-dom';
import { describe, expect, it } from 'vitest';

import { detectSource } from '../src/content/detect.ts';
import { parseConversation, parseProjectFiles } from '../src/content/dom.ts';
import { parseChatgpt } from '../src/content/chatgpt.ts';
import type { SourceKind } from '../src/protocol.ts';

function fixturePath(name: string): string {
  return join(process.cwd(), 'packages', 'chrome', 'test', 'fixtures', `${name}.html`);
}

function dom(name: string): Document {
  const w = new Window();
  w.document.write(readFileSync(fixturePath(name), 'utf8'));
  return w.document as unknown as Document;
}

function conv(name: string, source: SourceKind = 'chat') {
  const doc = dom(name);
  return parseConversation(doc, source, 'test', name);
}

describe('Phase 1 adapters against saved fixtures', () => {
  it('detects the source kind from URL and page shell', () => {
    const doc = dom('chat');
    expect(detectSource(new URL('https://claude.ai/share/abc'), doc)).toBe('shared');
    expect(detectSource(new URL('https://claude.ai/chat/abc'), doc)).toBe('chat');
    expect(detectSource(new URL('https://claude.ai/chat/abc'), dom('project'))).toBe('project');
    expect(detectSource(new URL('https://claude.ai/chat/abc'), dom('cowork'))).toBe('cowork');
    expect(detectSource(new URL('https://claude.ai/chat/abc'), dom('shared'))).toBe('chat');
  });

  it('parses the chat fixture into interleaved messages with typed parts', () => {
    const c = conv('chat');
    expect(c.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant']);

    const a1 = c.messages[1]?.parts ?? [];
    expect(a1[0]).toEqual({ kind: 'text', text: 'Sure — the bug is in the retry loop.' });
    expect(a1[1]).toMatchObject({ kind: 'code', lang: 'ts' });
    expect((a1[1] as { body: string }).body).toContain('export function retry');
    expect(a1[2]).toMatchObject({ kind: 'thinking' });

    const a2 = c.messages[3]?.parts ?? [];
    const table = a2.find((p) => p.kind === 'table');
    expect(table).toMatchObject({ kind: 'table', header: ['option', 'cost'] });
    expect(a2.some((p) => p.kind === 'searchSource' && p.url === 'https://example.com/docs')).toBe(true);
  });

  it('parses the shared fixture with the same parser', () => {
    const c = conv('shared', 'shared');
    expect(c.source).toBe('shared');
    expect(c.messages).toHaveLength(2);
    expect(c.messages[1]?.parts[0]).toEqual({ kind: 'text', text: 'It is 4.' });
  });

  it('maps cowork agent steps to toolUse parts', () => {
    const c = conv('cowork');
    const parts = c.messages[1]?.parts ?? [];
    const step = parts.find((p) => p.kind === 'toolUse');
    expect(step).toMatchObject({ kind: 'toolUse', name: 'run_tests', input: 'npm test', output: '3 passed' });
    expect(parts.some((p) => p.kind === 'text' && p.text === 'All tests pass now.')).toBe(true);
  });

  it('parses project files from the project fixture', () => {
    const files = parseProjectFiles(dom('project'));
    expect(files).toEqual([
      { path: 'README.md', mime: 'text/plain', content: '# Project readme' },
      { path: 'src/main.ts', mime: 'text/plain', content: 'export const x = 1;' },
    ]);
  });

  it('extracts createdAt from a dated page shell (1.5)', async () => {
    const { extractCreatedAt } = await import('../src/content/dom.ts');
    const w = new Window();
    w.document.write(
      '<!doctype html><html><head><meta property="article:published_time" content="2026-09-20T10:30:00Z"></head><body><main></main></body></html>',
    );
    const doc = w.document as unknown as ParentNode;
    expect(extractCreatedAt(doc)).toBe('2026-09-20T10:30:00.000Z');
    // No date elements → undefined, never a guessed value.
    expect(extractCreatedAt(dom('chat'))).toBeUndefined();
  });

  it('all four adapters attach createdAt when the page carries a date (1.5)', async () => {
    const { parseChatgpt } = await import('../src/content/chatgpt.ts');
    const { parseGemini } = await import('../src/content/gemini.ts');
    const { parseCopilot } = await import('../src/content/copilot.ts');
    const w = new Window();
    w.document.write(
      '<!doctype html><html><head><meta property="article:published_time" content="2026-09-20T10:30:00Z"></head><body><main></main></body></html>',
    );
    const doc = w.document as unknown as ParentNode;
    expect(parseConversation(doc, 'chat', 't', 'T').createdAt).toBe('2026-09-20T10:30:00.000Z');
    expect(parseChatgpt(doc, 't', 'T').createdAt).toBe('2026-09-20T10:30:00.000Z');
    expect(parseGemini(doc, 't', 'T').createdAt).toBe('2026-09-20T10:30:00.000Z');
    expect(parseCopilot(doc, 't', 'T').createdAt).toBe('2026-09-20T10:30:00.000Z');
  });

  it('threads ParseContext.url into every adapter and per-message time via ctx (2.6)', async () => {
    const { parseChatgpt } = await import('../src/content/chatgpt.ts');
    const { parseGemini } = await import('../src/content/gemini.ts');
    const { parseCopilot } = await import('../src/content/copilot.ts');
    const container = document.createElement('div');
    container.innerHTML = `
      <div data-message-author-role="user"><div class="whitespace-pre-wrap">q</div></div>
      <div data-message-author-role="assistant"><div class="markdown"><p>a</p></div></div>
      <user-query><div class="markdown-prompt">q2</div></user-query>
      <model-response><message-content><div class="markdown"><p>a2</p></div></message-content></model-response>
      <div data-content="user-message">q3</div>
      <div data-content="ai-message">a3</div>
    `;
    const ctx = {
      url: 'https://example.test/c/123',
      messageTime: (el: Element) => (/^(q|q2|q3)$/.test((el.textContent ?? '').trim()) ? '2026-09-26T08:00:00Z' : undefined),
    };
    for (const parse of [parseChatgpt, parseGemini, parseCopilot] as const) {
      const c = parse(container, 't', 'Ctx test', ctx);
      expect(c.url, `${c.source} url`).toBe('https://example.test/c/123');
      expect(c.messages[0]?.createdAt, `${c.source} first message time`).toBe('2026-09-26T08:00:00Z');
      expect(c.messages[1]?.createdAt, `${c.source} second message time`).toBeUndefined();
    }
    const claude = parseConversation(container, 'chat', 't', 'Ctx test', ctx);
    expect(claude.url).toBe('https://example.test/c/123');
    // Without ctx nothing changes (default param keeps 3-arg call sites valid).
    expect(parseChatgpt(container, 't', 'No ctx').url).toBeUndefined();
    expect(parseChatgpt(container, 't', 'No ctx').messages[0]?.createdAt).toBeUndefined();
  });
});

describe('Gemini adapter against saved fixture', () => {
  it('parses user-query/model-response turns with typed parts', async () => {
    const { parseGemini } = await import('../src/content/gemini.ts');
    const c = parseGemini(dom('gemini'), 'test', 'Gemini fixture conversation');
    expect(c.source).toBe('gemini');
    expect(c.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant']);
    expect(c.messages[0]?.parts[0]).toEqual({ kind: 'text', text: 'Write a python function that reverses a string.' });

    const a1 = c.messages[1]?.parts ?? [];
    expect(a1[0]).toMatchObject({ kind: 'thinking' });
    expect(a1[1]).toEqual({ kind: 'text', text: 'Sure, here is the reversal function.' });
    const py = a1.find((p) => p.kind === 'code');
    expect(py).toMatchObject({ kind: 'code', lang: 'python' });
    expect((py as { body: string }).body).toContain('s[::-1]');
    expect(a1.find((p) => p.kind === 'table')).toMatchObject({ kind: 'table', header: ['method', 'speed'] });

    const a2 = c.messages[3]?.parts ?? [];
    expect(a2.some((p) => p.kind === 'code' && (p as { lang?: string }).lang === 'javascript')).toBe(true);
  });

  it('flags an empty conversation as drift', async () => {
    const { parseGemini, isGeminiConversationEmpty } = await import('../src/content/gemini.ts');
    expect(isGeminiConversationEmpty(parseGemini(dom('chat'), 't', 'x'))).toBe(true);
    expect(isGeminiConversationEmpty(parseGemini(dom('gemini'), 't', 'x'))).toBe(false);
  });

  it('strips action buttons from parsed text', async () => {
    const { parseGemini } = await import('../src/content/gemini.ts');
    const container = document.createElement('div');
    container.innerHTML = `
      <user-query><div class="markdown-prompt">Question<button>edit</button></div></user-query>
      <model-response><message-content><div class="markdown"><p>Answer<button aria-label="Share">share</button></p></div></message-content></model-response>
    `;
    const c = parseGemini(container, 't', 'Buttons Test');
    expect(c.messages[0]?.parts[0]).toEqual({ kind: 'text', text: 'Question' });
    expect(c.messages[1]?.parts[0]).toEqual({ kind: 'text', text: 'Answer' });
  });
});

describe('Copilot adapter against saved fixture', () => {
  it('parses data-content user/ai turns with typed parts', async () => {
    const { parseCopilot } = await import('../src/content/copilot.ts');
    const c = parseCopilot(dom('copilot'), 'test', 'Copilot fixture conversation');
    expect(c.source).toBe('copilot');
    expect(c.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant']);
    expect(c.messages[0]?.parts[0]).toEqual({ kind: 'text', text: 'Write a python function that checks if a number is prime.' });

    const a1 = c.messages[1]?.parts ?? [];
    expect(a1[0]).toEqual({ kind: 'text', text: 'Here is a simple primality check.' });
    const py = a1.find((p) => p.kind === 'code');
    expect(py).toMatchObject({ kind: 'code', lang: 'python' });
    expect((py as { body: string }).body).toContain('def is_prime');
    expect(a1.find((p) => p.kind === 'table')).toMatchObject({ kind: 'table', header: ['case', 'time'] });

    const a2 = c.messages[3]?.parts ?? [];
    expect(a2.some((p) => p.kind === 'code' && (p as { lang?: string }).lang === 'typescript')).toBe(true);
  });

  it('flags an empty conversation as drift', async () => {
    const { parseCopilot, isCopilotConversationEmpty } = await import('../src/content/copilot.ts');
    expect(isCopilotConversationEmpty(parseCopilot(dom('chat'), 't', 'x'))).toBe(true);
    expect(isCopilotConversationEmpty(parseCopilot(dom('copilot'), 't', 'x'))).toBe(false);
  });

  it('does not leak Claude selectors into the Copilot parse', async () => {
    const { parseCopilot } = await import('../src/content/copilot.ts');
    expect(parseCopilot(dom('chat'), 't', 'x').messages).toHaveLength(0);
  });
});

describe('Phase D: ChatGPT adapter against saved fixture', () => {
  it('parses interleaved user/assistant turns with typed parts', () => {
    const c = parseChatgpt(dom('chatgpt'), 'test', 'ChatGPT fixture conversation');
    expect(c.source).toBe('chatgpt');
    expect(c.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant']);
    expect(c.messages[0]?.parts[0]).toEqual({ kind: 'text', text: 'Write a python function that adds two numbers.' });

    const a1 = c.messages[1]?.parts ?? [];
    expect(a1[0]).toEqual({ kind: 'text', text: 'Sure, here it is.' });
    const py = a1.find((p) => p.kind === 'code');
    expect(py).toMatchObject({ kind: 'code', lang: 'python' });
    expect((py as { body: string }).body).toContain('def add(a, b):');
    expect(a1.find((p) => p.kind === 'table')).toMatchObject({ kind: 'table', header: ['op', 'result'] });

    const a2 = c.messages[3]?.parts ?? [];
    expect(a2.some((p) => p.kind === 'code' && (p as { lang?: string }).lang === 'typescript')).toBe(true);
  });

  it('does not leak Claude selectors into the ChatGPT parse', () => {
    // The claude chat fixture parsed by the GPT parser must yield nothing:
    // data-testid hooks are invisible to [data-message-author-role].
    const c = parseChatgpt(dom('chat'), 'test', 'x');
    expect(c.messages).toHaveLength(0);
  });

  it('flags an empty conversation as drift', async () => {
    const { isChatgptConversationEmpty } = await import('../src/content/chatgpt.ts');
    expect(isChatgptConversationEmpty(parseChatgpt(dom('chat'), 't', 'x'))).toBe(true);
    expect(isChatgptConversationEmpty(parseChatgpt(dom('chatgpt'), 't', 'x'))).toBe(false);
  });

  it('parses fallback conversation-turn containers and strips action buttons', async () => {
    const { parseChatgpt } = await import('../src/content/chatgpt.ts');
    const container = document.createElement('div');
    container.innerHTML = `
      <main style="overflow-y: scroll; height: 300px;">
        <div data-testid="conversation-turn-2">
          <div class="whitespace-pre-wrap">Hello world<button>Copy</button></div>
        </div>
        <div data-testid="conversation-turn-3">
          <div class="markdown">
            <p>Hi there!<button aria-label="Copy">Copy</button></p>
          </div>
        </div>
      </main>
    `;
    const conv = parseChatgpt(container, 'turn-test', 'Fallback Test');
    expect(conv.messages).toHaveLength(2);
    expect(conv.messages[0]?.role).toBe('user');
    expect(conv.messages[0]?.parts[0]).toEqual({ kind: 'text', text: 'Hello world' });
    expect(conv.messages[1]?.role).toBe('assistant');
    expect(conv.messages[1]?.parts[0]).toEqual({ kind: 'text', text: 'Hi there!' });
  });
});
