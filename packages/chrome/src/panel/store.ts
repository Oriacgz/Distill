// 3.2 Settings: typed schema, pure merge for storage hydration, chrome.storage.local adapter.
import type { Conversation, Source } from '@aice/core';
import type { Selection } from '@aice/core/select';
import { extendSelect, invertSelect, selectAll, selectNone } from '@aice/core/select';
import type { CaptureStatus, WireTrimmedItem } from '../protocol.ts';

export type Format = 'md' | 'txt' | 'json' | 'csv' | 'zip' | 'pdf' | 'irs-xml' | 'irs-md' | 'html' | 'instructions';

export interface Settings {
  // 3.2.1 export options
  includeThinking: boolean;
  includeToolUse: boolean;
  includeSearchSources: boolean;
  includeArtifacts: boolean;
  includeImages: boolean;
  offlineHtml: boolean;
  persistentHistory: boolean;
  theme: 'light' | 'dark' | 'system';
  marginsMm: number;
  toc: boolean;
  /** Content Title heading in document exports (md/txt/html). */
  includeTitle: boolean;
  /** 2.6: conversation URL in front matter / HTML header. */
  includeConversationLink: boolean;
  /** 2.6: per-message HH:MM timestamps in md/txt/csv/html exports. */
  includeTimestamps: boolean;
  /** After a successful export: clear the selection and close the side panel. */
  autoClose: boolean;
  /** EXPORT button copies to the clipboard instead of downloading. */
  copyClipboard: boolean;
  /** Filename format preset + custom part, mirrored into filenameTemplate. */
  filenameFormat: 'custom-title' | 'title' | 'date-title';
  customPart: string;
  /** {date} / {time} placeholder rendering in filename templates. */
  dateFormat: 'mdy' | 'ymd' | 'dmy';
  timeFormat: '24h' | '12h';
  // 2.5.2 PDF transport config (not an opt-in: opt-in is per-export, explicit)
  pdfEndpoint: string;
  pdfServerJwk: string;
  pdfOptIn: boolean;
  // 3.2.2 compaction options (consumed by the Phase 4 IRS engine)
  windowW: number;
  strideS: number;
  tokenBudget: number;
  verificationPanel: boolean;
  // B2: filename pattern with {title}/{date}/{time}/{source} placeholders
  filenameTemplate: string;
}

export const defaultSettings: Settings = {
  includeThinking: true,
  includeToolUse: true,
  includeSearchSources: true,
  includeArtifacts: true,
  includeImages: true,
  offlineHtml: false,
  persistentHistory: true,
  theme: 'system',
  marginsMm: 18,
  toc: true,
  includeTitle: true,
  includeConversationLink: true,
  includeTimestamps: true,
  autoClose: false,
  copyClipboard: false,
  filenameFormat: 'custom-title',
  customPart: 'Claude',
  dateFormat: 'mdy',
  timeFormat: '24h',
  pdfEndpoint: '',
  pdfServerJwk: '',
  pdfOptIn: false,
  windowW: 15_000,
  strideS: 1_500,
  tokenBudget: 5_000,
  verificationPanel: true,
  filenameTemplate: '{title}',
};

const numKeys = ['marginsMm', 'windowW', 'strideS', 'tokenBudget'] as const;
const boolKeys = [
  'includeThinking', 'includeToolUse', 'includeSearchSources', 'includeArtifacts', 'includeImages',
  'toc', 'pdfOptIn', 'verificationPanel', 'includeTitle', 'includeConversationLink', 'includeTimestamps',
  'autoClose', 'copyClipboard', 'offlineHtml', 'persistentHistory',
] as const;
const strKeys = ['pdfEndpoint', 'pdfServerJwk', 'filenameTemplate', 'customPart'] as const;
const themeKeys = ['theme'] as const;
const formatKeys = ['filenameFormat'] as const;
const dateFormatKeys = ['dateFormat', 'timeFormat'] as const;

/** Pure merge: known keys only, type-checked, unknown fields dropped. */
export function mergeSettings(stored: unknown, base: Settings = defaultSettings): Settings {
  if (typeof stored !== 'object' || stored === null) return { ...base };
  const o = stored as Record<string, unknown>;
  const out: Settings = { ...base };
  for (const k of numKeys) {
    const v = o[k];
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
  }
  for (const k of boolKeys) {
    const v = o[k];
    if (typeof v === 'boolean') out[k] = v;
  }
  for (const k of strKeys) {
    const v = o[k];
    if (typeof v === 'string') out[k] = v;
  }
  for (const k of themeKeys) {
    const v = o[k];
    if (v === 'light' || v === 'dark' || v === 'system') out[k] = v;
  }
  for (const k of formatKeys) {
    const v = o[k];
    if (v === 'custom-title' || v === 'title' || v === 'date-title') out[k] = v;
  }
  for (const k of dateFormatKeys) {
    const v: unknown = o[k];
    if (k === 'dateFormat' && (v === 'mdy' || v === 'ymd' || v === 'dmy')) out.dateFormat = v;
    else if (k === 'timeFormat' && (v === '24h' || v === '12h')) out.timeFormat = v;
  }
  if (out.strideS < 1) out.strideS = defaultSettings.strideS;
  if (out.windowW < out.strideS) out.windowW = defaultSettings.windowW;
  if (out.tokenBudget < 100) out.tokenBudget = defaultSettings.tokenBudget;
  if (out.marginsMm < 5 || out.marginsMm > 50) out.marginsMm = defaultSettings.marginsMm;
  if (out.filenameTemplate.length > 80 || /[\\/:*?"<>|]/.test(out.filenameTemplate)) {
    out.filenameTemplate = defaultSettings.filenameTemplate;
  }
  return out;
}

const STORAGE_KEY = 'settings';

/** chrome.storage.local adapter (injected store keeps this unit-testable). */
export interface SettingsStore {
  get(): Promise<Settings>;
  set(patch: Partial<Settings>): Promise<void>;
}

export function chromeSettingsStore(area: Pick<typeof chrome.storage, 'local'>): SettingsStore {
  return {
    async get(): Promise<Settings> {
      const raw = await area.local.get(STORAGE_KEY);
      return mergeSettings(raw[STORAGE_KEY]);
    },
    async set(patch: Partial<Settings>): Promise<void> {
      const current = await this.get();
      await area.local.set({ [STORAGE_KEY]: { ...current, ...patch } });
    },
  };
}

/** Formats that copy to the clipboard instead of downloading. */
export const COPYABLE_FORMATS: readonly Format[] = ['md', 'txt', 'json', 'csv', 'irs-xml', 'irs-md'];

/** PDF/HTML color scheme for exports: 'system' resolves against the OS preference. */
export function resolveTheme(theme: 'light' | 'dark' | 'system', osPrefersDark: boolean): 'light' | 'dark' {
  if (theme === 'system') return osPrefersDark ? 'dark' : 'light';
  return theme;
}

/** Panel theme keys mirror the host platform; the Claude family collapses to 'chat' and '' means default. */
export type PanelSourceKey = 'chat' | 'chatgpt' | 'gemini' | 'copilot' | '';

export function panelSourceTheme(source: Source | 'unknown'): PanelSourceKey {
  if (source === 'chat' || source === 'shared' || source === 'project' || source === 'cowork') return 'chat';
  if (source === 'chatgpt' || source === 'gemini' || source === 'copilot') return source;
  return '';
}

export interface PanelState {
  conversation: Conversation | null;
  capture?: CaptureStatus | undefined;
  source: Source | 'unknown';
  selection: Selection;
  status: string;
  lazy: boolean;
  busy: string | null;
  progress: { done: number; total: number } | null;
  settings: Settings;
  format: Format;
  optionsOpen: boolean;
  /** Cached compaction result, so IRS export formats avoid a re-run. */
  lastIrsXml: string | null;
  /** Structurally-tracked pruning actions from the last compaction (B4 trim diff). */
  lastTrimmed: WireTrimmedItem[];
}

export const initialState: PanelState = {
  conversation: null,
  source: 'unknown',
  selection: [],
  status: 'Open a Claude, ChatGPT, Gemini or Copilot conversation, then click Load.',
  lazy: true,
  busy: null,
  progress: null,
  settings: defaultSettings,
  format: 'md',
  optionsOpen: false,
  lastIrsXml: null,
  lastTrimmed: [],
};

type Listener = () => void;
const state: PanelState = initialState;
const listeners = new Set<Listener>();

export const getState = (): PanelState => state;

export function setState(patch: Partial<PanelState>): void {
  if (('conversation' in patch && patch.conversation !== state.conversation) ||
    (patch.selection !== undefined && patch.selection.join(',') !== state.selection.join(',')) ||
    (patch.settings !== undefined && (['tokenBudget', 'includeThinking', 'includeToolUse', 'includeArtifacts'] as const)
      .some((key) => patch.settings?.[key] !== state.settings[key]))) {
    patch = { ...patch, lastIrsXml: null, lastTrimmed: [] };
  }
  let changed = false;
  for (const k of Object.keys(patch) as (keyof PanelState)[]) {
    if (state[k] !== patch[k]) changed = true;
  }
  if (!changed) return;
  Object.assign(state, patch);
  for (const l of listeners) l();
}

export function subscribe(l: Listener): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** The conversation restricted to the current selection (what EXPORT and
 *  COMPACT act on). Pure so both paths share one definition. */
export function selectedConversation(): Conversation | null {
  const { conversation, selection } = getState();
  if (conversation === null) return null;
  const sel = new Set(selection);
  return { ...conversation, messages: conversation.messages.filter((_, i) => sel.has(i)) };
}

export const onRowClick = (index: number, shift: boolean): void => {
  const s = getState();
  if (shift && s.selection.length > 0) {
    setState({ selection: extendSelect(s.selection, index) });
  } else {
    const set = new Set(s.selection);
    if (set.has(index)) set.delete(index);
    else set.add(index);
    setState({ selection: [...set].sort((a, b) => a - b) });
  }
};

export const onSelectAll = (): void => setState({ selection: selectAll(getState().conversation?.messages.length ?? 0) });
export const onSelectNone = (): void => setState({ selection: selectNone() });
export const onInvert = (): void =>
  setState({ selection: invertSelect(getState().conversation?.messages.length ?? 0, getState().selection) });
export const onToggleLazy = (): void => setState({ lazy: !getState().lazy });
