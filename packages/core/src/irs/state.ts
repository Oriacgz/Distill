// 4.4 IR state machine: identity keys, overwrite rule, upserts, Jaccard deduplication.
import type { AtomicKnowledgeUnit, CompiledStateGraph, CodeAssetAKU } from '../model.ts';
import { isNegation } from './prune.ts';

export interface Conflict {
  key: string;
  history: { value: string; turn: number; sourceMsg?: string | undefined }[];
}

export interface CompiledState {
  code: Map<string, AtomicKnowledgeUnit>;
  config: Map<string, AtomicKnowledgeUnit>;
  constraints: AtomicKnowledgeUnit[];
  requirements: AtomicKnowledgeUnit[];
  decisions: AtomicKnowledgeUnit[];
  architecture: AtomicKnowledgeUnit[];
  conflicts: Conflict[];
}

export class StateGraphCompiler {
  private readonly constraints = new Map<string, string>();
  private readonly constraintSources = new Map<string, number>();
  private readonly decisions: AtomicKnowledgeUnit[] = [];
  private readonly codeAssets = new Map<string, CodeAssetAKU>();
  private readonly requirements: AtomicKnowledgeUnit[] = [];
  private readonly configHistory = new Map<string, Conflict['history']>();
  private readonly unnamed = new Set<string>();
  private unnamedCount = 0;

  constructor(
    private readonly resolvedChoices: Map<string, string> = new Map(),
  ) {}

  public compileStateGraph(akus: readonly AtomicKnowledgeUnit[]): {
    graph: CompiledStateGraph;
    hasActiveConflicts: boolean;
    conflicts: Conflict[];
  } {
    // Chronological compilation: earliest turn first. Extracted AKUs carry `turn`
    // (the scorer's stableSort reorders them by score, so re-sort here by turn).
    const timeline = [...akus].sort((a, b) => (a.turn ?? 0) - (b.turn ?? 0));
    const namedPaths = new Set(timeline.flatMap((aku) => aku.codeAsset?.filename ? [aku.codeAsset.filename] : []));
    for (const aku of timeline) {
      switch (aku.kind) {
        case 'constraint':
          this.processConstraint(aku);
          break;
        case 'decision':
          this.decisions.push(aku);
          break;
        case 'requirement':
          this.requirements.push(aku);
          break;
        case 'config':
          this.processConfigKey(aku);
          break;
        case 'code':
          if (aku.codeAsset) {
            this.insertCode(aku.codeAsset, namedPaths);
          }
          break;
      }
    }
    const conflicts: Conflict[] = [];
    for (const [key, history] of this.configHistory) {
      const latest = history.at(-1)?.value;
      const values = new Set(history.map(({ value }) => value));
      const choice = values.size === 1 ? latest : this.resolvedChoices.get(key);
      if (choice !== undefined && values.has(choice)) {
        const id = 'CONFIG_' + key.toUpperCase();
        this.constraints.set(id, key + ' = ' + choice);
        const origin = [...history].reverse().find((entry) => entry.value === choice);
        if (origin !== undefined) this.constraintSources.set(id, origin.turn);
      } else {
        conflicts.push({ key, history });
      }
    }
    return {
      graph: {
        constraints: this.constraints,
        constraintSources: this.constraintSources,
        decisions: this.decisions,
        codeAssets: this.codeAssets,
        requirements: this.requirements,
      },
      hasActiveConflicts: conflicts.length > 0,
      conflicts,
    };
  }

  private processConstraint(aku: AtomicKnowledgeUnit): void {
    if (isNegation(aku.statement)) {
      const key = aku.statement.toLowerCase().replace(/\b(?:do not|don't|never|no longer|stop)\b/gi, '').trim();
      for (const [id, stmt] of this.constraints.entries()) {
        if (stmt.toLowerCase().includes(key.slice(0, 24))) {
          this.constraints.delete(id);
          this.constraintSources.delete(id);
        }
      }
    }
    const id = `RULE_${aku.id}`;
    this.constraints.set(id, aku.statement);
    if (aku.turn !== undefined) this.constraintSources.set(id, aku.turn);
  }

  private processConfigKey(aku: AtomicKnowledgeUnit): void {
    const separator = aku.statement.search(/[:=]/);
    if (separator < 0) return;
    const key = aku.key ?? aku.statement.slice(0, separator).trim().toLowerCase();
    const value = aku.statement.slice(separator + 1).trim();
    if (key === '' || value === '') return;
    const entry = { value, turn: aku.turn ?? 0, sourceMsg: aku.sourceMsg };
    const history = this.configHistory.get(key);
    if (history === undefined) this.configHistory.set(key, [entry]);
    else history.push(entry);
  }

  private insertCode(asset: CodeAssetAKU, namedPaths: ReadonlySet<string>): void {
    if (asset.filename) {
      this.codeAssets.set(asset.filename, asset);
      return;
    }
    const identity = JSON.stringify([asset.lang, asset.codeBody]);
    if (this.unnamed.has(identity)) return;
    this.unnamed.add(identity);
    let path: string;
    do {
      this.unnamedCount++;
      path = 'unsigned_module_' + this.unnamedCount;
    } while (namedPaths.has(path));
    this.codeAssets.set(path, asset);
  }
}

/** Top-level declaration names in a code block (the symbol set). */
export function symbolSet(code: string): Set<string> {
  const names = new Set<string>();
  const re = /(?:function|class|interface|type|enum|const|let|def|fn|struct|impl)\s+([A-Za-z_]\w*)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(code)) !== null) {
    const name = m[1];
    if (name !== undefined) names.add(name);
  }
  return names;
}

export function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : inter / union;
}

export function compileState(extracted: {
  akus: AtomicKnowledgeUnit[];
  codeSegs?: { text: string; lang: string; owner: { filename: string; msgId: string }; turn: number }[];
  errorTurns?: number[];
}): CompiledState {
  const allAkus: AtomicKnowledgeUnit[] = [...extracted.akus];
  if (extracted.codeSegs) {
    for (const seg of extracted.codeSegs) {
      allAkus.push({
        id: `code_${seg.owner.filename || seg.turn}`,
        kind: 'code',
        statement: seg.text,
        score: 50,
        turn: seg.turn,
        sourceMsg: seg.owner.msgId,
        code: seg.text,
        lang: seg.lang,
        filename: seg.owner.filename || undefined,
        codeAsset: {
          filename: seg.owner.filename || undefined,
          codeBody: seg.text,
          lang: seg.lang,
        },
      });
    }
  }

  const compiler = new StateGraphCompiler();
  const matrix = compiler.compileStateGraph(allAkus);

  const codeMap = new Map<string, AtomicKnowledgeUnit>();
  for (const [key, asset] of matrix.graph.codeAssets.entries()) {
    codeMap.set(key, {
      id: `code:${key}`,
      kind: 'code',
      statement: asset.codeBody,
      score: 50,
      code: asset.codeBody,
      lang: asset.lang,
      filename: asset.filename,
    });
  }

  const constraintAkus: AtomicKnowledgeUnit[] = [];
  for (const [id, stmt] of matrix.graph.constraints.entries()) {
    constraintAkus.push({
      id,
      kind: 'constraint',
      statement: stmt,
      text: stmt,
      score: 50,
    });
  }

  return {
    code: codeMap,
    config: new Map(),
    constraints: constraintAkus,
    requirements: matrix.graph.requirements,
    decisions: matrix.graph.decisions,
    architecture: [],
    conflicts: matrix.conflicts,
  };
}
