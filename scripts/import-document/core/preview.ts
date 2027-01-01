import { readFile } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { knowledgePointSchema } from '../../../src/content/schemas.ts';
import { collectionSources } from '../../../src/content/sources.ts';
import { URL_SLUG_PATTERN, validateContent } from '../../../src/lib/content-integrity.ts';
import type { Difficulty } from '../../../src/lib/point-taxonomy.ts';
import { readMarkdown } from '../readers/markdown.ts';
import { readText } from '../readers/text.ts';
import { digest, seal, type Baseline, type Conversion, type Diagnostic, type ImportPlan } from './plan.ts';
import { baselineFor, readWorkspace } from './workspace.ts';

export interface PreviewOptions {
  workspace?: string;
  id?: string;
  slug?: string;
  title?: string;
  summary?: string;
  difficulty?: Difficulty;
}

async function convert(file: string, format: string): Promise<Conversion> {
  const source = basename(file);
  const title = basename(source, extname(source));
  const unsupported = (code: string, message: string): Conversion => ({
    markdown: '', title, summary: title, encoding: 'unknown', references: [],
    diagnostics: [{ severity: 'error', source, code, message }],
  });
  if (!['markdown', 'txt'].includes(format)) {
    return unsupported('FORMAT_UNSUPPORTED', '当前支持 Markdown 和 TXT 文件。');
  }
  try {
    const bytes = await readFile(file);
    const result = format === 'txt' ? readText(bytes, source) : await readMarkdown(bytes, file);
    if (!result.markdown.trim() && !result.diagnostics.length) {
      return unsupported('EMPTY_DOCUMENT', '文档没有可导入的正文。');
    }
    return result;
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
  const { markdown, encoding, references } = conversion;
  const diagnostics: Diagnostic[] = [...conversion.diagnostics];
  const unsupported = diagnostics.some((diagnostic) => diagnostic.severity === 'error');
  const fidelity = unsupported ? 'unsupported' : diagnostics.length ? 'degraded' : 'preserved';
  const stem = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const slug = options.slug?.trim() ?? (stem || `note-${digest(name).slice(0, 12)}`);
  const draft = {
    id: options.id?.trim() ?? `point:${slug}`,
    slug,
    title: (options.title ?? conversion.title).trim(),
    summary: (options.summary ?? conversion.summary).trim(),
    difficulty: options.difficulty ?? '入门',
    prerequisites: [],
    related: [],
  };
  let target = `${collectionSources.points.base}/${slug}.md`;
  const baseline: Baseline[] = [];
  const conflicts: string[] = [];
  try {
    const snapshot = await readWorkspace(workspace);
    for (const entry of snapshot.points) {
      const existing = knowledgePointSchema.safeParse(entry.data);
      if (!existing.success) continue;
      const sameId = existing.data.id === draft.id;
      if (sameId) target = entry.source;
      if (sameId || existing.data.slug === draft.slug) conflicts.push(entry.source);
    }
    const checked = validateContent({
      ...snapshot,
      points: [...snapshot.points, { source: target, data: draft }],
    });
    for (const { code, message, source } of checked.diagnostics) {
      diagnostics.push({ severity: 'error', code, message, source });
    }
    if (URL_SLUG_PATTERN.test(slug)) {
      const current = await baselineFor(workspace, target);
      baseline.push(current);
      if (current.digest && !conflicts.includes(target)) conflicts.push(target);
      if (conflicts.length) {
        diagnostics.push({ severity: 'error', source: target, code: 'TARGET_CONFLICT',
          message: '目标知识点、规范地址或文件已存在，请选择新的 ID 和地址或明确确认更新。' });
      }
    }
  } catch (error) {
    diagnostics.push({ severity: 'error', code: 'WORKSPACE_UNREADABLE', source,
      message: error instanceof Error ? error.message : '无法读取工作区。' });
  }
  return seal({
    version: 1, source, format, encoding, fidelity, draft, target, markdown,
    baseline, references, conflicts, diagnostics,
  });
}
