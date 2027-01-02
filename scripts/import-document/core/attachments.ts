import { isUtf8 } from 'node:buffer';
import { readFile, stat } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { BASE_PATH } from '../../../site.config.mjs';
import { attachmentSchema, MIME_BY_EXTENSION } from '../../../src/content/schemas.ts';
import { localReference, rewriteReferences } from '../readers/markdown.ts';
import { IMPORT_LIMITS, limitDiagnostic } from './limits.ts';
import { digest, type Conversion, type Diagnostic, type PlannedAttachment } from './plan.ts';
import { attachmentEntry } from './workspace.ts';

function attachmentId(bytes: Buffer, extension: string) {
  return 'attachment:file-' + digest(digest(bytes) + extension).slice(0, 24);
}

async function matchesType(bytes: Buffer, mimeType: string) {
  if (!bytes.length) return false;
  if (mimeType.startsWith('text/')) return isUtf8(bytes) && !bytes.includes(0);
  if (mimeType === 'application/pdf') return bytes.subarray(0, 5).toString() === '%PDF-';
  try {
    const { default: sharp } = await import('sharp');
    const image = sharp(bytes, { failOn: 'warning' });
    const info = await image.metadata();
    if (mimeType !== 'image/' + info.format || !info.width || !info.height) return false;
    await image.resize(1, 1).toBuffer();
    return true;
  } catch {
    return false;
  }
}

export async function prepareAttachments(file: string, conversion: Conversion, approvedIds: readonly string[]) {
  const source = basename(file);
  const requested = new Set(approvedIds);
  const attachments = new Map<string, PlannedAttachment>();
  const replacements = new Map<string, string | null>();
  const diagnostics: Diagnostic[] = [];
  const files = new Map<string, Buffer>();
  for (const item of conversion.references) {
    const extracted = 'placeholder' in item;
    const url = extracted ? item.placeholder : item.reference;
    const { reference, kind, line } = item;
    let bytes: Buffer;
    let filename: string;
    if (extracted) {
      filename = item.filename;
      if (item.bytes.length > IMPORT_LIMITS.maxFileBytes) {
        diagnostics.push(limitDiagnostic(
          'ATTACHMENT_TOO_LARGE',
          source,
          `附件 ${filename} 大小为 ${item.bytes.length} 字节，超过单文件上限 ${IMPORT_LIMITS.maxFileBytes} 字节。`,
          IMPORT_LIMITS.maxFileBytes,
          item.bytes.length,
          { line },
        ));
        continue;
      }
      bytes = Buffer.from(item.bytes);
    } else {
      try {
        const path = await localReference(file, reference);
        filename = basename(path);
        const info = await stat(path);
        if (info.size > IMPORT_LIMITS.maxFileBytes) {
          diagnostics.push(limitDiagnostic(
            'ATTACHMENT_TOO_LARGE',
            source,
            `附件 ${filename} 大小为 ${info.size} 字节，超过单文件上限 ${IMPORT_LIMITS.maxFileBytes} 字节。`,
            IMPORT_LIMITS.maxFileBytes,
            info.size,
            { line },
          ));
          continue;
        }
        bytes = files.get(path) ?? await readFile(path);
        files.set(path, bytes);
      } catch (error) {
        if (error instanceof RangeError) {
          diagnostics.push({ severity: 'error', code: 'REFERENCE_UNSUPPORTED', source, line, message: error.message });
        } else {
          diagnostics.push({ severity: 'error', code: 'REFERENCE_MISSING', source, line,
            message: `无法找到或读取引用文件 ${reference}` });
        }
        continue;
      }
    }
    const extension = extname(filename).toLowerCase();
    const mimeType = MIME_BY_EXTENSION[extension];
    const id = attachmentId(bytes, extension);
    const slug = id.slice('attachment:'.length);
    const path = `public/attachments/${slug}${extension}`;
    const metadata = attachmentSchema.safeParse({ id, filename, path, mimeType, size: bytes.length });
    if (!metadata.success || !mimeType || (kind === 'image' && !mimeType.startsWith('image/')) ||
        (!attachments.has(id) && !await matchesType(bytes, mimeType))) {
      diagnostics.push({ severity: 'error', code: 'ATTACHMENT_INVALID', source, line,
        message: `请检查附件 ${filename} 的文件名、类型和大小。` });
      continue;
    }
    const approved = requested.has(id);
    if (!attachments.has(id)) {
      const attachment: PlannedAttachment = { ...metadata.data, approved };
      if (approved) attachment.base64 = bytes.toString('base64');
      else diagnostics.push({ severity: 'warning', code: 'ATTACHMENT_PRIVATE', source, line,
        message: `${filename} 仅留在本机，正文保留说明文字。` });
      attachments.set(id, attachment);
    }
    const suffix = url.match(/#[\p{L}\p{N}_.=-]+$/u)?.[0] ?? '';
    replacements.set(url, approved ? BASE_PATH + path.slice('public'.length) + suffix : null);
  }
  for (const id of requested) {
    if (!attachments.has(id)) diagnostics.push({ severity: 'error', code: 'APPROVAL_UNKNOWN', source,
      message: `未找到获批附件 ${id}，请重新预览。` });
  }
  return {
    attachments: [...attachments.values()], diagnostics,
    markdown: rewriteReferences(conversion.markdown, replacements),
  };
}

export function attachmentFiles(attachments: readonly PlannedAttachment[]) {
  return attachments.flatMap((item) => {
    if (!item.approved) return [];
    if (!item.base64) throw new Error('缺失已批准附件的内容，请重新预览。');
    const bytes = Buffer.from(item.base64, 'base64');
    const entry = attachmentEntry(item);
    const parsed = attachmentSchema.safeParse(entry.data);
    if (!parsed.success || bytes.length !== item.size || item.id !== attachmentId(bytes, extname(item.path))) {
      throw new Error('附件内容与元数据不符，请重新预览。');
    }
    return [
      { path: item.path, content: bytes },
      { path: entry.source, content: Buffer.from(JSON.stringify(entry.data, null, 2) + '\n') },
    ];
  });
}
