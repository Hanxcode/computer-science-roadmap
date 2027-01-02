import { readFile, stat } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { attachmentSchema, knowledgePointSchema, type KnowledgePointData } from '../../../src/content/schemas.ts';
import { attachmentPaths } from '../../../src/lib/attachments.ts';
import { URL_SLUG_PATTERN } from '../../../src/lib/content-integrity.ts';
import type { Difficulty } from '../../../src/lib/point-taxonomy.ts';
import { readDocx } from '../readers/docx.ts';
import { readMarkdown } from '../readers/markdown.ts';
import { readPdf } from '../readers/pdf.ts';
import { readText } from '../readers/text.ts';
import { attachmentFiles, prepareAttachments } from './attachments.ts';
import {
  IMPORT_LIMITS, attachmentTotalAfter, isAttachmentPath, limitDiagnostic, scanAttachmentUsage,
} from './limits.ts';
import {
  digest, originalPath, seal, type Baseline, type Conversion, type Diagnostic, type ImportPlan, type Original,
} from './plan.ts';
import { baselineFor, checkPoints, newPointPath, readWorkspace, workspaceId } from './workspace.ts';

export interface PreviewOptions {
  workspace?: string;
  overwrite?: boolean;
  original?: Original['visibility'];
  publishAttachments?: readonly string[];
  id?: string;
  slug?: string;
  title?: string;
  summary?: string;
  difficulty?: Difficulty;
}

const FORMATS: Record<string, {
  read: (bytes: Buffer, file: string, source: string) => Conversion | Promise<Conversion>;
  attachments: boolean;
}> = {
  markdown: { read: (bytes, file) => readMarkdown(bytes, file), attachments: true },
  txt: { read: (bytes, _file, source) => readText(bytes, source), attachments: false },
  pdf: { read: (bytes, _file, source) => readPdf(bytes, source), attachments: true },
  docx: { read: (bytes, _file, source) => readDocx(bytes, source), attachments: true },
};

async function convert(file: string, format: string): Promise<Conversion & { bytes?: Buffer }> {
  const source = basename(file);
  const title = basename(source, extname(source));
  const unsupported = (code: string, message: string): Conversion => ({
    markdown: '', title, summary: title, encoding: 'unknown', references: [],
    diagnostics: [{ severity: 'error', source, code, message }],
  });
  const reader = FORMATS[format];
  if (!reader) {
    return unsupported('FORMAT_UNSUPPORTED', '当前支持 Markdown、TXT、普通文本型 PDF 和 DOCX 文件。');
  }
  try {
    const size = (await stat(file)).size;
    if (size > IMPORT_LIMITS.maxFileBytes) {
      const failure = unsupported(
        'SOURCE_TOO_LARGE',
        `原始文件 ${source} 大小为 ${size} 字节，超过单文件上限 ${IMPORT_LIMITS.maxFileBytes} 字节。`,
      );
      failure.diagnostics[0].limitBytes = IMPORT_LIMITS.maxFileBytes;
      failure.diagnostics[0].actualBytes = size;
      return failure;
    }
    const bytes = await readFile(file);
    const result = await reader.read(bytes, file, source);
    if (!result.markdown.trim() && !result.diagnostics.length) {
      return unsupported('EMPTY_DOCUMENT', '文档没有可导入的正文。');
    }
    return { ...result, bytes };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ERR_ENCODING_INVALID_ENCODED_DATA') {
      return unsupported('ENCODING_UNSUPPORTED', '请将文件转换为 UTF-8 后重新预览。');
    }
    return unsupported('SOURCE_UNREADABLE', '无法读取或转换原始文件。');
  }
}

export async function previewImport(file: string, options: PreviewOptions = {}): Promise<ImportPlan> {
  const workspace = options.workspace ?? process.cwd();
  const source = basename(file);
  const name = basename(source, extname(source));
  const extension = extname(source).slice(1).toLowerCase();
  const format = extension === 'md' ? 'markdown' : extension;
  const conversion = await convert(file, format);
  const { encoding } = conversion;
  const references = conversion.references.map(({ reference, line, kind }) => ({ reference, line, kind }));
  const prepared = FORMATS[format]?.attachments || options.publishAttachments?.length
    ? await prepareAttachments(file, conversion, options.publishAttachments ?? [])
    : { markdown: conversion.markdown, diagnostics: [], attachments: [] };
  const { markdown, attachments } = prepared;
  const diagnostics: Diagnostic[] = [...conversion.diagnostics, ...prepared.diagnostics];
  const unsupported = diagnostics.some((diagnostic) => diagnostic.severity === 'error');
  const fidelity = unsupported ? 'unsupported' : diagnostics.length ? 'degraded' : 'preserved';
  const stem = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const slug = options.slug?.trim() ?? (stem || `note-${digest(name).slice(0, 12)}`);
  const draft: KnowledgePointData = {
    id: options.id?.trim() ?? `point:${slug}`,
    slug,
    title: (options.title ?? conversion.title).trim(),
    summary: (options.summary ?? conversion.summary).trim(),
    difficulty: options.difficulty ?? '入门',
    prerequisites: [],
    related: [],
  };
  let target = newPointPath(slug);
  const approved = attachments.filter((item) => item.approved);
  if (approved.length) draft.attachmentIds = approved.map((item) => item.id);
  const baseline: Baseline[] = [];
  const conflicts: string[] = [];
  let identity = '';
  const overwrite = options.overwrite === true;
  let original: Original = { visibility: 'local' };
  try {
    const snapshot = await readWorkspace(workspace);
    identity = await workspaceId(workspace);
    const points = snapshot.points.flatMap((entry) => {
      const parsed = knowledgePointSchema.safeParse(entry.data);
      return parsed.success ? [{ ...entry, data: parsed.data }] : [];
    });
    const currentPoint = points.find(({ data }) => data.id === draft.id);
    if (currentPoint) target = currentPoint.source;
    if (overwrite) {
      if (currentPoint && options.id && (!options.slug || slug === currentPoint.data.slug)) {
        const existing = currentPoint.data;
        draft.slug = existing.slug;
        draft.difficulty = options.difficulty ?? existing.difficulty;
        draft.prerequisites = existing.prerequisites;
        draft.related = existing.related;
      } else {
        diagnostics.push({ severity: 'error', source, code: 'OVERWRITE_INVALID',
          message: '请使用已有知识点的 ID 和原有规范地址确认覆盖。' });
      }
    }
    for (const point of points) {
      if (point.data.id === draft.id || point.data.slug === draft.slug) conflicts.push(point.source);
    }
    const linked = attachmentPaths(markdown);
    for (const entry of snapshot.attachments) {
      const existing = attachmentSchema.safeParse(entry.data);
      if (existing.success && linked.has(existing.data.path) && !draft.attachmentIds?.includes(existing.data.id)) {
        (draft.attachmentIds ??= []).push(existing.data.id);
      }
    }
    const checked = await checkPoints(workspace, snapshot, [{ draft, target, overwrite, attachments, markdown }]);
    for (const { code, message, source } of checked.diagnostics) {
      diagnostics.push({ severity: 'error', code, message, source });
    }
    if (URL_SLUG_PATTERN.test(draft.slug)) {
      const current = currentPoint ? { path: target, digest: currentPoint.digest } : await baselineFor(workspace, target);
      baseline.push(current);
      if (current.digest && !conflicts.includes(target)) conflicts.push(target);
      if (conflicts.length && !overwrite) {
        diagnostics.push({ severity: 'error', source: target, code: 'TARGET_CONFLICT',
          message: '目标知识点、规范地址或文件已存在，请选择新的 ID 和地址或明确确认更新。' });
      }
    }
    if (options.original && options.original !== 'local' && conversion.bytes && checked.ok) {
      const path = originalPath(options.original, draft.id, source);
      original = { visibility: options.original, path, base64: conversion.bytes.toString('base64') };
      const existing = await baselineFor(workspace, path);
      baseline.push(existing);
      if (existing.digest) {
        conflicts.push(path);
        if (!overwrite) diagnostics.push({ severity: 'error', code: 'TARGET_CONFLICT', source: path,
          message: '原始文件目标已存在，请更换知识点 ID。' });
      }
    }
    for (const { path, content } of attachmentFiles(approved)) {
      const current = await baselineFor(workspace, path);
      baseline.push(current);
      if (current.digest && current.digest !== digest(content)) {
        conflicts.push(path);
        diagnostics.push({ severity: 'error', code: 'ATTACHMENT_CONFLICT', source: path,
          message: '该附件或元数据的目标已存在且内容不同。' });
      }
    }
    for (const path of linked) {
      if (!baseline.some((entry) => entry.path === path) && checked.ok) {
        baseline.push(await baselineFor(workspace, path));
      }
    }
    const writes = approved.map((item) => {
      if (!item.base64) throw new Error('缺失已批准附件的内容，请重新预览。');
      const content = Buffer.from(item.base64, 'base64');
      const previous = baseline.find((entry) => entry.path === item.path);
      return { path: item.path, content, digest: previous?.digest ?? null };
    });
    if (original.visibility !== 'local') {
      const content = Buffer.from(original.base64, 'base64');
      const originalPathValue = original.path;
      const previous = baseline.find((entry) => entry.path === originalPathValue);
      writes.push({ path: originalPathValue, content, digest: previous?.digest ?? null });
    }
    const usage = await scanAttachmentUsage(workspace);
    const projected = attachmentTotalAfter(usage, writes.filter((write) => isAttachmentPath(write.path)));
    if (projected > IMPORT_LIMITS.maxAttachmentTotalBytes) {
      diagnostics.push(limitDiagnostic(
        'ATTACHMENT_TOTAL_TOO_LARGE',
        source,
        `仓库附件与留存原件总量将达到 ${projected} 字节，超过上限 ${IMPORT_LIMITS.maxAttachmentTotalBytes} 字节（当前 ${usage.total} 字节，本次变化 ${projected - usage.total} 字节）。`,
        IMPORT_LIMITS.maxAttachmentTotalBytes,
        projected,
      ));
    }
  } catch (error) {
    diagnostics.push({ severity: 'error', code: 'WORKSPACE_UNREADABLE', source,
      message: error instanceof Error ? error.message : '无法读取工作区。' });
  }
  return seal({
    version: 1, workspaceId: identity, overwrite, original,
    source, format, encoding, fidelity, draft, target, markdown,
    baseline, references, attachments, conflicts, diagnostics,
  });
}
