import { lstat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { marked } from 'marked';
import { BASE_PATH } from '../../site.config.mjs';
import type { AttachmentData } from '../content/schemas.ts';
import type { ContentDiagnostic } from './content-integrity.ts';

export function attachmentPaths(markdown: string): Set<string> {
  const paths = new Set<string>();
  if (!markdown.includes('/attachments/')) return paths;
  marked.walkTokens(marked.lexer(markdown), (token) => {
    if (token.type !== 'link' && token.type !== 'image') return;
    const url = token.href.split(/[?#]/)[0];
    if (url.startsWith(BASE_PATH + '/attachments/') && !url.startsWith(BASE_PATH + '/attachments/originals/')) {
      paths.add('public' + url.slice(BASE_PATH.length));
    }
  });
  return paths;
}

export async function checkAttachmentFiles(
  workspace: string, attachments: readonly AttachmentData[], pending: ReadonlySet<string> = new Set(),
): Promise<ContentDiagnostic[]> {
  const files = attachments.filter((item) => !pending.has(item.path));
  if (!files.length) return [];
  const diagnostics: ContentDiagnostic[] = [];
  for (const directory of ['public', 'public/attachments']) {
    const info = await lstat(resolve(workspace, directory)).catch(() => null);
    if (!info?.isDirectory()) {
      return [{ code: 'ATTACHMENT_FILE_INVALID', source: directory, message: '缺少有效的公开附件目录。' }];
    }
  }
  for (const { id, path, size } of files) {
    const file = await lstat(resolve(workspace, path)).catch(() => null);
    if (!file?.isFile() || file.size !== size) {
      diagnostics.push({ code: 'ATTACHMENT_FILE_INVALID', source: path, entityId: id,
        field: file?.isFile() ? 'size' : 'path', message: `请检查 ${path}，预期为 ${size} 字节的普通文件。` });
    }
  }
  return diagnostics;
}
