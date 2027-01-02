import { lstat, readFile, realpath, stat } from 'node:fs/promises';
import { glob } from 'tinyglobby';
import { join, posix } from 'node:path';
import { parseFrontmatter } from 'astro/markdown';
import { collectionSources } from '../../../src/content/sources.ts';
import { checkAttachmentFiles } from '../../../src/lib/attachments.ts';
import { validateContent, type ContentSnapshot, type RawContentEntry } from '../../../src/lib/content-integrity.ts';
import { digest, type Baseline, type PlanData, type PlannedAttachment } from './plan.ts';

export type WorkspaceEntry = RawContentEntry & { digest: string };

export function newPointPath(slug: string) {
  return `${collectionSources.points.base}/${slug}.md`;
}

export function attachmentEntry({ id, path, filename, mimeType, size }: PlannedAttachment) {
  const source = `${collectionSources.attachments.base}/${id.slice('attachment:'.length)}.json`;
  return { source, data: { id, path, filename, mimeType, size } };
}

export async function checkPoints(
  workspace: string,
  snapshot: ContentSnapshot,
  plans: readonly Pick<PlanData, 'draft' | 'target' | 'overwrite' | 'attachments' | 'markdown'>[],
) {
  const replaced = new Set(plans.filter((plan) => plan.overwrite).map((plan) => plan.target));
  const attachments = [...(snapshot.attachments ?? [])];
  const pending = new Set<string>();
  for (const plan of plans) {
    for (const file of plan.attachments.filter((item) => item.approved)) {
      const entry = attachmentEntry(file);
      pending.add(file.path);
      if (!attachments.some((existing) => existing.source === entry.source)) attachments.push(entry);
    }
  }
  const result = validateContent({
    ...snapshot,
    attachments,
    points: [
      ...snapshot.points.filter((entry) => !replaced.has(entry.source)),
      ...plans.map((plan) => ({ source: plan.target, data: plan.draft, body: plan.markdown })),
    ],
  });
  const issues = await checkAttachmentFiles(workspace, result.entities.attachments ?? [], pending);
  return { ...result, ok: result.ok && !issues.length, diagnostics: [...result.diagnostics, ...issues] };
}

export async function workspaceId(workspace: string): Promise<string> {
  return digest(await realpath(workspace));
}

export async function resolveTarget(workspace: string, path: string): Promise<string> {
  const parts = path.split('/');
  const reserved = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;
  if (parts.some((part) => !part || /[. ]$|[<>"|?*\\:\0]/.test(part) || reserved.test(part))) {
    throw new Error('无效的目标路径，请重新预览。');
  }
  let current = await realpath(workspace);
  for (const part of parts) {
    current = join(current, part);
    const info = await lstat(current).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (info?.isSymbolicLink()) throw new Error(`目标路径包含符号链接 ${path}，请重新预览。`);
  }
  return current;
}

export async function baselineFor(workspace: string, path: string): Promise<Baseline> {
  const target = await resolveTarget(workspace, path);
  try {
    if (!(await lstat(target)).isFile()) throw new Error('目标需要是普通文件。');
    return { path, digest: digest(await readFile(target)) };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { path, digest: null };
    throw new Error(`无法读取目标文件 ${path}`, { cause: error });
  }
}

export async function readWorkspace(workspace: string) {
  const root = await stat(workspace).catch(() => null);
  if (!root?.isDirectory()) throw new Error('请指定可读取的工作区目录。');

  async function readCollection(key: keyof typeof collectionSources): Promise<WorkspaceEntry[]> {
    const { base, pattern } = collectionSources[key];
    const files = await glob(pattern, { cwd: await resolveTarget(workspace, base), expandDirectories: false });
    return Promise.all(files.sort().map(async (file) => {
      const source = posix.join(base, file);
      try {
        const bytes = await readFile(await resolveTarget(workspace, source));
        const text = bytes.toString('utf8');
        const point = key === 'points' ? parseFrontmatter(text) : null;
        const data = point ? point.frontmatter : JSON.parse(text);
        return { source, data, body: point?.content, digest: digest(bytes) };
      } catch (error) {
        throw new Error(`无法读取内容集合文件 ${source}`, { cause: error });
      }
    }));
  }
  const [paths, stages, modules, points, placements, resources, attachments] = await Promise.all([
    readCollection('paths'), readCollection('stages'), readCollection('modules'),
    readCollection('points'), readCollection('placements'), readCollection('resources'),
    readCollection('attachments'),
  ]);
  return { paths, stages, modules, points, placements, resources, attachments };
}
