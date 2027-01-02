import { knowledgePointSchema } from '../../../src/content/schemas.ts';
import { attachmentPaths } from '../../../src/lib/attachments.ts';
import type { ContentSnapshot } from '../../../src/lib/content-integrity.ts';
import { digest, originalPath, planStatus, type ImportPlan } from './plan.ts';
import { attachmentFiles } from './attachments.ts';
import {
  assertAttachmentTotal, assertPlanFileLimits, isAttachmentPath, scanAttachmentUsage,
} from './limits.ts';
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

export function assertPlanIntegrity(input: ImportPlan): ImportPlan {
  if (!input || input.version !== 1 || !input.integrity) throw new Error('请确认有效的预览计划。');
  const plan = structuredClone(input);
  const { integrity, ...body } = plan;
  if (digest(JSON.stringify(body)) !== integrity) {
    throw new Error('确认标识不匹配或计划已改变，请重新预览。');
  }
  if (!Array.isArray(plan.diagnostics) || plan.status !== planStatus(plan.diagnostics)) {
    throw new Error('计划状态已改变，请重新预览。');
  }
  return plan;
}

export function requireConfirmablePlan(input: ImportPlan): ImportPlan {
  const plan = assertPlanIntegrity(input);
  if (plan.status === 'blocked') {
    throw new Error('计划已阻断，请修正后重新预览。');
  }
  if (!plan.attachments) throw new Error('请重新预览以确认附件。');
  return plan;
}

function confirmed(input: ImportPlan, options: ApplyOptions): ImportPlan {
  const plan = assertPlanIntegrity(input);
  if ((!options.skip && options.confirm !== plan.integrity) ||
      (options.skip && options.confirm !== undefined)) {
    throw new Error('确认标识不匹配或计划已改变，请重新预览。');
  }
  if (options.skip) return plan;
  return requireConfirmablePlan(plan);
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

export function planFileChanges(plan: ImportPlan, snapshot: ContentSnapshot): FileChange[] {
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
  return changes;
}

export async function validatePlanBaselines(
  workspace: string,
  plans: readonly ImportPlan[],
): Promise<void> {
  const expected = new Map<string, string | null>();
  for (const plan of plans) {
    for (const change of plan.baseline) {
      if (expected.has(change.path) && expected.get(change.path) !== change.digest) {
        throw new Error(`${change.path} 的批次预览基线不一致，请重新预览。`);
      }
      expected.set(change.path, change.digest);
    }
  }
  for (const [path, expectedDigest] of expected) {
    const current = await baselineFor(workspace, path);
    if (current.digest !== expectedDigest) throw new Error(`${path} 已改变，请重新预览。`);
  }
}

export function preparePlanChanges(
  plans: readonly ImportPlan[],
  snapshot: ContentSnapshot,
): { changes: FileChange[]; byPlan: FileChange[][] } {
  const byPlan = plans.map((plan) => planFileChanges(plan, snapshot));
  const changes: FileChange[] = [];
  const byPath = new Map<string, FileChange>();
  for (const change of byPlan.flat()) {
    const existing = byPath.get(change.path);
    if (existing && (existing.digest !== change.digest || digest(existing.content) !== digest(change.content))) {
      throw new Error(`批次内目标 ${change.path} 内容冲突，请重新预览。`);
    }
    if (!existing) {
      byPath.set(change.path, change);
      changes.push(change);
    }
  }
  return { changes, byPlan };
}

export function writesFromChanges(changes: readonly FileChange[]): FileChange[] {
  return changes.filter((change) => change.digest !== digest(change.content));
}

export interface CommittedPlans {
  writes: FileChange[];
  writtenByPlan: string[][];
}

export async function commitPlans(
  workspace: string,
  plans: readonly ImportPlan[],
  warnings: string[],
): Promise<CommittedPlans> {
  return withWorkspaceLock(workspace, async () => {
    const snapshot = await readWorkspace(workspace);
    const checked = await checkPoints(workspace, snapshot, plans);
    if (!checked.ok) throw new Error(`${checked.diagnostics[0].message}，请重新预览。`);
    assertPlanFileLimits(plans);
    const prepared = preparePlanChanges(plans, snapshot);
    await validatePlanBaselines(workspace, plans);
    const writes = writesFromChanges(prepared.changes);
    const writePaths = new Set(writes.map(({ path }) => path));
    const involvedSources = plans
      .filter((_, index) => prepared.byPlan[index].some(({ path }) =>
        writePaths.has(path) && isAttachmentPath(path)))
      .map(({ source }) => source);
    assertAttachmentTotal(await scanAttachmentUsage(workspace), writes, involvedSources);
    await writeTransaction(workspace, writes, warnings);
    return {
      writes,
      writtenByPlan: prepared.byPlan.map((changes) => writesFromChanges(changes)
        .filter(({ path }) => writePaths.has(path))
        .map(({ path }) => path)),
    };
  }, warnings);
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
  const committed = await commitPlans(workspace, [plan], warnings);
  const written = committed.writes.map(({ path }) => path);
  return { status: 'applied', written, ...(warnings.length ? { warnings } : {}) };
}
