// 2.1 Markdown exporter: front matter, fences, math, pipe tables, images.
import type { Conversation, Part } from '../model.ts';
import { filteredMessages, timestampOf, type ExportOptions } from './options.ts';

function partToMd(p: Part): string {
  switch (p.kind) {
    case 'text':
      return p.text;
    case 'code':
      return `\`\`\`${p.lang}\n${p.body}\n\`\`\``;
    case 'math':
      return p.display ? `$$\n${p.tex}\n$$` : `$${p.tex}$`;
    case 'table': {
      const head = `| ${p.header.join(' | ')} |`;
      const sep = `| ${p.header.map(() => '---').join(' | ')} |`;
      const rows = p.rows.map((r) => `| ${r.join(' | ')} |`);
      return [head, sep, ...rows].join('\n');
    }
    case 'chart':
      return `\`\`\`\n${p.spec}\n\`\`\``;
    case 'artifact':
      return `\`\`\`\n${p.body}\n\`\`\``;
    case 'thinking':
      return `> [!thinking]\n> ${p.text.replace(/\n/g, '\n> ')}`;
    case 'toolUse':
      return `\`tool: ${p.name}\`\n\nInput:\n\n\`\`\`\n${p.input}\n\`\`\`\n\nOutput:\n\n\`\`\`\n${p.output}\n\`\`\``;
    case 'searchSource':
      return `- [${p.title}](${p.url})`;
    case 'image':
      return `![${p.alt}](${p.src})`;
  }
}

export function exportMarkdown(c: Conversation, o: ExportOptions): string {
  const fm = ['---', `title: ${JSON.stringify(c.title)}`];
  if (c.createdAt !== undefined) fm.push(`date: ${JSON.stringify(c.createdAt)}`);
  if (o.includeConversationLink && c.url !== undefined) fm.push(`url: ${JSON.stringify(c.url)}`);
  fm.push(`source: ${c.source}`, '---', '');
  const body: string[] = [];
  if (o.includeTitle) body.push(`# ${c.title}`, '');
  for (const m of filteredMessages(c, o)) {
    const ts = o.includeTimestamps ? timestampOf(m.createdAt) : '';
    const label = m.role === 'user' ? 'User' : 'Assistant';
    body.push(ts === '' ? `## ${label}` : `## ${label} (${ts})`, '', ...m.parts.map(partToMd), '');
  }
  return [...fm, ...body].join('\n');
}
