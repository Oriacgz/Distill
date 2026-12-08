import type { HistoryEntry } from './history.ts';

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function strings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry: unknown) => typeof entry === 'string');
}

function validPart(value: unknown): boolean {
  if (!record(value)) return false;
  switch (value.kind) {
    case 'text':
    case 'thinking': return typeof value.text === 'string';
    case 'code': return typeof value.lang === 'string' && typeof value.body === 'string' &&
      (value.filename === undefined || typeof value.filename === 'string');
    case 'artifact': return [value.id, value.title, value.mime, value.body].every((item) => typeof item === 'string');
    case 'chart': return typeof value.spec === 'string';
    case 'math': return typeof value.tex === 'string' && typeof value.display === 'boolean';
    case 'table': return strings(value.header) && Array.isArray(value.rows) && value.rows.every(strings);
    case 'toolUse': return [value.name, value.input, value.output].every((item) => typeof item === 'string');
    case 'searchSource': return typeof value.title === 'string' && typeof value.url === 'string';
    case 'image': return typeof value.src === 'string' && typeof value.alt === 'string';
    default: return false;
  }
}

function validOptions(value: unknown): boolean {
  if (value === undefined) return true;
  if (!record(value)) return false;
  const flags = ['includeThinking', 'includeToolUse', 'includeSearchSources', 'includeArtifacts', 'includeImages',
    'includeTitle', 'includeConversationLink', 'includeTimestamps', 'toc'];
  return flags.every((flag) => typeof value[flag] === 'boolean') &&
    (value.offlineHtml === undefined || typeof value.offlineHtml === 'boolean') &&
    (value.theme === 'dark' || value.theme === 'light') &&
    (value.colorScheme === 'dark' || value.colorScheme === 'light') &&
    typeof value.marginsMm === 'number' && Number.isFinite(value.marginsMm);
}

function validEntry(value: unknown): value is HistoryEntry {
  if (!record(value) || !record(value.conversation)) return false;
  const c = value.conversation;
  return typeof value.key === 'string' && value.key.length > 0 &&
    typeof value.exportedAt === 'string' && Number.isFinite(Date.parse(value.exportedAt)) &&
    strings(value.formats) && (value.xml === undefined || typeof value.xml === 'string') &&
    (value.conversationKey === undefined || typeof value.conversationKey === 'string') &&
    (value.tokenBudget === undefined || (typeof value.tokenBudget === 'number' && Number.isFinite(value.tokenBudget) && value.tokenBudget > 0)) &&
    validOptions(value.options) && typeof c.id === 'string' && typeof c.title === 'string' &&
    typeof c.source === 'string' && ['chat', 'shared', 'project', 'cowork', 'chatgpt', 'gemini', 'copilot'].includes(c.source) &&
    (c.url === undefined || typeof c.url === 'string') && (c.createdAt === undefined || typeof c.createdAt === 'string') &&
    (c.files === undefined || (Array.isArray(c.files) && c.files.every((file: unknown) => record(file) &&
      [file.path, file.mime, file.content].every((item) => typeof item === 'string')))) &&
    Array.isArray(c.messages) && c.messages.every((message: unknown) => record(message) &&
      typeof message.id === 'string' && (message.role === 'user' || message.role === 'assistant') &&
      (message.createdAt === undefined || typeof message.createdAt === 'string') &&
      Array.isArray(message.parts) && message.parts.every(validPart));
}

export function parseHistoryBackup(text: string): HistoryEntry[] {
  const value: unknown = JSON.parse(text);
  if (!record(value) || value.format !== 'distill-history' || value.version !== 1 ||
    !Array.isArray(value.entries) || !value.entries.every(validEntry)) {
    throw new Error('This file is not a valid Distill history backup (version 1).');
  }
  return value.entries;
}
