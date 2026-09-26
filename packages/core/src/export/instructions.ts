// C2: Project-instructions exporter — a Claude `custom-instructions` /
// ChatGPT `about-me`-style plain-text block distilled from a conversation.
// Long conversations (> 8k words) run through the IRS engine (1500-token
// budget) to distill constraints/decisions; short ones get a plain outline.
// Deterministic: no timestamps, no wall-clock reads.
import type { Conversation } from '../model.ts';
import { runEngine } from '../irs/engine.ts';

const LONG_CONV_WORDS = 8_000;
const INSTRUCTION_BUDGET = 1_500;

function countWords(c: Conversation): number {
  let words = 0;
  for (const m of c.messages) {
    for (const p of m.parts) {
      const text =
        p.kind === 'text' ? p.text :
        p.kind === 'code' ? p.body :
        p.kind === 'artifact' ? p.body :
        p.kind === 'thinking' ? p.text : '';
      if (text !== '') words += text.split(/\s+/).filter(Boolean).length;
    }
  }
  return words;
}

function xmlToInstructions(xml: string): string[] {
  const lines: string[] = [];
  const rules = [...xml.matchAll(/<rule id="[^"]*">([\s\S]*?)<\/rule>/g)].map((m) => m[1] ?? '');
  const decisions = [...xml.matchAll(/<decision[^>]*>([\s\S]*?)<\/decision>/g)].map((m) => m[1] ?? '');
  const properties = [...xml.matchAll(/<property name="([^"]*)">([\s\S]*?)<\/property>/g)];
  for (const r of rules.slice(0, 8)) lines.push(`- Follow: ${r}`);
  for (const [name, val] of properties.slice(0, 8)) lines.push(`- ${name}: ${val}`);
  for (const d of decisions.slice(0, 5)) lines.push(`- Prior decision: ${d}`);
  return lines;
}

function outline(c: Conversation): string[] {
  const lines: string[] = [];
  for (const m of c.messages) {
    if (m.role !== 'user') continue;
    for (const p of m.parts) {
      if (p.kind !== 'text') continue;
      for (const sentence of p.text.split(/(?<=[.!?])\s+/)) {
        const s = sentence.trim();
        if (s.length >= 25 && !s.endsWith('?')) lines.push(`- ${s}`);
      }
    }
  }
  return lines.slice(0, 10);
}

export function exportProjectInstructions(c: Conversation): string {
  const bullets = countWords(c) > LONG_CONV_WORDS ? distillViaEngine(c) : outline(c);
  const body = bullets.length > 0 ? bullets.join('\n') : '- (No durable instructions found in this conversation.)';
  return [
    '# Project Instructions',
    '',
    `# Context: distilled from "${c.title}" (${c.source})`,
    '',
    'You are a senior engineer continuing this project. Treat these as standing decisions and constraints:',
    '',
    body,
    '',
    'When implementing, prefer these choices over generic best practices.',
    '',
  ].join('\n');
}

function distillViaEngine(c: Conversation): string[] {
  const run = runEngine(c, { budgetTokens: INSTRUCTION_BUDGET });
  if (run.type === 'conflict') return outline(c);
  return xmlToInstructions(run.xml);
}
