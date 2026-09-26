// 2.3.2 CSV exporter: one row per message part, RFC 4180 escaping, UTF-8 BOM.
import type { Conversation, Message } from '../model.ts';
import { filteredMessages, timestampOf, type ExportOptions } from './options.ts';

export function csvField(s: string): string {
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function csvRow(fields: string[]): string {
  return fields.map(csvField).join(',');
}

/** Minimal RFC 4180 reader (shared by round-trip tests and the future verification panel). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i] ?? '';
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
    } else if (ch === '"' && field === '') quoted = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function contentOf(p: Message['parts'][number]): string {
  switch (p.kind) {
    case 'text':
      return p.text;
    case 'code':
      return p.body;
    case 'math':
      return p.tex;
    case 'table':
      return [p.header.join('\t'), ...p.rows.map((r) => r.join('\t'))].join('\n');
    case 'chart':
      return p.spec;
    case 'artifact':
      return p.body;
    case 'thinking':
      return p.text;
    case 'toolUse':
      return `input: ${p.input}\noutput: ${p.output}`;
    case 'searchSource':
      return `${p.title} ${p.url}`;
    case 'image':
      return `${p.alt} ${p.src}`;
  }
}

export function exportCsv(c: Conversation, o: ExportOptions): Uint8Array {
  const withTs = o.includeTimestamps;
  const lines: string[] = [csvRow(withTs ? ['messageId', 'role', 'timestamp', 'type', 'content'] : ['messageId', 'role', 'type', 'content'])];
  for (const m of filteredMessages(c, o)) {
    const ts = withTs ? timestampOf(m.createdAt) : '';
    for (const p of m.parts) {
      lines.push(csvRow(withTs ? [m.id, m.role, ts, p.kind, contentOf(p)] : [m.id, m.role, p.kind, contentOf(p)]));
    }
  }
  // UTF-8 BOM so Excel detects the encoding.
  const bom = new Uint8Array([0xef, 0xbb, 0xbf]);
  const body = new TextEncoder().encode(`${lines.join('\r\n')}\r\n`);
  const out = new Uint8Array(bom.length + body.length);
  out.set(bom);
  out.set(body, bom.length);
  return out;
}
