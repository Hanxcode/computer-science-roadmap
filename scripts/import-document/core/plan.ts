import { createHash } from 'node:crypto';
import type { KnowledgePointData } from '../../../src/content/schemas.ts';

export interface Diagnostic {
  severity: 'warning' | 'error';
  code: string;
  message: string;
  source: string;
  line?: number;
}

export interface Baseline {
  path: string;
  digest: string | null;
}

export interface Reference {
  reference: string;
  line: number;
  kind: 'image' | 'link';
}

export interface Conversion {
  markdown: string;
  title: string;
  summary: string;
  encoding: string;
  references: Reference[];
  diagnostics: Diagnostic[];
}

export interface PlanData {
  version: 1;
  source: string;
  format: string;
  encoding: string;
  fidelity: 'preserved' | 'degraded' | 'unsupported';
  draft: KnowledgePointData;
  markdown: string;
  target: string;
  baseline: Baseline[];
  references: Reference[];
  conflicts: string[];
  diagnostics: Diagnostic[];
}

export type ImportPlan = Readonly<PlanData & {
  integrity: string;
  status: 'ready' | 'warning' | 'blocked';
}>;

export function digest(value: string | Uint8Array): string {
  return createHash('sha256').update(value).digest('hex');
}

function freeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

export function seal(data: PlanData): ImportPlan {
  const blocked = data.diagnostics.some((item) => item.severity === 'error');
  const status = blocked ? 'blocked' : data.diagnostics.length > 0 ? 'warning' : 'ready';
  const plan = { ...data, status } as const;
  return freeze({ ...plan, integrity: digest(JSON.stringify(plan)) });
}
