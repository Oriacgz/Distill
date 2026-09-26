// 2.5.2/2.5.4 Encrypted transport. The ONLY network-dependent feature, and only after
// explicit opt-in. Wire format: { iv, wrappedKey, ciphertext } — nothing else.
import type { PdfLayoutDoc } from '@aice/core/export/pdf-payload';

const TIMEOUT_MS = 30_000;
const RSA_HASH = 'SHA-256' as const;

export class PdfTransportError extends Error {
  constructor(
    message: string,
    readonly kind: 'timeout' | 'network' | 'server' | 'aborted',
  ) {
    super(message);
  }
}

export interface PdfRequestFlags {
  /** Must come from an explicit user opt-in dialog, never a stored default. */
  userOptedIn: boolean;
  signal?: AbortSignal;
}

export interface PdfResponse {
  bytes: Uint8Array;
  contentType: string;
}

export interface PdfDeps {
  endpoint: string;
  /** Injectable for tests; production uses the global fetch inside this chunk. */
  fetchImpl?: typeof fetch;
  /** Endpoint's RSA-OAEP public key, JWK-encoded. Injected at build/config time. */
  serverPublicJwk: JsonWebKey;
  crypto?: Crypto;
}

function requireTls(endpoint: string): URL {
  const u = new URL(endpoint);
  if (u.protocol !== 'https:') throw new PdfTransportError('PDF endpoint must be TLS', 'network');
  return u;
}

async function encryptPayload(
  doc: PdfLayoutDoc,
  cryptoObj: Crypto,
  serverPublicJwk: JsonWebKey,
): Promise<{ iv: number[]; wrappedKey: number[]; ciphertext: number[] }> {
  const aes = await cryptoObj.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt']);
  const iv = cryptoObj.getRandomValues(new Uint8Array(12));
  const plaintext = new TextEncoder().encode(JSON.stringify(doc));
  const ciphertext = new Uint8Array(await cryptoObj.subtle.encrypt({ name: 'AES-GCM', iv }, aes, plaintext));

  const pub = await cryptoObj.subtle.importKey('jwk', serverPublicJwk, { name: 'RSA-OAEP', hash: RSA_HASH }, false, ['encrypt']);
  const raw = await cryptoObj.subtle.exportKey('raw', aes);
  const wrappedKey = new Uint8Array(await cryptoObj.subtle.encrypt({ name: 'RSA-OAEP' }, pub, raw));

  return { iv: [...iv], wrappedKey: [...wrappedKey], ciphertext: [...ciphertext] };
}

/** One encrypted request; throws PdfTransportError on timeout/network/server failure. */
export async function sendPdfRequest(doc: PdfLayoutDoc, flags: PdfRequestFlags, deps: PdfDeps): Promise<PdfResponse> {
  if (!flags.userOptedIn) throw new PdfTransportError('PDF export requires explicit opt-in', 'aborted');
  requireTls(deps.endpoint);

  const cryptoObj = deps.crypto ?? crypto;
  const body = await encryptPayload(doc, cryptoObj, deps.serverPublicJwk);

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  flags.signal?.addEventListener('abort', () => ctrl.abort(), { once: true });
  try {
    const doFetch = deps.fetchImpl ?? fetch;
    const res = await doFetch(deps.endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: ctrl.signal,
      credentials: 'omit',
      mode: 'cors',
    });
    if (!res.ok) throw new PdfTransportError(`PDF service returned ${res.status}`, 'server');
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length === 0) throw new PdfTransportError('PDF service returned an empty document', 'server');
    return { bytes, contentType: res.headers.get('content-type') ?? 'application/pdf' };
  } catch (e) {
    if (e instanceof PdfTransportError) throw e;
    if (ctrl.signal.aborted) throw new PdfTransportError(`PDF request timed out after ${TIMEOUT_MS / 1000}s`, 'timeout');
    throw new PdfTransportError(`PDF request failed: ${String(e)}`, 'network');
  } finally {
    clearTimeout(timer);
  }
}

/** Timeout → retry once → clear error. Never falls back to sending data elsewhere. */
export async function fetchPdf(doc: PdfLayoutDoc, flags: PdfRequestFlags, deps: PdfDeps): Promise<PdfResponse> {
  try {
    return await sendPdfRequest(doc, flags, deps);
  } catch (e) {
    const kind = e instanceof PdfTransportError ? e.kind : 'network';
    if (kind !== 'timeout' && kind !== 'network') throw e;
    return sendPdfRequest(doc, flags, deps);
  }
}
