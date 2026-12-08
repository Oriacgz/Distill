// 4.1 Sliding-window chunker. Windows are sized by the cheap estimator (4 chars/token);
// exact counting happens once in 4.6. Frames are offset ranges into the flattened string.
import type { Conversation } from '../model.ts';

export interface ChunkOptions {
  windowTokens: number;
  strideTokens: number;
}

export interface Frame {
  start: number;
  end: number;
}

export interface SegmentOwner {
  msgId: string;
  turn: number;
  role: 'user' | 'assistant';
  part: number;
  filename: string;
}

export interface Flat {
  text: string;
  offsets: number[];
  owners: SegmentOwner[];
}

/** Inverse of the cheap estimator (chars = tokens * 4). */
export const charsFor = (tokens: number): number => tokens * 4;

export function flatten(c: Conversation): Flat {
  const pieces: string[] = [];
  const offsets: number[] = [];
  const owners: SegmentOwner[] = [];
  let pos = 0;
  for (const [index, m] of c.messages.entries()) {
    for (let i = 0; i < m.parts.length; i++) {
      const p = m.parts[i];
      if (p === undefined) continue;
      let body = '';
      let filename = '';
      switch (p.kind) {
        case 'text':
          body = p.text;
          break;
        case 'code':
          body = `\`\`\`${p.lang}\n${p.body}\n\`\`\``;
          filename = p.filename ?? '';
          break;
        case 'artifact':
          body = `\`\`\`\n${p.body}\n\`\`\``;
          filename = p.title;
          break;
        case 'thinking':
          body = `[thinking] ${p.text}`;
          break;
        case 'toolUse':
          body = `[tool ${p.name}] input: ${p.input} output: ${p.output}`;
          break;
        default:
          continue;
      }
      const sep = pieces.length === 0 ? '' : '\n\n';
      pieces.push(sep + body);
      offsets.push(pos + sep.length);
      owners.push({ msgId: m.id, turn: index + 1, role: m.role, part: i, filename });
      pos += sep.length + body.length;
    }
  }
  return { text: pieces.join(''), offsets, owners };
}

function fenceClosed(text: string, end: number): boolean {
  let count = 0;
  let idx = text.indexOf('```');
  while (idx !== -1 && idx < end) {
    count++;
    idx = text.indexOf('```', idx + 3);
  }
  return count % 2 === 0;
}

/** Cut at the nearest safe boundary: end of a code fence, else a blank line, else hard cut. */
export function safeCut(text: string, start: number, end: number): number {
  if (end >= text.length) return text.length;
  if (!fenceClosed(text, end)) {
    const close = text.indexOf('```', end);
    return close === -1 ? text.length : close + 3;
  }
  const soft = text.lastIndexOf('\n\n', end);
  return soft >= start + (end - start) * 0.5 ? soft + 2 : end;
}

export function chunk(flat: Flat, opts: ChunkOptions): Frame[] {
  const win = Math.max(200, charsFor(opts.windowTokens));
  const stride = Math.max(50, charsFor(opts.strideTokens));
  const frames: Frame[] = [];
  let start = 0;
  while (start < flat.text.length) {
    const end = safeCut(flat.text, start, Math.min(flat.text.length, start + win));
    frames.push({ start, end });
    if (end >= flat.text.length) break;
    start = Math.max(start + 1, end - stride);
  }
  return frames;
}
