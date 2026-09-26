// Source detection from URL + page shell. Reads location once; one query per signal.
import type { SourceKind } from '../protocol.ts';
import { chatSelectors as S } from './selectors.ts';

export function detectSource(url: URL, doc: Document): SourceKind {
  if (url.pathname.startsWith('/share/')) return 'shared';
  if (doc.querySelector('[data-testid="project-nav"]') !== null) return 'project';
  if (doc.querySelector('[data-testid="agent-step"]') !== null) return 'cowork';
  if (
    doc.querySelector(S.userTurn) !== null ||
    doc.querySelector(S.assistantTurn) !== null
  ) {
    return 'chat';
  }
  return 'unknown';
}
