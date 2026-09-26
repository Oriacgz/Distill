// Cheap token estimator for UI displays and chunk-boundary decisions (IRS 4.1.1).
// The exact tokenizer (js-tiktoken) is reserved for the final budget check only (4.6).

/** Cheap estimate: ~4 chars/token for prose, 3.6 for code-heavy text. */
export function estimateTokens(text: string, codeHeavy = false): number {
  return Math.ceil(text.length / (codeHeavy ? 3.6 : 4));
}
