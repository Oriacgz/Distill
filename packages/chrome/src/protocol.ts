// One request/response type per action; structured-clone-safe payloads only.
import type { Conversation } from '@aice/core';

export type SourceKind = 'chat' | 'shared' | 'project' | 'cowork' | 'chatgpt' | 'gemini' | 'copilot' | 'unknown';

export type ContentRequest =
  | { type: 'detect' }
  | { type: 'getConversation'; lazy: boolean; requestId: string }
  | { type: 'cancelCapture'; requestId: string };

export type CaptureStatus = 'visible' | 'unverified' | 'limited';

export type ContentResponse =
  | { type: 'detect'; source: SourceKind }
  | { type: 'getConversation'; conversation: Conversation; capture?: CaptureStatus }
  | { type: 'error'; message: string; drift?: boolean };

export type Progress = { done: number; total: number };

export type SelectionPreset = 'all' | 'user' | 'assistant' | 'none';
export const presetKey = (tabId: number): string => 'aice_preset:' + tabId;

export type IrsRequest =
  | { type: 'start'; conversation: Conversation; budgetTokens: number; review?: boolean }
  | { type: 'resolve'; choices: Record<string, string> }
  | { type: 'fit'; pinnedIds: string[] };

export interface ReviewItem {
  id: string;
  kind: 'rule' | 'decision' | 'requirement';
  statement: string;
  turn?: number | undefined;
  trim: 'kept' | 'shortened' | 'removed';
}

/** Structurally-tracked pruning action, for the panel's trim diff view. */
export type WireTrimmedItem = { kind: 'requirement' | 'decision' | 'comment' | 'elaboration'; statement: string; strategy: number };

export type IrsResponse =
  | { type: 'progress'; done: number; total: number }
  | { type: 'conflicts'; conflicts: { key: string; history: { value: string; turn: number; sourceMsg?: string | undefined }[] }[] }
  | { type: 'review'; items: ReviewItem[] }
  | { type: 'done'; xml: string; tokensIn: number; tokensOut: number; trimmed: string[]; trimmedItems: WireTrimmedItem[]; warning: string | null }
  | { type: 'error'; message: string };


