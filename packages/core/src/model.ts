// Canonical, platform-neutral data model. Every parser produces it; every exporter consumes it.
export type Source = 'chat' | 'shared' | 'project' | 'cowork' | 'chatgpt' | 'gemini' | 'copilot';

export interface ProjectFile {
  path: string;
  mime: string;
  content: string;
}

export interface Message {
  id: string;
  role: 'user' | 'assistant';
  parts: Part[];
  /** 2.6: per-message wall-clock time (ISO), where the host DOM exposes it. */
  createdAt?: string | undefined;
}

export type Part =
  | { kind: 'text'; text: string }
  | { kind: 'code'; lang: string; filename?: string; body: string }
  | { kind: 'math'; tex: string; display: boolean }
  | { kind: 'table'; header: string[]; rows: string[][] }
  | { kind: 'chart'; spec: string }
  | { kind: 'artifact'; id: string; title: string; mime: string; body: string }
  | { kind: 'thinking'; text: string }
  | { kind: 'toolUse'; name: string; input: string; output: string }
  | { kind: 'searchSource'; title: string; url: string }
  | { kind: 'image'; src: string; alt: string };

export interface CodeAssetAKU {
  readonly filename?: string | undefined;
  readonly codeBody: string;
  readonly lang: string;
}

export interface AtomicKnowledgeUnit {
  readonly id: string;
  readonly kind: 'constraint' | 'requirement' | 'decision' | 'config' | 'code';
  readonly statement: string;
  readonly score: number;
  readonly codeAsset?: CodeAssetAKU | undefined;
  readonly text?: string | undefined;
  readonly code?: string | undefined;
  readonly lang?: string | undefined;
  readonly key?: string | undefined;
  readonly filename?: string | undefined;
  readonly sourceMsg?: string | undefined;
  readonly turn?: number | undefined;
}

/** One structurally-tracked pruning action from the progressive budget fitter. */
export interface TrimmedItem {
  readonly kind: 'requirement' | 'decision' | 'comment' | 'elaboration';
  readonly statement: string;
  readonly strategy: number;
}

export interface CompiledStateGraph {
  readonly constraints: Map<string, string>;
  readonly constraintSources?: ReadonlyMap<string, number>;
  readonly decisions: AtomicKnowledgeUnit[];
  readonly codeAssets: Map<string, CodeAssetAKU>;
  readonly requirements: AtomicKnowledgeUnit[];
}

export interface Conversation {
  id: string;
  title: string;
  source: Source;
  createdAt?: string | undefined;
  /** 2.6: canonical page URL, where the host exposes a stable one. */
  url?: string | undefined;
  messages: Message[];
  files?: ProjectFile[];
}
