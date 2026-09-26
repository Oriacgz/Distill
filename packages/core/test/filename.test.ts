// B2 filename templates: placeholders, date/time formats (settings Date & Time), sanitization.
import { describe, expect, it } from 'vitest';

import { exportFilename } from '../src/export/filename.ts';

describe('B2: exportFilename', () => {
  it('passes a plain title through sanitized', () => {
    const name = exportFilename('My Chat: "best" ideas?', 'md');
    expect(name).toMatch(/^[^\\/:*?"<>|]+\.md$/);
    expect(name).not.toContain(':');
    expect(name).not.toContain('"');
  });

  it('renders template placeholders', () => {
    const name = exportFilename('Demo', 'txt', '{title}_{source}', { source: 'chatgpt' });
    expect(name).toBe('Demo_chatgpt.txt');
  });

  it('respects dateFormat for the {date} placeholder', () => {
    const vars = { dateFormat: 'dmy' } as const;
    const name = exportFilename('T', 'md', '{date}', vars);
    // DD-MM-YYYY (sanitized dashes stay)
    expect(name).toMatch(/^\d{2}-\d{2}-\d{4}\.md$/);
    const ymd = exportFilename('T', 'md', '{date}', { dateFormat: 'ymd' });
    expect(ymd).toMatch(/^\d{4}-\d{2}-\d{2}\.md$/);
  });

  it('respects timeFormat for the {time} placeholder', () => {
    const t24 = exportFilename('T', 'md', '{time}', { timeFormat: '24h' });
    expect(t24).toMatch(/^\d{2}-\d{2}-\d{2}\.md$/);
    const t12 = exportFilename('T', 'md', '{time}', { timeFormat: '12h' });
    expect(t12).toMatch(/^\d{1,2}-\d{2}-\d{2}(am|pm)\.md$/);
  });

  it('falls back to the sanitized title when a template produces an empty stem', () => {
    expect(exportFilename('Fallback', 'md', '{source}', { source: '' })).toBe('Fallback.md');
  });
});
