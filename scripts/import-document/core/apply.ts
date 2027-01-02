import { knowledgePointSchema } from '../../../src/content/schemas.ts';
import { attachmentPaths } from '../../../src/lib/attachments.ts';
import type { ContentSnapshot } from '../../../src/lib/content-integrity.ts';
import { digest, originalPath, type ImportPlan } from './plan.ts';
import { attachmentFiles } from './attachments.ts';
import { withWorkspaceLock, writeTransaction, type FileChange } from './transaction.ts';
import { baselineFor, checkPoints, newPointPath, readWorkspace, workspaceId } from './workspace.ts';

export interface ApplyOptions {
  workspace?: string;
  confirm?: string;
  skip?: boolean;
}

function renderPoint({ draft, markdown }: ImportPlan): Buffer {
  const fields = Object.entries(draft).map(([key, value]) => `${key}: ${JSON.stringify(value)}`);
  return Buffer.from(`---\n${fields.join('\n')}\n---\n\n${markdown}`);
}

function confirmed(input: ImportPlan, options: ApplyOptions): ImportPlan {
  if (!input || input.version !== 1 || !input.integrity) throw new Error('请确认有效的预览计划。');
  const plan = structuredClone(input);
  const { integrity, ...body } = plan;
  if ((!options.skip && options.confirm !== integrity) || digest(JSON.stringify(body)) !== integrity) {
    throw new Error('确认标识不匹配或计划已改变，请重新预览。');
  }
  if (options.skip) return plan;
  if (!['ready', 'warning'].includes(plan.status) ||
      !Array.isArray(plan.diagnostics) || plan.diagnostics.some((d) => d.severity === 'error')) {
    throw new Error('计划已阻断，请修正后重新预览。');
  }
  if (!plan.attachments) throw new Error('请重新预览以确认附件。');
  return plan;
}

function pointChange(plan: ImportPlan, snapshot: ContentSnapshot): FileChange {
  const { draft, target, overwrite, baseline } = plan;
  const previous = baseline[0];
  if (previous?.path !== target || overwrite !== (previous.digest !== null)) {
    throw new Error('知识点预览基线无效，请重新预览。');
  }
  if (overwrite) {
    const existing = snapshot.points.find((entry) => entry.source === target);
    const current = knowledgePointSchema.safeParse(existing?.data);
    if (!current.success || current.data.id !== draft.id || current.data.slug !== draft.slug) {
      throw new Error('覆盖目标已改变，请重新预览。');
    }
  } else if (target !== newPointPath(draft.slug)) {
    throw new Error('知识点目标无效，请重新预览。');
  }
  return { ...previous, content: renderPoint(plan) };
}

function retainedOriginal(plan: ImportPlan): FileChange[] {
  const { original, draft, source, baseline, overwrite } = plan;
  if (original.visibility === 'local') return [];
  const path = originalPath(original.visibility, draft.id, source);
  const previous = baseline[1];
  if (original.path !== path || previous?.path !== path || (!overwrite && previous.digest !== null)) {
    throw new Error('原件目标偏离预览基线，请重新预览。');
  }
  return [{ ...previous, content: Buffer.from(original.base64, 'base64') }];
}

export interface ApplyResult {
  status: 'applied' | 'skipped';
  written: string[];
  warnings?: string[];
}

export async function applyImport(input: ImportPlan, options: ApplyOptions): Promise<ApplyResult> {
  if (options.skip && options.confirm !== undefined) throw new Error('请只选择确认或跳过。');
  const plan = confirmed(input, options);
  if (options.skip) return { status: 'skipped', written: [] };
  const workspace = options.workspace ?? process.cwd();
  if (await workspaceId(workspace) !== plan.workspaceId) throw new Error('工作区已改变，请重新预览。');
  const warnings: string[] = [];
  const written = await withWorkspaceLock(workspace, async () => {
    const snapshot = await readWorkspace(workspace);
    const result = await checkPoints(workspace, snapshot, [plan]);
    if (!result.ok) throw new Error(`${result.diagnostics[0].message}，请重新预览。`);
    const changes = [pointChange(plan, snapshot), ...retainedOriginal(plan)];
    for (const file of attachmentFiles(plan.attachments)) {
      const previous = plan.baseline[changes.length];
      if (previous?.path !== file.path || (previous.digest && previous.digest !== digest(file.content))) {
        throw new Error('附件基线不匹配，请重新预览。');
      }
      changes.push({ ...previous, content: file.content });
    }
    const links = [...attachmentPaths(plan.markdown)].filter((path) => !changes.some((file) => file.path === path));
    if (changes.length + links.length !== plan.baseline.length ||
        links.some((path, index) => plan.baseline[changes.length + index].path !== path)) {
      throw new Error('预览基线无效，请重新预览。');
    }
    for (const change of plan.baseline) {
      const current = await baselineFor(workspace, change.path);
      if (current.digest !== change.digest) throw new Error(`${change.path} 已改变，请重新预览。`);
    }
    const writes = changes.filter((change) => change.digest !== digest(change.content));
    await writeTransaction(workspace, writes, warnings);
    return writes.map((change) => change.path);
  }, warnings);
  return { status: 'applied', written, ...(warnings.length ? { warnings } : {}) };
}
