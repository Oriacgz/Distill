// C1: Self-contained HTML exporter. One file, inline styles, no scripts, no deps.
// Code gets a small regex highlighter for the 6 most common languages; everything
// else renders plain. All dynamic content is HTML-escaped — never trust the source.
// Each platform's exports carry that platform's visual identity (theme).
import type { Conversation, Part, Source } from '../model.ts';
import { filteredMessages, defaultExportOptions, timestampOf, type ExportOptions } from './options.ts';

/** Per-platform visual identity for exports. */
export interface SourceTheme {
  readonly name: string;
  readonly accent: string;
  readonly accentSoft: string;
  readonly userBg: string;
  readonly assistantBg: string;
  readonly surface: string;
  readonly border: string;
  readonly metaText: string;
  readonly bodyText: string;
}

/** 2.5: dark variants — same identity (accent/badge), dark surfaces. */
const DARK_THEMES: Record<Source, SourceTheme> = {
  chat: {
    name: 'Claude',
    accent: '#e8956f',
    accentSoft: 'rgba(232, 149, 111, 0.16)',
    userBg: '#26241f',
    assistantBg: '#1f1d1a',
    surface: '#1a1917',
    border: '#3a362f',
    metaText: '#a8a094',
    bodyText: '#ece9e2',
  },
  shared: { name: 'Claude (shared)', accent: '#e8956f', accentSoft: 'rgba(232, 149, 111, 0.16)', userBg: '#26241f', assistantBg: '#1f1d1a', surface: '#1a1917', border: '#3a362f', metaText: '#a8a094', bodyText: '#ece9e2' },
  project: { name: 'Claude Projects', accent: '#e8956f', accentSoft: 'rgba(232, 149, 111, 0.16)', userBg: '#26241f', assistantBg: '#1f1d1a', surface: '#1a1917', border: '#3a362f', metaText: '#a8a094', bodyText: '#ece9e2' },
  cowork: { name: 'Claude Cowork', accent: '#e8956f', accentSoft: 'rgba(232, 149, 111, 0.16)', userBg: '#26241f', assistantBg: '#1f1d1a', surface: '#1a1917', border: '#3a362f', metaText: '#a8a094', bodyText: '#ece9e2' },
  chatgpt: {
    name: 'ChatGPT',
    accent: '#19c39c',
    accentSoft: 'rgba(25, 195, 156, 0.14)',
    userBg: '#242424',
    assistantBg: '#1d1d1d',
    surface: '#181818',
    border: '#333333',
    metaText: '#acacac',
    bodyText: '#ececec',
  },
  gemini: {
    name: 'Gemini',
    accent: '#8ab4f8',
    accentSoft: 'rgba(138, 180, 248, 0.14)',
    userBg: '#1e2430',
    assistantBg: '#191e28',
    surface: '#14181f',
    border: '#2d3542',
    metaText: '#9aa0a6',
    bodyText: '#e3e3e3',
  },
  copilot: {
    name: 'Copilot',
    accent: '#4da3e8',
    accentSoft: 'rgba(77, 163, 232, 0.14)',
    userBg: '#20262d',
    assistantBg: '#1b2026',
    surface: '#161b21',
    border: '#303842',
    metaText: '#8f98a1',
    bodyText: '#e8ecef',
  },
};

const THEMES: Record<Source, SourceTheme> = {
  // Claude: warm terracotta on cream.
  chat: {
    name: 'Claude',
    accent: '#d97757',
    accentSoft: 'rgba(217, 119, 87, 0.12)',
    userBg: '#f4f0eb',
    assistantBg: '#faf9f5',
    surface: '#faf9f5',
    border: '#e5e0d8',
    metaText: '#8a8378',
    bodyText: '#1f1e1d',
  },
  shared: {
    name: 'Claude (shared)',
    accent: '#d97757',
    accentSoft: 'rgba(217, 119, 87, 0.12)',
    userBg: '#f4f0eb',
    assistantBg: '#faf9f5',
    surface: '#faf9f5',
    border: '#e5e0d8',
    metaText: '#8a8378',
    bodyText: '#1f1e1d',
  },
  project: {
    name: 'Claude Projects',
    accent: '#d97757',
    accentSoft: 'rgba(217, 119, 87, 0.12)',
    userBg: '#f4f0eb',
    assistantBg: '#faf9f5',
    surface: '#faf9f5',
    border: '#e5e0d8',
    metaText: '#8a8378',
    bodyText: '#1f1e1d',
  },
  cowork: {
    name: 'Claude Cowork',
    accent: '#d97757',
    accentSoft: 'rgba(217, 119, 87, 0.12)',
    userBg: '#f4f0eb',
    assistantBg: '#faf9f5',
    surface: '#faf9f5',
    border: '#e5e0d8',
    metaText: '#8a8378',
    bodyText: '#1f1e1d',
  },
  // ChatGPT: cool gray-green on white.
  chatgpt: {
    name: 'ChatGPT',
    accent: '#10a37f',
    accentSoft: 'rgba(16, 163, 127, 0.1)',
    userBg: '#f7f7f8',
    assistantBg: '#ffffff',
    surface: '#ffffff',
    border: '#e4e4e7',
    metaText: '#8e8ea0',
    bodyText: '#353740',
  },
  // Gemini: Google blue-purple gradient family.
  gemini: {
    name: 'Gemini',
    accent: '#1a73e8',
    accentSoft: 'rgba(26, 115, 232, 0.1)',
    userBg: '#eef3fc',
    assistantBg: '#f8fafd',
    surface: '#f8fafd',
    border: '#dde3ea',
    metaText: '#5f6368',
    bodyText: '#202124',
  },
  // Copilot: Microsoft/Google-blue hybrid; Copilot's brand sits between.
  copilot: {
    name: 'Copilot',
    accent: '#0f6cbd',
    accentSoft: 'rgba(15, 108, 189, 0.1)',
    userBg: '#eff6fc',
    assistantBg: '#fafbfc',
    surface: '#fafbfc',
    border: '#dce4ec',
    metaText: '#616161',
    bodyText: '#242424',
  },
};

/** Theme for a conversation source; unknown sources fall back to neutral Claude. */
export function themeForSource(source: Source, colorScheme: 'light' | 'dark' = 'light'): SourceTheme {
  const table = colorScheme === 'dark' ? DARK_THEMES : THEMES;
  return table[source] ?? (table.chat as SourceTheme);
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// ── Hand-rolled highlighter (ts/js/py/go/rs/sql) ─────────────────────────────

interface LangRule {
  readonly keywords: RegExp;
  readonly comment: RegExp;
  readonly string: RegExp;
}

const LANG_RULES: Record<string, LangRule> = {
  ts: {
    keywords: /\b(?:import|export|from|const|let|var|function|return|if|else|for|while|switch|case|break|continue|new|class|extends|implements|interface|type|enum|async|await|try|catch|finally|throw|typeof|instanceof|in|of|default|null|undefined|true|false|this|super|static|public|private|protected|readonly|as|void|never|unknown|any|string|number|boolean)\b/g,
    comment: /\/\/[^\n]*|\/\*[\s\S]*?\*\//g,
    string: /`(?:[^`\\]|\\.)*`|'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"/g,
  },
  js: null as unknown as LangRule, // alias filled below
  python: {
    keywords: /\b(?:def|class|return|if|elif|else|for|while|import|from|as|with|try|except|finally|raise|lambda|pass|break|continue|and|or|not|in|is|None|True|False|self|global|nonlocal|yield|async|await)\b/g,
    comment: /#[^\n]*/g,
    string: /'''[\s\S]*?'''|"""[\s\S]*?"""|'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"/g,
  },
  go: {
    keywords: /\b(?:package|import|func|return|if|else|for|range|switch|case|default|break|continue|go|defer|chan|select|var|const|type|struct|interface|map|nil|true|false|make|new)\b/g,
    comment: /\/\/[^\n]*|\/\*[\s\S]*?\*\//g,
    string: /`(?:[^`])*`|'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"/g,
  },
  rust: {
    keywords: /\b(?:fn|let|mut|const|static|if|else|match|loop|while|for|in|return|break|continue|struct|enum|trait|impl|pub|use|mod|crate|self|Self|where|async|await|move|ref|dyn|true|false|unsafe|as)\b/g,
    comment: /\/\/[^\n]*|\/\*[\s\S]*?\*\//g,
    string: /"(?:[^"\\]|\\.)*"/g,
  },
  sql: {
    keywords: /\b(?:SELECT|FROM|WHERE|INSERT|INTO|VALUES|UPDATE|SET|DELETE|CREATE|TABLE|ALTER|DROP|INDEX|JOIN|LEFT|RIGHT|INNER|OUTER|ON|GROUP|BY|ORDER|HAVING|LIMIT|OFFSET|AS|AND|OR|NOT|NULL|PRIMARY|KEY|FOREIGN|REFERENCES|DISTINCT|COUNT|SUM|AVG|MIN|MAX|CASE|WHEN|THEN|END|UNION|ALL|EXISTS|BETWEEN|LIKE|IN)\b/gi,
    comment: /--[^\n]*/g,
    string: /'(?:[^'\\\n]|\\.)*'/g,
  },
};

// Language aliases: one rule set, many spellings.
const ALIASES: Record<string, string> = {
  typescript: 'ts', tsx: 'ts', jsx: 'js', javascript: 'js', mjs: 'js', cjs: 'js',
  py: 'python', python3: 'python',
  golang: 'go', rs: 'rust',
  plsql: 'sql', mysql: 'sql', postgres: 'sql', postgresql: 'sql',
};

LANG_RULES.js = LANG_RULES.ts as LangRule;

function highlightSpan(cls: string, text: string): string {
  return `<span class="tok-${cls}">${escapeHtml(text)}</span>`;
}

/** Escape-first highlighter: tokenize on the RAW text, escape each chunk as emitted. */
function highlight(code: string, lang: string): string {
  const canonical = ALIASES[lang.toLowerCase()] ?? lang.toLowerCase();
  const rules = LANG_RULES[canonical];
  if (rules === undefined) return escapeHtml(code);

  // Collect non-overlapping string/comment tokens first (they win over keywords),
  // then keyword-match only the gaps between them.
  type Tok = { start: number; end: number; cls: string };
  const tokens: Tok[] = [];
  for (const [re, cls] of [[rules.string, 'str'], [rules.comment, 'com']] as [RegExp, string][]) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(code)) !== null) {
      if (m[0] === '') { re.lastIndex++; continue; }
      tokens.push({ start: m.index, end: m.index + m[0].length, cls });
    }
  }
  tokens.sort((a, b) => a.start - b.start);
  // Drop overlapping matches (earliest, longest wins).
  const clean: Tok[] = [];
  for (const t of tokens) {
    const last = clean[clean.length - 1];
    if (last === undefined || t.start >= last.end) clean.push(t);
  }

  let out = '';
  let pos = 0;
  const kw = new RegExp(rules.keywords.source, rules.keywords.flags);
  for (const t of clean) {
    if (t.start > pos) out += highlightKeywords(code.slice(pos, t.start), kw);
    out += highlightSpan(t.cls, code.slice(t.start, t.end));
    pos = t.end;
  }
  if (pos < code.length) out += highlightKeywords(code.slice(pos), kw);
  return out;
}

function highlightKeywords(chunk: string, kw: RegExp): string {
  let out = '';
  let pos = 0;
  kw.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = kw.exec(chunk)) !== null) {
    out += escapeHtml(chunk.slice(pos, m.index));
    out += highlightSpan('kw', m[0] ?? '');
    pos = m.index + m[0].length;
    if (m[0] === '') kw.lastIndex++;
  }
  out += escapeHtml(chunk.slice(pos));
  return out;
}

// ── Parts → HTML ─────────────────────────────────────────────────────────────

/** Theme-driven stylesheet: every color comes from the source's brand palette. */
function themeCss(t: SourceTheme, colorScheme: 'light' | 'dark' = 'light'): string {
  return `:root{color-scheme:${colorScheme};--aice-accent:${t.accent};--aice-accent-soft:${t.accentSoft}}
body{font-family:ui-sans-serif,system-ui,sans-serif;max-width:860px;margin:0 auto;padding:2rem;line-height:1.6;color:${t.bodyText};background:${t.surface}}
header.meta{border-bottom:2px solid ${t.accent};margin-bottom:1.5rem;padding-bottom:.75rem;color:${t.metaText};font-size:.9rem}
header.meta h1{color:${t.bodyText};margin:0 0 .25rem;font-size:1.5rem}
header.meta .source-badge{display:inline-block;background:${t.accentSoft};color:${t.accent};border-radius:999px;padding:.1rem .6rem;font-size:.72rem;font-weight:600;letter-spacing:.04em;text-transform:uppercase;vertical-align:middle;margin-left:.4rem}
section.msg{margin:1.25rem 0;padding:.75rem 1rem;border-radius:8px;border-left:3px solid transparent}
section.msg.user{background:${t.userBg};border-left-color:${t.accent}}
section.msg.assistant{background:${t.assistantBg}}
.role{font-size:.75rem;text-transform:uppercase;letter-spacing:.05em;color:${t.metaText};margin-bottom:.4rem}
section.msg.user .role{color:${t.accent}}
pre{background:#16181d;color:#e6e6e6;padding:.9rem 1rem;border-radius:6px;overflow-x:auto;font-size:.85rem;line-height:1.5}
pre .tok-kw{color:#c792ea}
pre .tok-str{color:#a5d6a7}
pre .tok-com{color:#6a737d;font-style:italic}
table{border-collapse:collapse;margin:.5rem 0}
th,td{border:1px solid ${t.border};padding:.35rem .6rem}
th{background:${t.userBg}}
details.thinking{border-left:3px solid ${t.border};padding:.25rem .75rem;margin:.5rem 0;color:${t.metaText};background:${t.surface}}
details.thinking summary{cursor:pointer;font-size:.8rem;color:${t.metaText}}
blockquote.src{border-left:3px solid ${t.accent};margin:.5rem 0;padding:.25rem .75rem;background:${t.accentSoft};font-size:.9rem}
blockquote.src a{color:${t.accent}}
figure.artifact,figure.chart,figure.math{margin:.5rem 0;padding:.5rem .75rem;background:${t.userBg};border-radius:6px}
figure.math figcaption,figure.chart figcaption{font-size:.75rem;color:${t.metaText};text-transform:uppercase;letter-spacing:.05em;margin-bottom:.25rem}
img{max-width:100%;border-radius:4px}`;
}

function webUrl(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? escapeHtml(url.href) : null;
  } catch {
    return null;
  }
}

function partToHtml(p: Part, offline: boolean): string {
  switch (p.kind) {
    case 'text':
      return `<p>${escapeHtml(p.text)}</p>`;
    case 'code': {
      const lang = escapeHtml(p.lang || '');
      return `<pre><code data-lang="${lang}">${highlight(p.body, p.lang)}</code></pre>`;
    }
    case 'math': {
      const tex = escapeHtml(p.tex);
      return p.display
        ? `<figure class="math"><figcaption>math</figcaption><code>$$${tex}$$</code></figure>`
        : `<code>$${tex}$</code>`;
    }
    case 'table': {
      const head = `<tr>${p.header.map((h) => `<th>${escapeHtml(h)}</th>`).join('')}</tr>`;
      const rows = p.rows.map((r) => `<tr>${r.map((c) => `<td>${escapeHtml(c)}</td>`).join('')}</tr>`).join('');
      return `<table><thead>${head}</thead><tbody>${rows}</tbody></table>`;
    }
    case 'chart':
      return `<figure class="chart"><figcaption>chart</figcaption><pre><code>${escapeHtml(p.spec)}</code></pre></figure>`;
    case 'artifact':
      return `<figure class="artifact"><pre><code>${escapeHtml(p.body)}</code></pre></figure>`;
    case 'thinking':
      return `<details class="thinking"><summary>thinking</summary><p>${escapeHtml(p.text)}</p></details>`;
    case 'toolUse':
      return `<details class="thinking"><summary>tool: ${escapeHtml(p.name)}</summary><pre><code>input: ${escapeHtml(p.input)}\n\noutput: ${escapeHtml(p.output)}</code></pre></details>`;
    case 'searchSource': {
      const url = webUrl(p.url);
      const title = escapeHtml(p.title);
      return `<blockquote class="src">${url === null ? title : `<a href="${url}">${title}</a>`}</blockquote>`;
    }
    case 'image':
      if (offline && !/^data:image\/(?:png|jpe?g|gif|webp|avif);base64,/i.test(p.src)) {
        return '<p>[Image omitted from offline export] ' + escapeHtml(p.alt) + '</p>';
      }
      return `<img src="${escapeHtml(p.src)}" alt="${escapeHtml(p.alt)}" />`;
  }
}

export function exportHtml(c: Conversation, o: ExportOptions = defaultExportOptions): string {
  const date = c.createdAt !== undefined ? escapeHtml(c.createdAt) : '';
  const sourceUrl = o.includeConversationLink && c.url !== undefined ? webUrl(c.url) : null;
  const link = sourceUrl === null ? '' : ` <a href="${sourceUrl}">view original</a>`;
  const theme = themeForSource(c.source, o.colorScheme);
  const msgs = filteredMessages(c, o)
    .map((m) => {
      const ts = o.includeTimestamps ? timestampOf(m.createdAt) : '';
      const time = ts === '' ? '' : ` <time>${escapeHtml(ts)}</time>`;
      return `<section class="msg ${m.role}">\n  <div class="role">${m.role === 'user' ? 'User' : 'Assistant'}${time}</div>\n  ${m.parts.map((part) => partToHtml(part, o.offlineHtml === true)).join('\n  ')}\n</section>`;
    })
    .join('\n');
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8" />',
    ...(o.offlineHtml === true ? [`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">`] : []),
    `<title>${escapeHtml(c.title)}</title>`,
    `<style>${themeCss(theme, o.colorScheme)}</style>`,
    ...(o.printLayout === true ? [`<style>
      .print-help { margin: 1rem auto; max-width: 56rem; padding: 0 1rem; }
      @media print {
        @page { margin: 15mm; }
        body { background: white; color: black; }
        .print-help { display: none; }
        pre, code { white-space: pre-wrap; overflow-wrap: anywhere; }
        h1, .role { break-after: avoid; }
        img, tr { break-inside: avoid; }
      }
    </style>`] : []),
    '</head>',
    '<body>',
    ...(o.printLayout === true ? ['<p class="print-help">Open your browser’s Print dialog and choose Save as PDF.</p>'] : []),
    o.includeTitle
      ? `<header class="meta"><h1>${escapeHtml(c.title)} <span class="source-badge">${escapeHtml(theme.name)}</span></h1>${date !== '' ? `<time>${date}</time>` : ''} <span>source: ${escapeHtml(c.source)}</span>${link}</header>`
      : '',
    msgs,
    '</body>',
    '</html>',
    '',
  ].join('\n');
}
