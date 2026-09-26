// Shared export filename: sanitize a conversation title into a safe file stem.
// B2: optional template with {title} / {date} / {time} / {source} placeholders.

export interface FilenameVars {
  readonly source?: string;
  /** {date} rendering: Month/Day/Yr, Year-Month-Day, or Day/Month/Year (sanitized). */
  readonly dateFormat?: 'mdy' | 'ymd' | 'dmy';
  /** {time} rendering: 24-hour HH-MM-SS (default) or 12-hour H-MM-SSam/pm. */
  readonly timeFormat?: '24h' | '12h';
}

function sanitize(s: string): string {
  return s.replace(/[^\w-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60);
}

function formatDate(d: Date, format: NonNullable<FilenameVars['dateFormat']>): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  switch (format) {
    case 'ymd': return `${y}-${m}-${day}`;
    case 'dmy': return `${day}-${m}-${y}`;
    default: return `${m}-${day}-${y}`;
  }
}

function formatTime(d: Date, format: NonNullable<FilenameVars['timeFormat']>): string {
  let h = d.getHours();
  const min = String(d.getMinutes()).padStart(2, '0');
  const sec = String(d.getSeconds()).padStart(2, '0');
  if (format === '12h') {
    const suffix = h < 12 ? 'am' : 'pm';
    h = h % 12 === 0 ? 12 : h % 12;
    return `${h}-${min}-${sec}${suffix}`;
  }
  return `${String(h).padStart(2, '0')}-${min}-${sec}`;
}

export function exportFilename(title: string, ext: string, template?: string, vars: FilenameVars = {}): string {
  const safeTitle = sanitize(title) || 'conversation';
  let stem = safeTitle;
  if (template !== undefined && template.includes('{')) {
    const now = new Date();
    const date = formatDate(now, vars.dateFormat ?? 'mdy');
    const time = formatTime(now, vars.timeFormat ?? '24h');
    stem = template
      .replaceAll('{title}', safeTitle)
      .replaceAll('{date}', date)
      .replaceAll('{time}', time)
      .replaceAll('{source}', sanitize(vars.source ?? ''));
    stem = sanitize(stem) || safeTitle;
  }
  return `${stem}.${ext}`;
}
