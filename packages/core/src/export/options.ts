// Shared export options: part-type toggles honored by every exporter.
import type { Conversation, Message } from '../model.ts';

export interface ExportOptions {
  includeThinking: boolean;
  includeToolUse: boolean;
  includeSearchSources: boolean;
  includeArtifacts: boolean;
  includeImages: boolean;
  /** HTML embeds existing raster data URLs and omits remote images in offline mode. */
  offlineHtml?: boolean;
  printLayout?: boolean;
  /** Document heading / title line (Markdown `#`, txt first line, HTML `<h1>`). */
  includeTitle: boolean;
  /** 2.5: styled-HTML color scheme; PDF already carries its own `theme`. */
  colorScheme: 'light' | 'dark';
  /** 2.6: conversation URL in front matter / HTML header (needs Conversation.url). */
  includeConversationLink: boolean;
  /** 2.6: per-message HH:MM timestamps (needs Message.createdAt). */
  includeTimestamps: boolean;
}

export const defaultExportOptions: ExportOptions = {
  includeThinking: true,
  includeToolUse: true,
  includeSearchSources: true,
  includeArtifacts: true,
  includeImages: true,
  includeTitle: true,
  colorScheme: 'light',
  includeConversationLink: false,
  includeTimestamps: false,
};

const keeps: Record<Exclude<keyof ExportOptions, 'includeTitle' | 'colorScheme' | 'includeConversationLink' | 'includeTimestamps' | 'offlineHtml' | 'printLayout'>, string> = {
  includeThinking: 'thinking',
  includeToolUse: 'toolUse',
  includeSearchSources: 'searchSource',
  includeArtifacts: 'artifact',
  includeImages: 'image',
};

/** Part-kind toggles only — the rest are document-level flags, not part filters. */
type PartToggle = Exclude<keyof ExportOptions, 'includeTitle' | 'colorScheme' | 'includeConversationLink' | 'includeTimestamps' | 'offlineHtml' | 'printLayout'>;

/** 2.6: HH:MM suffix for message timestamps (24h, local time of the ISO stamp). */
export function timestampOf(iso: string | undefined): string {
  if (iso === undefined) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

/** Single pass: keep messages that still have at least one part after filtering. */
export function filteredMessages(c: Conversation, o: Pick<ExportOptions, PartToggle>): Message[] {
  const toggles: readonly PartToggle[] = ['includeThinking', 'includeToolUse', 'includeSearchSources', 'includeArtifacts', 'includeImages'];
  const skip = new Set<string>();
  for (const k of toggles) {
    if (!o[k]) skip.add(keeps[k]);
  }
  const out: Message[] = [];
  for (const m of c.messages) {
    const parts = skip.size === 0 ? m.parts : m.parts.filter((p) => !skip.has(p.kind));
    if (parts.length > 0) out.push({ ...m, parts });
  }
  return out;
}
