// E1: Local history library. Exported/compacted conversations are stored in
// IndexedDB so past chats can be re-opened without re-scraping. The pure logic
// (key computation, search, eviction) is separated from the storage adapter so
// tests run against an in-memory repo with zero IDB shims.
import type { Conversation } from '@aice/core';

export interface HistoryEntry {
  readonly key: string;
  readonly conversation: Conversation;
  readonly exportedAt: string;
  readonly formats: string[];
  readonly xml?: string;
}

export const HISTORY_MAX_ENTRIES = 200;
const HISTORY_DB = 'aice-history';
const HISTORY_STORE = 'conversations';

/** Stable identity: same source+id (or title) always maps to the same entry. */
export function historyKey(c: Pick<Conversation, 'id' | 'title' | 'source'>): string {
  return `${c.source}:${c.id !== '' && c.id !== 'current' && c.id !== 'project' ? c.id : c.title}`;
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

/** Read-side contract; both the in-memory and IDB adapters implement this. */
export interface HistoryRepo {
  all(): Promise<HistoryEntry[]>;
  put(entry: HistoryEntry): Promise<void>;
  delete(key: string): Promise<void>;
}

export function createMemoryRepo(seed: HistoryEntry[] = []): HistoryRepo {
  let entries: HistoryEntry[] = [...seed];
  return {
    async all(): Promise<HistoryEntry[]> {
      return [...entries];
    },
    async put(entry: HistoryEntry): Promise<void> {
      entries = entries.filter((e) => e.key !== entry.key);
      entries.push(entry);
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
        const req = dbFactory.open(HISTORY_DB, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(HISTORY_STORE)) {
            db.createObjectStore(HISTORY_STORE, { keyPath: 'key' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed.'));
      });
    }
    return dbPromise;
  }

  function tx<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    return open().then(
      (db) =>
        new Promise<T>((resolve, reject) => {
          const t = db.transaction(HISTORY_STORE, mode);
          const req = run(t.objectStore(HISTORY_STORE));
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed.'));
        }),
    );
  }

  return {
    async all(): Promise<HistoryEntry[]> {
      const rows = await tx<HistoryEntry[]>('readonly', (s) => s.getAll() as IDBRequest<HistoryEntry[]>);
      return rows ?? [];
    },
    async put(entry: HistoryEntry): Promise<void> {
      await tx('readwrite', (s) => s.put(entry));
    },
    async delete(key: string): Promise<void> {
      await tx('readwrite', (s) => s.delete(key));
    },
  };
}

/** Facade the panel talks to; owns read-modify-write for upsert+evict. */
export class HistoryLibrary {
  constructor(private readonly repo: HistoryRepo) {}

  async list(): Promise<HistoryEntry[]> {
    const entries = await this.repo.all();
    return entries.sort((a, b) => b.exportedAt.localeCompare(a.exportedAt));
  }

  async save(conversation: Conversation, formats: string[], xml?: string): Promise<void> {
    const all = await this.repo.all();
    const key = historyKey(conversation);
    const previous = all.find((e) => e.key === key);
    const mergedXml = xml ?? previous?.xml;
    const entry: HistoryEntry = {
      key,
      conversation,
      exportedAt: new Date().toISOString(),
      formats: [...new Set([...(previous?.formats ?? []), ...formats])],
      ...(mergedXml !== undefined ? { xml: mergedXml } : {}),
    };
    const { evicted } = applyEviction([...all.filter((e) => e.key !== key), entry]);
    for (const e of evicted) await this.repo.delete(e.key);
    await this.repo.put(entry);
  }

  async remove(key: string): Promise<void> {
    await this.repo.delete(key);
  }
}
