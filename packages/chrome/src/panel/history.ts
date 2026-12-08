// E1: Local history library. Exported/compacted conversations are stored in
// IndexedDB so past chats can be re-opened without re-scraping. The pure logic
// (key computation, search, eviction) is separated from the storage adapter so
// tests run against an in-memory repo with zero IDB shims.
import type { Conversation } from '@aice/core';
import type { PdfPayloadOptions } from '@aice/core/export/pdf-payload';

export interface HistoryEntry {
  readonly key: string;
  readonly conversationKey?: string;
  readonly options?: PdfPayloadOptions;
  readonly tokenBudget?: number;
  readonly conversation: Conversation;
  readonly exportedAt: string;
  readonly formats: string[];
  readonly xml?: string;
}

export const HISTORY_MAX_ENTRIES = 200;
const HISTORY_DB = 'aice-history';
const HISTORY_STORE = 'conversations';

/** Group snapshots by stable provider identity when one is available. */
export function historyKey(c: Pick<Conversation, 'id' | 'source' | 'url'>): string | undefined {
  if (c.id !== '' && c.id !== 'current' && c.id !== 'project') return c.source + ':' + c.id;
  if (c.url === undefined) return undefined;
  try {
    const url = new URL(c.url);
    if (!/^https?:$/.test(url.protocol) || url.pathname === '/') return undefined;
    return c.source + ':' + url.origin + url.pathname.replace(/\/$/, '');
  } catch {
    return undefined;
  }
}

/** Case-insensitive substring search over title + the first 2000 chars of message text. */
export function searchHistory(entries: readonly HistoryEntry[], query: string): HistoryEntry[] {
  const q = query.trim().toLowerCase();
  if (q === '') return [...entries];
  return entries.filter((e) => {
    if (e.conversation.title.toLowerCase().includes(q)) return true;
    let hay = '';
    for (const m of e.conversation.messages) {
      for (const p of m.parts) {
        if (p.kind === 'text' || p.kind === 'thinking' || p.kind === 'code' || p.kind === 'artifact') {
          hay += (p.kind === 'code' || p.kind === 'artifact' ? p.body : p.text) + '\n';
          if (hay.length >= 2000) break;
        }
      }
      if (hay.length >= 2000) break;
    }
    return hay.toLowerCase().includes(q);
  });
}

/** Pure eviction: when over capacity, drop the oldest entries first. */
export function applyEviction(entries: HistoryEntry[], max = HISTORY_MAX_ENTRIES): { entries: HistoryEntry[]; evicted: HistoryEntry[] } {
  const sorted = [...entries].sort((a, b) => a.exportedAt.localeCompare(b.exportedAt));
  const evicted = sorted.slice(0, Math.max(0, sorted.length - max));
  if (evicted.length === 0) return { entries: sorted, evicted: [] };
  const evictedKeys = new Set(evicted.map((e) => e.key));
  return { entries: sorted.filter((e) => !evictedKeys.has(e.key)), evicted };
}

interface RestoreResult {
  added: number;
  duplicates: number;
  full: number;
}

function planRestore(existing: readonly IDBValidKey[], entries: HistoryEntry[]): { additions: HistoryEntry[]; result: RestoreResult } {
  const keys = new Set(existing);
  const additions: HistoryEntry[] = [];
  const result = { added: 0, duplicates: 0, full: 0 };
  for (const entry of [...entries].sort((a, b) => b.exportedAt.localeCompare(a.exportedAt))) {
    if (keys.has(entry.key)) {
      result.duplicates++;
    } else if (keys.size >= HISTORY_MAX_ENTRIES) {
      result.full++;
    } else {
      keys.add(entry.key);
      additions.push(entry);
      result.added++;
    }
  }
  return { additions, result };
}

/** Save and eviction commit together. */
export interface HistoryRepo {
  all(): Promise<HistoryEntry[]>;
  save(entry: HistoryEntry): Promise<void>;
  restore(entries: HistoryEntry[]): Promise<RestoreResult>;
  delete(key: string): Promise<void>;
}

export function createMemoryRepo(seed: HistoryEntry[] = []): HistoryRepo {
  let entries: HistoryEntry[] = [...seed];
  return {
    async all(): Promise<HistoryEntry[]> {
      return [...entries];
    },
    async save(entry: HistoryEntry): Promise<void> {
      entries = applyEviction([...entries, entry]).entries;
    },
    async restore(incoming: HistoryEntry[]): Promise<RestoreResult> {
      const { additions, result } = planRestore(entries.map((entry) => entry.key), incoming);
      entries.push(...additions);
      return result;
    },
    async delete(key: string): Promise<void> {
      entries = entries.filter((e) => e.key !== key);
    },
  };
}

/** Raw IndexedDB adapter — no wrapper library, no dependency. */
export function createIndexedDbRepo(dbFactory: IDBFactory = indexedDB): HistoryRepo {
  let dbPromise: Promise<IDBDatabase> | null = null;

  function open(): Promise<IDBDatabase> {
    if (dbPromise === null) {
      dbPromise = new Promise((resolve, reject) => {
        const req = dbFactory.open(HISTORY_DB, 2);
        req.onupgradeneeded = () => {
          const db = req.result;
          const store = db.objectStoreNames.contains(HISTORY_STORE)
            ? req.transaction?.objectStore(HISTORY_STORE)
            : db.createObjectStore(HISTORY_STORE, { keyPath: 'key' });
          store?.createIndex('exportedAt', 'exportedAt');
        };
        req.onsuccess = () => {
          const db = req.result;
          db.onversionchange = () => { db.close(); dbPromise = null; };
          resolve(db);
        };
        req.onerror = () => { dbPromise = null; reject(req.error ?? new Error('IndexedDB open failed.')); };
      });
    }
    return dbPromise;
  }

  async function transaction<T>(
    mode: IDBTransactionMode,
    run: (store: IDBObjectStore, result: (value: T) => void) => void,
  ): Promise<T> {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(HISTORY_STORE, mode);
      let value: T;
      tx.oncomplete = () => resolve(value);
      tx.onabort = () => reject(tx.error ?? new Error('History transaction aborted.'));
      run(tx.objectStore(HISTORY_STORE), (result) => { value = result; });
    });
  }

  return {
    all: () => transaction<HistoryEntry[]>('readonly', (store, finish) => {
      const req = store.getAll() as IDBRequest<HistoryEntry[]>;
      req.onsuccess = () => finish(req.result);
    }),
    save: (entry) => transaction<void>('readwrite', (store, finish) => {
      const keys = store.index('exportedAt').getAllKeys();
      keys.onsuccess = () => {
        const old = keys.result.slice(0, Math.max(0, keys.result.length - HISTORY_MAX_ENTRIES + 1));
        for (const key of old) store.delete(key);
        store.add(entry);
        finish();
      };
    }),
    restore: (incoming) => transaction<RestoreResult>('readwrite', (store, finish) => {
      const keys = store.getAllKeys();
      keys.onsuccess = () => {
        const { additions, result } = planRestore(keys.result, incoming);
        for (const entry of additions) store.add(entry);
        finish(result);
      };
    }),
    delete: (key) => transaction<void>('readwrite', (store, finish) => {
      store.delete(key);
      finish();
    }),
  };
}

/** Stores each export as a separate snapshot. */
export class HistoryLibrary {
  constructor(private readonly repo: HistoryRepo) {}

  async list(): Promise<HistoryEntry[]> {
    const entries = await this.repo.all();
    return entries.sort((a, b) => b.exportedAt.localeCompare(a.exportedAt));
  }

  async save(
    conversation: Conversation,
    formats: string[],
    xml?: string,
    options?: PdfPayloadOptions,
    tokenBudget?: number,
  ): Promise<void> {
    const conversationKey = historyKey(conversation);
    await this.repo.save({
      key: crypto.randomUUID(),
      conversation: structuredClone(conversation),
      exportedAt: new Date().toISOString(),
      formats: [...new Set(formats)],
      ...(conversationKey !== undefined ? { conversationKey } : {}),
      ...(xml !== undefined ? { xml } : {}),
      ...(options !== undefined ? { options: { ...options } } : {}),
      ...(tokenBudget !== undefined ? { tokenBudget } : {}),
    });
  }

  async backup(): Promise<string> {
    return JSON.stringify({ format: 'distill-history', version: 1, entries: await this.list() }, null, 2);
  }

  async restore(text: string): Promise<RestoreResult> {
    const { parseHistoryBackup } = await import('./historyBackup.ts');
    return this.repo.restore(parseHistoryBackup(text));
  }

  async remove(key: string): Promise<void> {
    await this.repo.delete(key);
  }
}

let persistentLibrary: HistoryLibrary | undefined;
let sessionLibrary: HistoryLibrary | undefined;

export function getHistoryLibrary(persistent: boolean): HistoryLibrary {
  if (persistent) return persistentLibrary ??= new HistoryLibrary(createIndexedDbRepo());
  return sessionLibrary ??= new HistoryLibrary(createMemoryRepo());
}
