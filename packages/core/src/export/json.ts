// 2.3.1 JSON exporter: the canonical model serialized directly, no transformation layer.
import type { Conversation } from '../model.ts';
import { filteredMessages, type ExportOptions } from './options.ts';

export function exportJson(c: Conversation, o: ExportOptions): string {
  const payload = { ...c, messages: filteredMessages(c, o) };
  if (!o.includeConversationLink) delete payload.url;
  return JSON.stringify(payload, null, 2);
}
