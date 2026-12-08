// 2.2 Plain-text exporter: role labels, formatting stripped, code verbatim.
import type { Conversation, Part } from '../model.ts';
import { filteredMessages, timestampOf, type ExportOptions } from './options.ts';

export function partToTxt(p: Part): string {
  switch (p.kind) {
    case 'text':
      return p.text;
    case 'code':
    case 'artifact':
      return p.body;
    case 'chart':
      return p.spec;
    case 'math':
      return p.tex;
    case 'table':
      return [p.header.join('\t'), ...p.rows.map((r) => r.join('\t'))].join('\n');
    case 'thinking':
      return `[thinking] ${p.text}`;
    case 'toolUse':
      return `[tool ${p.name}]\ninput: ${p.input}\noutput: ${p.output}`;
    case 'searchSource':
      return `[source] ${p.title} ${p.url}`;
    case 'image':
      return `[image] ${p.alt || p.src}`;
  }
}

export function exportText(c: Conversation, o: ExportOptions): string {
  const out: string[] = o.includeTitle ? [c.title, ''] : [];
  for (const m of filteredMessages(c, o)) {
    const ts = o.includeTimestamps ? timestampOf(m.createdAt) : '';
    out.push(ts === '' ? (m.role === 'user' ? 'USER:' : 'ASSISTANT:') : `${m.role === 'user' ? 'USER' : 'ASSISTANT'} (${ts}):`, ...m.parts.map(partToTxt), '');
  }
  return out.join('\n');
}
