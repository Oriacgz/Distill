// 4.4 IR state machine: identity keys, overwrite rule, upserts, Jaccard deduplication.
import type { AtomicKnowledgeUnit, CompiledStateGraph, CodeAssetAKU } from '../model.ts';
import { isNegation } from './prune.ts';

export interface Conflict {
  key: string;
  history: { value: string; turn: number }[];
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

export interface CompilerOptions {
  jaccardThreshold: number;
}

export const defaultCompilerOptions: CompilerOptions = { jaccardThreshold: 0.6 };

export class StateGraphCompiler {
  private readonly constraints = new Map<string, string>();
  private readonly decisions: AtomicKnowledgeUnit[] = [];
  private readonly codeAssets = new Map<string, CodeAssetAKU>();
  private readonly requirements: AtomicKnowledgeUnit[] = [];
  private readonly configHistory = new Map<string, Set<string>>();
  private readonly conflicts: Record<string, string[]> = {};
  private hasConflicts = false;

  constructor(
    private readonly jaccardThreshold: number = 0.6,
    private readonly resolvedChoices: Map<string, string> = new Map(),
  ) {}

  public compileStateGraph(akus: readonly AtomicKnowledgeUnit[]): {
    graph: CompiledStateGraph;
    hasActiveConflicts: boolean;
    conflicts: Record<string, string[]>;
  } {
    // Chronological compilation: earliest turn first. Extracted AKUs carry `turn`
    // (the scorer's stableSort reorders them by score, so re-sort here by turn).
    const timeline = [...akus].sort((a, b) => (a.turn ?? 0) - (b.turn ?? 0));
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
            this.deduplicateAndInsertCode(aku.codeAsset);
          }
          break;
      }
    }
    return {
      graph: {
        constraints: this.constraints,
        decisions: this.decisions,
        codeAssets: this.codeAssets,
        requirements: this.requirements,
      },
      hasActiveConflicts: this.hasConflicts,
      conflicts: this.conflicts,
    };
  }

  private processConstraint(aku: AtomicKnowledgeUnit): void {
    if (isNegation(aku.statement)) {
      const key = aku.statement.toLowerCase().replace(/\b(?:do not|don't|never|no longer|stop)\b/gi, '').trim();
      for (const [id, stmt] of this.constraints.entries()) {
        if (stmt.toLowerCase().includes(key.slice(0, 24))) {
          this.constraints.delete(id);
        }
      }
    }
    this.constraints.set(`RULE_${aku.id}`, aku.statement);
  }

  private processConfigKey(aku: AtomicKnowledgeUnit): void {
    const parts = aku.statement.split(/[:=]/, 2);
    const key = parts[0]?.trim();
    const val = parts[1]?.trim();
    if (!key || !val) return;

    let values = this.configHistory.get(key);
    if (!values) {
      values = new Set();
      this.configHistory.set(key, values);
    }
    values.add(val);

    if (values.size >= 2) {
      if (this.resolvedChoices.has(key)) {
        this.constraints.set(`CONFIG_${key.toUpperCase()}`, `${key} = ${this.resolvedChoices.get(key)}`);
      } else {
        this.hasConflicts = true;
        this.conflicts[key] = Array.from(values);
      }
    } else {
      this.constraints.set(`CONFIG_${key.toUpperCase()}`, `${key} = ${val}`);
    }
  }

  private deduplicateAndInsertCode(newAsset: CodeAssetAKU): void {
    const targetKey = newAsset.filename || 'unsigned_module';
    if (newAsset.filename && this.codeAssets.has(newAsset.filename)) {
      this.codeAssets.set(newAsset.filename, newAsset);
      return;
    }
    for (const [existingPath, existingAsset] of this.codeAssets.entries()) {
      if (this.calculateJaccard(existingAsset.codeBody, newAsset.codeBody) >= this.jaccardThreshold) {
        this.codeAssets.delete(existingPath);
        this.codeAssets.set(newAsset.filename || existingPath, newAsset);
        return;
      }
    }
    const finalKey = newAsset.filename || (this.codeAssets.has(targetKey) ? `${targetKey}_${this.codeAssets.size + 1}` : targetKey);
    this.codeAssets.set(finalKey, newAsset);
  }

  public calculateJaccard(str1: string, str2: string): number {
    const t1 = new Set(str1.split(/[^a-zA-Z0-9_\$]/).filter(Boolean));
    const t2 = new Set(str2.split(/[^a-zA-Z0-9_\$]/).filter(Boolean));
    let common = 0;
    for (const t of t1) {
      if (t2.has(t)) common++;
    }
    const union = t1.size + t2.size - common;
    return union === 0 ? 0 : common / union;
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
}, opts: CompilerOptions = defaultCompilerOptions): CompiledState {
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

  const compiler = new StateGraphCompiler(opts.jaccardThreshold);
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

  const conflictsList: Conflict[] = Object.entries(matrix.conflicts).map(([k, vals]) => ({
    key: k,
    history: vals.map((v, i) => ({ value: v, turn: i + 1 })),
  }));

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
    conflicts: conflictsList,
  };
}
