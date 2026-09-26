// IRS output as a first-class Markdown export: wraps the compacted
// <SYSTEM_MEMORY_FILE> XML in a token-efficient Markdown document.
// Pure function. Deliberately imports NO tokenizer: the panel bundle must stay
// free of tiktoken tables, so the footer uses the cheap 4-chars/token estimator
// (the same heuristic as the IRS chunker).

/** Cheap estimator inverse: chars = tokens * 4. */
const estimateTokens = (s: string): number => Math.ceil(s.length / 4);

export function exportIrsMarkdown(xml: string, title: string): string {
  const lines: string[] = [];
  lines.push(`# ${title}`);
  lines.push('');
  lines.push('Compacted system memory (AI Chat Exporter IRS engine):');
  lines.push('');
  lines.push('```xml');
  lines.push(xml);
  lines.push('```');
  lines.push('');
  lines.push(`_~${estimateTokens(xml)} tokens (est.)_`);
  lines.push('');
  return lines.join('\n');
}
