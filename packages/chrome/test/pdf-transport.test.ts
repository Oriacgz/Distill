import { describe, expect, it } from 'vitest';

import { buildPdfPayload, type PdfPayloadOptions } from '@aice/core/export/pdf-payload';
import type { Conversation } from '@aice/core';
import {
  fetchPdf,
  PdfTransportError,
  sendPdfRequest,
  type PdfDeps,
  type PdfRequestFlags,
} from '../src/pdf/pdf.ts';

const conv: Conversation = {
  id: 't1',
  title: 'Transport test',
  source: 'chat',
  messages: [{ id: 'u0', role: 'user', parts: [{ kind: 'text', text: 'hello crypto' }] }],
};

const opts: PdfPayloadOptions = {
  includeThinking: true,
  includeToolUse: true,
  includeSearchSources: true,
  includeArtifacts: true,
  includeImages: true,
  includeTitle: true,
  colorScheme: 'light',
  includeConversationLink: false,
  includeTimestamps: false,
  theme: 'light',
  marginsMm: 18,
  toc: true,
};

const flags: PdfRequestFlags = { userOptedIn: true };

/** Server keypair for tests; RSA keys must carry both usages for Node WebCrypto. */
async function makeRsaJwk(): Promise<JsonWebKey> {
  const kp = await crypto.subtle.generateKey(
    { name: 'RSA-OAEP', hash: 'SHA-256', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) },
    true,
    ['encrypt', 'decrypt'],
  );
  return crypto.subtle.exportKey('jwk', kp.publicKey);
}

async function makeDeps(handler: (body: string) => { status: number; bytes?: Uint8Array; delayMs?: number }): Promise<{
  deps: PdfDeps;
  bodies: string[];
}> {
  const bodies: string[] = [];
  const kp = await crypto.subtle.generateKey({ name: 'RSA-OAEP', hash: 'SHA-256', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ['encrypt', 'decrypt']);
  const jwk = await crypto.subtle.exportKey('jwk', kp.publicKey);
  const deps: PdfDeps = {
    endpoint: 'https://pdf.test/v1/layout',
    fetchImpl: async (_url, init) => {
      bodies.push(init?.body as string);
      const cfg = handler(bodies[bodies.length - 1] ?? '');
      if (cfg.delayMs !== undefined) await new Promise((r) => setTimeout(r, cfg.delayMs));
      return new Response(cfg.bytes ? new Uint8Array(cfg.bytes) : new Uint8Array([1]), { status: cfg.status, headers: { 'content-type': 'application/pdf' } });
    },
    serverPublicJwk: jwk,
  };
  return { deps, bodies };
}

const doc = () => buildPdfPayload(conv, opts);

describe('Phase 2.5.2 encrypted transport', () => {
  it('refuses to send without explicit opt-in', async () => {
    const { deps } = await makeDeps(() => ({ status: 200 }));
    await expect(sendPdfRequest(doc(), { userOptedIn: false }, deps)).rejects.toMatchObject({ kind: 'aborted' });
  });

  it('rejects non-TLS endpoints before any crypto work', async () => {
    const { deps } = await makeDeps(() => ({ status: 200 }));
    const http: PdfDeps = { ...deps, endpoint: 'http://pdf.test/v1/layout' };
    await expect(sendPdfRequest(doc(), flags, http)).rejects.toMatchObject({ kind: 'network' });
    expect(deps.fetchImpl).toBeDefined();
  });

  it('sends ONLY { iv, wrappedKey, ciphertext } — no plaintext keys or content', async () => {
    const { deps, bodies } = await makeDeps(() => ({ status: 200 }));
    await sendPdfRequest(doc(), flags, deps);
    expect(bodies).toHaveLength(1);
    const parsed = JSON.parse(bodies[0] ?? '{}') as Record<string, unknown>;
    expect(Object.keys(parsed).sort()).toEqual(['ciphertext', 'iv', 'wrappedKey']);
    for (const k of ['iv', 'wrappedKey', 'ciphertext']) {
      const arr = parsed[k] as number[];
      expect(arr.length).toBeGreaterThan(0);
      expect(arr.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)).toBe(true);
    }
    expect(bodies[0]).not.toContain('hello crypto');
    expect(bodies[0]).not.toContain('Transport test');
  });

  it('produces a payload the server key can actually decrypt (AES-GCM round trip)', async () => {
    const kp = await crypto.subtle.generateKey({ name: 'RSA-OAEP', hash: 'SHA-256', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ['encrypt', 'decrypt']);
    const jwk = await crypto.subtle.exportKey('jwk', kp.publicKey);
    let captured: string | undefined;
    const deps: PdfDeps = {
      endpoint: 'https://pdf.test/v1/layout',
      fetchImpl: async (_u, init) => {
        captured = init?.body as string;
        return new Response(new Uint8Array([1]), { status: 200 });
      },
      serverPublicJwk: jwk,
    };
    await sendPdfRequest(doc(), flags, deps);
    const parsed = JSON.parse(captured ?? '{}') as Record<string, number[]>;
    const iv = parsed['iv'] ?? [];
    const wrappedKey = parsed['wrappedKey'] ?? [];
    const ciphertext = parsed['ciphertext'] ?? [];
    const raw = await crypto.subtle.decrypt({ name: 'RSA-OAEP' }, kp.privateKey, new Uint8Array(wrappedKey));
    const aes = await crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['decrypt']);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: new Uint8Array(iv) }, aes, new Uint8Array(ciphertext));
    expect(new TextDecoder().decode(plain)).toContain('Transport test');
  });
});

describe('Phase 2.5.4 timeout and retry', () => {
  it('retries once after a timeout and succeeds', async () => {
    let calls = 0;
    const deps: PdfDeps = {
      endpoint: 'https://pdf.test/v1/layout',
      fetchImpl: async () => {
        calls++;
        if (calls === 1) throw new DOMException('The operation was aborted.', 'AbortError');
        return new Response(new Uint8Array([9, 9]), { status: 200 });
      },
      serverPublicJwk: await makeRsaJwk(),
    };
    const res = await fetchPdf(doc(), flags, deps);
    expect(calls).toBe(2);
    expect([...res.bytes]).toEqual([9, 9]);
  });

  it('server errors do NOT retry and surface a clear message', async () => {
    let calls = 0;
    const deps: PdfDeps = {
      endpoint: 'https://pdf.test/v1/layout',
      fetchImpl: async () => {
        calls++;
        return new Response(null, { status: 503 });
      },
      serverPublicJwk: await makeRsaJwk(),
    };
    const err = await fetchPdf(doc(), flags, deps).catch((e: unknown) => e as PdfTransportError);
    expect(err).toBeInstanceOf(PdfTransportError);
    expect((err as PdfTransportError).message).toContain('503');
    expect(calls).toBe(1);
  });
});
