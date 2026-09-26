// Phase 4: settings bindings extracted from panel.ts — a pure move with no
// behavior change. Everything here talks to the settings drawer markup
// (panel.html ids) and the store; export/action wiring stays in panel.ts.
import { exportFilename } from '@aice/core/export/filename';
import { getState, setState, type Settings, type SettingsStore } from './store.ts';

// TODO(v2.3): point this at the project's real repository issues page once published.
export const FEEDBACK_URL = 'https://github.com/anthropics';

const TOGGLES: { id: string; key: 'includeThinking' | 'includeToolUse' | 'includeSearchSources' | 'includeArtifacts' | 'includeImages' | 'toc' | 'verificationPanel' | 'includeTitle' | 'includeConversationLink' | 'includeTimestamps' | 'autoClose' | 'copyClipboard' }[] = [
  { id: 'opt-thinking', key: 'includeThinking' },
  { id: 'opt-tool', key: 'includeToolUse' },
  { id: 'opt-sources', key: 'includeSearchSources' },
  { id: 'opt-artifacts', key: 'includeArtifacts' },
  { id: 'opt-images', key: 'includeImages' },
  { id: 'opt-toc', key: 'toc' },
  { id: 'opt-verify', key: 'verificationPanel' },
  { id: 'opt-content-title', key: 'includeTitle' },
  { id: 'opt-conversation-link', key: 'includeConversationLink' },
  { id: 'opt-timestamps', key: 'includeTimestamps' },
  { id: 'setting-auto-close', key: 'autoClose' },
  { id: 'setting-copy-clipboard', key: 'copyClipboard' },
];

export async function hydrateSettings(store: SettingsStore): Promise<void> {
  const settings = await store.get();
  setState({ settings });
  applyTheme(settings.theme);
  syncDrawer();
  updateFilenamePreview();
}

/** 2.2: live sample of the export filename under the Filename Format row. */
function updateFilenamePreview(): void {
  const el = document.getElementById('filename-preview');
  if (el === null) return;
  const { conversation, settings } = getState();
  const template = buildTemplate(settings);
  const name = exportFilename(conversation?.title ?? 'My-chat', 'md', template, {
    source: conversation?.source ?? 'claude',
    dateFormat: settings.dateFormat,
    timeFormat: settings.timeFormat,
  });
  el.textContent = name.replace(/\.md$/, '');
}

function applyTheme(theme: 'light' | 'dark' | 'system'): void {
  document.documentElement.dataset.theme = theme;
}

function syncDrawer(): void {
  const s = getState().settings;
  for (const t of TOGGLES) {
    const el = document.getElementById(t.id) as HTMLInputElement | null;
    if (el !== null) el.checked = s[t.key];
  }
  const set = (id: string, v: string): void => {
    const el = document.getElementById(id) as HTMLInputElement | null;
    if (el !== null) el.value = v;
  };
  set('opt-margins', String(s.marginsMm));
  set('opt-w', String(s.windowW));
  set('opt-s', String(s.strideS));
  set('opt-budget', String(s.tokenBudget));
  set('opt-pdf-endpoint', s.pdfEndpoint);
  set('opt-pdf-jwk', s.pdfServerJwk);
  set('opt-filename-template', s.filenameTemplate);
  set('setting-custom-part', s.customPart);
  // Budget preset chips reflect the active budget
  for (const chip of document.querySelectorAll<HTMLButtonElement>('.budget-chip')) {
    chip.classList.toggle('active', Number(chip.dataset.budget) === s.tokenBudget);
  }
  const themeSel = document.getElementById('opt-theme') as HTMLSelectElement | null;
  if (themeSel !== null) themeSel.value = s.theme;
  const fmtSel = document.getElementById('setting-filename-format') as HTMLSelectElement | null;
  if (fmtSel !== null) fmtSel.value = s.filenameFormat;
  const dateSel = document.getElementById('setting-date-format') as HTMLSelectElement | null;
  if (dateSel !== null) dateSel.value = s.dateFormat;
  const timeSel = document.getElementById('setting-time-format') as HTMLSelectElement | null;
  if (timeSel !== null) timeSel.value = s.timeFormat;
}

export function bindDrawer(store: SettingsStore): void {
  for (const t of TOGGLES) {
    document.getElementById(t.id)?.addEventListener('change', (e) => {
      void store.set({ [t.key]: (e.target as HTMLInputElement).checked }).then(() => hydrateSettings(store));
    });
  }
  const bindNum = (id: string, key: 'marginsMm' | 'windowW' | 'strideS' | 'tokenBudget'): void => {
    document.getElementById(id)?.addEventListener('change', (e) => {
      const v = Number((e.target as HTMLInputElement).value);
      if (Number.isFinite(v)) void store.set({ [key]: v }).then(() => hydrateSettings(store));
    });
  };
  bindNum('opt-margins', 'marginsMm');
  bindNum('opt-w', 'windowW');
  bindNum('opt-s', 'strideS');
  bindNum('opt-budget', 'tokenBudget');

  // Filename Format preset + Custom Part mirror into the effective template.
  document.getElementById('setting-filename-format')?.addEventListener('change', (e) => {
    void store.set({ filenameFormat: (e.target as HTMLSelectElement).value as Settings['filenameFormat'] }).then(() => hydrateSettings(store));
  });
  document.getElementById('setting-custom-part')?.addEventListener('change', (e) => {
    void store.set({ customPart: (e.target as HTMLInputElement).value }).then(() => hydrateSettings(store));
  });

  // Date & Time rendering for the {date} / {time} filename placeholders.
  document.getElementById('setting-date-format')?.addEventListener('change', (e) => {
    const v = (e.target as HTMLSelectElement).value;
    if (v === 'mdy' || v === 'ymd' || v === 'dmy') void store.set({ dateFormat: v }).then(() => hydrateSettings(store));
  });
  document.getElementById('setting-time-format')?.addEventListener('change', (e) => {
    const v = (e.target as HTMLSelectElement).value;
    if (v === '24h' || v === '12h') void store.set({ timeFormat: v }).then(() => hydrateSettings(store));
  });

  // B3: budget preset chips (~1k / ~3k / ~5k / ~10k)
  for (const chip of document.querySelectorAll<HTMLButtonElement>('.budget-chip')) {
    chip.addEventListener('click', () => {
      const v = Number(chip.dataset.budget);
      if (Number.isFinite(v)) void store.set({ tokenBudget: v }).then(() => hydrateSettings(store));
    });
  }

  // B2: filename template
  document.getElementById('opt-filename-template')?.addEventListener('change', (e) => {
    void store.set({ filenameTemplate: (e.target as HTMLInputElement).value }).then(() => hydrateSettings(store));
  });

  document.getElementById('opt-theme')?.addEventListener('change', (e) => {
    const v = (e.target as HTMLSelectElement).value;
    if (v === 'light' || v === 'dark' || v === 'system') void store.set({ theme: v }).then(() => hydrateSettings(store));
  });
  document.getElementById('opt-pdf-endpoint')?.addEventListener('change', (e) => {
    void store.set({ pdfEndpoint: (e.target as HTMLInputElement).value.trim() }).then(() => hydrateSettings(store));
  });
  document.getElementById('opt-pdf-jwk')?.addEventListener('change', (e) => {
    void store.set({ pdfServerJwk: (e.target as HTMLInputElement).value.trim() }).then(() => hydrateSettings(store));
  });
}

/** Compose the effective filename template from the Filename Format preset + Custom Part. */
export function buildTemplate(s: Settings): string {
  switch (s.filenameFormat) {
    case 'title':
      return '{title}';
    case 'date-title':
      return '{date}-{title}';
    default:
      // custom-title: a leading Custom Part segment, unless it's blank.
      const part = s.customPart.trim();
      return part === '' ? '{title}' : `${part}-{title}`;
  }
}

/** 3.6: About footer — version from the shipped manifest, changelog link. */
export function bindAboutFooter(): void {
  const aboutVersion = document.getElementById('about-version');
  if (aboutVersion !== null) {
    const manifest = chrome.runtime.getManifest();
    aboutVersion.textContent = `Distill v${manifest.version}`;
  }
  document.getElementById('about-changelog')?.addEventListener('click', (e) => {
    e.preventDefault();
    window.open(FEEDBACK_URL, '_blank');
  });
}
