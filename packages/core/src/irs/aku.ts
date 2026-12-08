// 4.3 Atomic Knowledge Units: schema, deterministic scoring, extraction rules.
import type { Conversation, AtomicKnowledgeUnit, CodeAssetAKU } from '../model.ts';
import { flatten, type Flat, type SegmentOwner } from './chunker.ts';
import { DIRECTIVE, pruneText, sentences } from './prune.ts';

export type AkuKind = 'constraint' | 'requirement' | 'architecture' | 'code' | 'decision' | 'config';

export interface RankingWeights {
  directive: number;
  declaration: number;
  userBonus: number;
  recency: number;
}

export const DEFAULT_WEIGHTS: RankingWeights = { directive: 30, declaration: 25, userBonus: 15, recency: 10 };

export function rankAku(
  base: number,
  kind: AkuKind,
  turn: number,
  totalTurns: number,
  role: 'user' | 'assistant',
  w: RankingWeights = DEFAULT_WEIGHTS,
): number {
  let score = base;
  if (kind === 'constraint') score += w.directive;
  if (kind === 'architecture' || kind === 'code') score += w.declaration;
  if (role === 'user') score += w.userBonus;
  score += Math.round((turn / Math.max(1, totalTurns)) * w.recency);
  return score;
}

/** Stable sort: score desc, then turn asc, then insertion order. */
export function stableSort(akus: AtomicKnowledgeUnit[]): AtomicKnowledgeUnit[] {
  return akus
    .map((a, i) => ({ a, i }))
    .sort((x, y) => y.a.score - x.a.score || (x.a.turn ?? 0) - (y.a.turn ?? 0) || x.i - y.i)
    .map(({ a }) => a);
}

const DECISION = /\b(?:let's go with|we'll use|going with|decided|chose|chosen|agreed on)\b/i;
// Mid-sentence capable: "Actually database: mysql" must still register as a config statement.
const CONFIG_LINE = /(?:^|\s)([\w.-]+)\s*[:=]\s*(\S.*)$/;
const PATH = /(?:^|\s)([\w./-]+\.(?:ts|tsx|js|jsx|py|go|rs|java|sql|json|ya?ml|md))\b/;
const FILLER = /^(?:hello|hi|hey|thanks|thank you|good morning|good evening|great|awesome|please\b|can you\b|could you\b|would you\b|how do i\b|how does\b|what do you think|is it possible\b|let me know\b)/i;
const DESIGN_SIGNAL = /\b(?:should|must|need|require|expect|want|support|feature|allow|implement|handle|provide|ensure|include|enable|display|design|spec|api|endpoint|schema|database|auth|deploy|rate limit|retries|pipeline|architecture|contract|parameter)\b/i;

let akuSeq = 0;
function nextId(): string {
  return `aku${(akuSeq += 1)}`;
}

export interface Extracted {
  akus: AtomicKnowledgeUnit[];
  codeSegs: { text: string; lang: string; owner: SegmentOwner; turn: number }[];
  errorTurns: number[];
}

export function extractAkus(c: Conversation): Extracted {
  const flat: Flat = flatten(c);
  const akus: AtomicKnowledgeUnit[] = [];
  const codeSegs: Extracted['codeSegs'] = [];
  const errorTurns: number[] = [];
  const totalTurns = c.messages.length;
  for (let seg = 0; seg < flat.offsets.length; seg++) {
    const start = flat.offsets[seg] ?? 0;
    const end = seg + 1 < flat.offsets.length ? flat.offsets[seg + 1] ?? flat.text.length : flat.text.length;
    const owner = flat.owners[seg];
    if (owner === undefined) continue;
    const body = flat.text.slice(start, end).trim();
    const turn = owner.turn;
    const original = c.messages[turn - 1]?.parts[owner.part];
    if (original?.kind === 'code' || original?.kind === 'artifact') {
      codeSegs.push({ text: original.body, lang: original.kind === 'code' ? original.lang : '', owner, turn });
      continue;
    }

    if (owner.role === 'user' && /(?:error|fails?|broken|doesn'?t work|not working|exception)/i.test(body)) {
      errorTurns.push(turn);
    }

    const fence = /^```([\w+-]*)\n([\s\S]*)\n```$/.exec(body);
    if (fence !== null) {
      codeSegs.push({ text: fence[2] ?? '', lang: fence[1] ?? '', owner, turn });
      continue;
    }

    const pruned = pruneText(body);
    if (pruned === '') continue;

    for (const s of sentences(pruned)) {
      const trimmed = s.trim();

      const cfg = CONFIG_LINE.exec(s);
      if (cfg !== null && owner.role === 'user') {
        const key = cfg[1]?.toLowerCase();
        // Values are keyed by normalized text: strip sentence punctuation so that
        // "database: postgres." and "database: postgres" collide into one value.
        const normalized = `${cfg[1]?.trim()}: ${(cfg[2] ?? '').trim().replace(/^[\w-]+[.?!]$/, (value) => value.slice(0, -1))}`;
        akus.push({
          id: nextId(),
          kind: 'config',
          statement: normalized,
          text: s,
          ...(key !== undefined ? { key } : {}),
          sourceMsg: owner.msgId,
          turn,
          score: rankAku(5, 'config', turn, totalTurns, owner.role),
        });
        continue;
      }

      let kind: AkuKind | null = null;
      if (DIRECTIVE.test(s)) kind = 'constraint';
      else if (DECISION.test(s)) kind = 'decision';
      else if (
        owner.role === 'user' &&
        s.length > 25 &&
        DESIGN_SIGNAL.test(s) &&
        !FILLER.test(trimmed) &&
        !trimmed.endsWith('?')
      ) {
        kind = 'requirement';
      }
      if (kind === null) continue;

      const path = PATH.exec(s);
      const file = path?.[1];
      akus.push({
        id: nextId(),
        kind,
        statement: s,
        text: s,
        ...(file !== undefined ? { filename: file } : {}),
        sourceMsg: owner.msgId,
        turn,
        score: rankAku(kind === 'requirement' ? 5 : 0, kind, turn, totalTurns, owner.role),
      });
    }
  }

  return { akus, codeSegs, errorTurns };
}

export function extractAndRankAkus(conv: Conversation): readonly AtomicKnowledgeUnit[] {
  const extracted = extractAkus(conv);
  const akus = [...extracted.akus];

  for (const seg of extracted.codeSegs) {
    const codeBody = seg.text;
    const filename = seg.owner.filename !== '' ? seg.owner.filename : undefined;
    const lang = seg.lang !== '' ? seg.lang : 'ts';
    const codeAsset: CodeAssetAKU = { filename, codeBody, lang };
    akus.push({
      id: nextId(),
      kind: 'code',
      statement: codeBody,
      text: codeBody,
      code: codeBody,
      lang,
      filename,
      codeAsset,
      sourceMsg: seg.owner.msgId,
      turn: seg.turn,
      score: rankAku(25, 'code', seg.turn, conv.messages.length, seg.owner.role),
    });
  }

  return stableSort(akus);
}
