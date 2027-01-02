import { createHash } from 'node:crypto';
import { basename, extname } from 'node:path';
import type { AttachmentData, KnowledgePointData } from '../../../src/content/schemas.ts';

export interface Diagnostic {
  severity: 'warning' | 'error';
  code: string;
  message: string;
  source: string;
  line?: number;
  page?: number;
  paragraph?: number;
  table?: number;
  limitBytes?: number;
  actualBytes?: number;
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

export interface ExtractedReference extends Reference {
  /** Relative placeholder inserted into generated Markdown before approval rewrites it. */
  placeholder: string;
  filename: string;
  bytes: Uint8Array;
}

export type ConversionReference = Reference | ExtractedReference;

export type PendingExtracted = Omit<ExtractedReference, 'line'>;

export interface PlannedAttachment extends AttachmentData {
  approved: boolean;
  base64?: string;
}

export interface Conversion {
  markdown: string;
  title: string;
  summary: string;
  encoding: string;
  references: ConversionReference[];
  diagnostics: Diagnostic[];
}

export function summarize(paragraph: string, title: string): string {
  const text = paragraph.trim().replace(/\s+/g, ' ');
  return text.match(/^.{1,150}/u)?.[0] || title;
}

export function lineForPlaceholder(markdown: string, placeholder: string): number {
  const offset = markdown.indexOf(placeholder);
  return offset < 0 ? 1 : markdown.slice(0, offset).split('\n').length;
}

export function failedConversion(
  source: string,
  encoding: string,
  code: string,
  message: string,
  details: Partial<Diagnostic> = {},
): Conversion {
  const title = basename(source, extname(source)) || source;
  return {
    markdown: '', title, summary: title, encoding, references: [],
    diagnostics: [{ severity: 'error', code, source, message, ...details }],
  };
}

export function binaryDiagnostic(text: string, source: string, title: string): Conversion | undefined {
  const control = text.search(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/);
  if (control === -1) return;
  return {
    markdown: '', title, summary: title, encoding: 'unknown', references: [],
    diagnostics: [{
      severity: 'error', code: 'BINARY_CONTENT', source,
      line: text.slice(0, control).split(/\r\n?|\n/).length,
      message: '文件包含二进制控制字符，请提供纯文本。',
    }],
  };
}

export type Original = { visibility: 'local' } | {
  visibility: 'repository' | 'public';
  path: string;
  base64: string;
};

export function originalPath(visibility: 'repository' | 'public', id: string, source: string) {
  const directory = visibility === 'repository' ? 'originals' : 'public/attachments/originals';
  const extension = extname(source).toLowerCase();
  if (!['repository', 'public'].includes(visibility) || !['.md', '.markdown', '.txt', '.pdf', '.docx'].includes(extension)) {
    throw new Error('原件留存选项无效，请重新预览。');
  }
  return `${directory}/${id.slice('point:'.length)}${extension}`;
}

export interface PlanData {
  version: 1;
  workspaceId: string;
  overwrite: boolean;
  attachments: PlannedAttachment[];
  original: Original;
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

export function freeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

export function planStatus(diagnostics: readonly Diagnostic[]): 'ready' | 'warning' | 'blocked' {
  return diagnostics.some((item) => item.severity === 'error')
    ? 'blocked'
    : diagnostics.length > 0
      ? 'warning'
      : 'ready';
}

export function seal(data: PlanData): ImportPlan {
  const status = planStatus(data.diagnostics);
  const plan = { ...data, status } as const;
  return freeze({ ...plan, integrity: digest(JSON.stringify(plan)) });
}
