// 4.2 Lexical pruning. Patterns compiled once at module load; only plain prose is
// touched — code fences, tables, math and user directives are structurally protected.
const FILLER =
  /\b(?:as an ai|let me know if|sure, let me|i hope this helps|thank you, that worked|feel free to|happy to help|hope that helps|of course!?)\b[^.!?\n]*[.!?]?\s*/gi;

export const DIRECTIVE =
  /\b(?:must have|must not|do not|don't|never|always|requirement|needs to|has to|use \S+ for \S+)\b/i;

const NEGATION = /\b(?:do not|don't|never|no longer|stop)\b/i;

export const isNegation = (s: string): boolean => NEGATION.test(s);

/** Strip filler boilerplate from one prose string (never code/tables — callers ensure that). */
export function pruneText(text: string): string {
  return text.replace(FILLER, '').trim();
}

/** Sentence splitter: single regex pass, keeps punctuation. */
export function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+\n?/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}
