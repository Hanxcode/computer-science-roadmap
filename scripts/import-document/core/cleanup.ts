import { SITE_BASE_URL } from '../../../site.config.mjs';
import { attachmentSchema, knowledgePointSchema, type AttachmentData } from '../../../src/content/schemas.ts';
import { attachmentPaths } from '../../../src/lib/attachments.ts';
import { digest, freeze, type Baseline } from './plan.ts';
import { deleteTransaction, withWorkspaceLock } from './transaction.ts';
import { baselineFor, readWorkspace, workspaceId, type WorkspaceEntry } from './workspace.ts';

export interface UnreferencedAttachment {
  readonly id: string;
  readonly filename: string;
  readonly metadataPath: string;
  readonly path: string;
  readonly metadataDigest: string;
  readonly fileDigest: string | null;
}

export interface UnreferencedAttachmentReport {
  readonly version: 1;
  readonly kind: 'unreferenced-attachment-report';
  readonly workspaceId: string;
  readonly attachments: readonly UnreferencedAttachment[];
  readonly integrity: string;
}

export interface UnreferencedAttachmentDeleteResult {
  status: 'deleted';
  deleted: string[];
  warnings?: string[];
}

interface ValidAttachmentEntry {
  metadataPath: string;
  metadataDigest: string;
  data: AttachmentData;
}

function pointReferences(entry: WorkspaceEntry) {
  const parsed = knowledgePointSchema.safeParse(entry.data);
  const raw = entry.data as { attachmentIds?: unknown; slug?: unknown } | null;
  const ids = parsed.success
    ? parsed.data.attachmentIds ?? []
    : Array.isArray(raw?.attachmentIds)
      ? raw.attachmentIds.filter((id): id is string => typeof id === 'string')
      : [];
  const slug = parsed.success ? parsed.data.slug : typeof raw?.slug === 'string' ? raw.slug : null;
  const documentUrl = slug
    ? new URL(`knowledge/${encodeURIComponent(slug)}/`, SITE_BASE_URL).href
    : SITE_BASE_URL;
  return {
    ids,
    paths: typeof entry.body === 'string' ? attachmentPaths(entry.body, documentUrl) : new Set<string>(),
  };
}

function validAttachments(entries: readonly WorkspaceEntry[]): ValidAttachmentEntry[] {
  return entries.flatMap((entry) => {
    const parsed = attachmentSchema.safeParse(entry.data);
    return parsed.success
      ? [{ metadataPath: entry.source, metadataDigest: entry.digest, data: parsed.data }]
      : [];
  });
}

async function computeReport(workspace: string): Promise<UnreferencedAttachmentReport> {
  const snapshot = await readWorkspace(workspace);
  const ids = new Set<string>();
  const paths = new Set<string>();
  for (const entry of snapshot.points) {
    const references = pointReferences(entry);
    for (const id of references.ids) ids.add(id);
    for (const path of references.paths) paths.add(path);
  }
  const valid = validAttachments(snapshot.attachments);
  const idCounts = new Map<string, number>();
  const pathCounts = new Map<string, number>();
  for (const { data } of valid) {
    idCounts.set(data.id, (idCounts.get(data.id) ?? 0) + 1);
    pathCounts.set(data.path, (pathCounts.get(data.path) ?? 0) + 1);
  }
  const attachments: UnreferencedAttachment[] = [];
  for (const entry of valid) {
    const { id, filename, path } = entry.data;
    if (ids.has(id) || paths.has(path)) continue;
    if (idCounts.get(id) !== 1 || pathCounts.get(path) !== 1) continue;
    const file = await baselineFor(workspace, path);
    attachments.push({
      id,
      filename,
      metadataPath: entry.metadataPath,
      path,
      metadataDigest: entry.metadataDigest,
      fileDigest: file.digest,
    });
  }
  attachments.sort((left, right) => left.metadataPath.localeCompare(right.metadataPath));
  const body = {
    version: 1 as const,
    kind: 'unreferenced-attachment-report' as const,
    workspaceId: await workspaceId(workspace),
    attachments,
  };
  return freeze({ ...body, integrity: digest(JSON.stringify(body)) });
}

export async function reportUnreferencedAttachments(
  options: { workspace?: string } = {},
): Promise<UnreferencedAttachmentReport> {
  return computeReport(options.workspace ?? process.cwd());
}

function assertReportIntegrity(input: UnreferencedAttachmentReport): UnreferencedAttachmentReport {
  if (!input || input.version !== 1 || input.kind !== 'unreferenced-attachment-report' ||
      typeof input.integrity !== 'string' || !Array.isArray(input.attachments)) {
    throw new Error('请确认有效的无引用附件报告。');
  }
  const { integrity, ...body } = input;
  if (digest(JSON.stringify(body)) !== integrity) {
    throw new Error('确认标识不匹配或报告已改变，请重新生成报告。');
  }
  return input;
}

export async function deleteUnreferencedAttachments(
  input: UnreferencedAttachmentReport,
  options: { workspace?: string; confirm?: string } = {},
): Promise<UnreferencedAttachmentDeleteResult> {
  const report = assertReportIntegrity(input);
  if (options.confirm !== report.integrity) {
    throw new Error('确认标识不匹配或报告已改变，请重新生成报告。');
  }
  const workspace = options.workspace ?? process.cwd();
  if (await workspaceId(workspace) !== report.workspaceId) throw new Error('工作区已改变，请重新生成报告。');
  const warnings: string[] = [];
  const deleted = await withWorkspaceLock(workspace, async () => {
    const current = await computeReport(workspace);
    if (current.workspaceId !== report.workspaceId ||
        JSON.stringify(current.attachments) !== JSON.stringify(report.attachments)) {
      throw new Error('无引用附件状态已改变，请重新生成报告。');
    }
    const removals: Baseline[] = [];
    for (const item of report.attachments) {
      removals.push({ path: item.metadataPath, digest: item.metadataDigest });
      if (item.fileDigest !== null) removals.push({ path: item.path, digest: item.fileDigest });
    }
    if (removals.length) await deleteTransaction(workspace, removals, warnings);
    return removals.map(({ path }) => path);
  }, warnings);
  return { status: 'deleted', deleted, ...(warnings.length ? { warnings } : {}) };
}
