import { lstat, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { IMPORT_LIMITS, ImportLimitError, type ImportLimitCode } from '../limits.ts';
import { digest, type Diagnostic, type ImportPlan } from './plan.ts';
import { resolveTarget } from './workspace.ts';

export interface AttachmentUsage {
  total: number;
  files: ReadonlyMap<string, number>;
}

export interface CountedWrite {
  path: string;
  content: Uint8Array;
  digest: string | null;
}

const ATTACHMENT_ROOTS = ['public/attachments', 'originals'] as const;

export function isAttachmentPath(path: string): boolean {
  return path.startsWith('public/attachments/') || path.startsWith('originals/');
}

export async function scanAttachmentUsage(workspace: string): Promise<AttachmentUsage> {
  const files = new Map<string, number>();
  let total = 0;

  async function walk(directory: string) {
    const target = await resolveTarget(workspace, directory);
    let entries;
    try {
      entries = await readdir(target, { withFileTypes: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw error;
    }
    for (const entry of entries) {
      const path = `${directory}/${entry.name}`;
      const info = await lstat(join(target, entry.name));
      if (info.isSymbolicLink()) throw new Error(`目标路径包含符号链接 ${path}，请重新预览。`);
      if (info.isDirectory()) await walk(path);
      else if (info.isFile()) {
        files.set(path, info.size);
        total += info.size;
      }
    }
  }

  for (const root of ATTACHMENT_ROOTS) await walk(root);
  return { total, files };
}

export function attachmentTotalAfter(
  usage: AttachmentUsage,
  writes: readonly CountedWrite[],
): number {
  let projected = usage.total;
  const seen = new Set<string>();
  for (const write of writes) {
    if (!isAttachmentPath(write.path) || seen.has(write.path)) continue;
    seen.add(write.path);
    if (write.digest === digest(write.content)) continue;
    projected += write.content.length - (usage.files.get(write.path) ?? 0);
  }
  return projected;
}

export function fileTooLargeMessage(subject: string, actualBytes: number): string {
  return `${subject} 大小为 ${actualBytes} 字节，超过单文件上限 ${IMPORT_LIMITS.maxFileBytes} 字节。`;
}

export function attachmentTotalMessage(current: number, projected: number): string {
  return `仓库附件与留存原件总量将达到 ${projected} 字节，超过上限 ${IMPORT_LIMITS.maxAttachmentTotalBytes} 字节（当前 ${current} 字节，本次变化 ${projected - current} 字节）。`;
}

export function limitDiagnostic(
  code: ImportLimitCode,
  source: string,
  message: string,
  limitBytes: number,
  actualBytes: number,
  location: Pick<Diagnostic, 'line' | 'page' | 'paragraph' | 'table'> = {},
): Diagnostic {
  return {
    severity: 'error',
    code,
    source,
    message,
    limitBytes,
    actualBytes,
    ...location,
  };
}

export function assertPlanFileLimits(plans: readonly ImportPlan[]): void {
  for (const plan of plans) {
    for (const attachment of plan.attachments) {
      if (!attachment.approved || attachment.size <= IMPORT_LIMITS.maxFileBytes) continue;
      throw new ImportLimitError(
        'ATTACHMENT_TOO_LARGE',
        fileTooLargeMessage(`附件 ${attachment.filename}`, attachment.size),
        IMPORT_LIMITS.maxFileBytes,
        attachment.size,
      );
    }
    if (plan.original.visibility !== 'local') {
      const bytes = Buffer.from(plan.original.base64, 'base64').length;
      if (bytes > IMPORT_LIMITS.maxFileBytes) {
        throw new ImportLimitError(
          'SOURCE_TOO_LARGE',
          fileTooLargeMessage(`留存原件 ${plan.source}`, bytes),
          IMPORT_LIMITS.maxFileBytes,
          bytes,
        );
      }
    }
  }
}

export function assertAttachmentTotal(
  usage: AttachmentUsage,
  writes: readonly CountedWrite[],
  sources: readonly string[] = [],
): void {
  const projected = attachmentTotalAfter(usage, writes);
  if (projected <= IMPORT_LIMITS.maxAttachmentTotalBytes) return;
  const involved = [...new Set(sources)];
  const location = involved.length ? ` 涉及文件：${involved.join('、')}。` : '';
  throw new ImportLimitError(
    'ATTACHMENT_TOTAL_TOO_LARGE',
    attachmentTotalMessage(usage.total, projected) + location,
    IMPORT_LIMITS.maxAttachmentTotalBytes,
    projected,
  );
}
