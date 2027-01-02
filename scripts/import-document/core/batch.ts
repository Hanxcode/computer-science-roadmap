import {
  assertPlanIntegrity,
  commitPlans,
  requireConfirmablePlan,
} from './apply.ts';
import { IMPORT_LIMITS, ImportLimitError } from './limits.ts';
import { digest, freeze, seal, type Diagnostic, type ImportPlan } from './plan.ts';
import { previewImport, type PreviewOptions } from './preview.ts';
import { workspaceId } from './workspace.ts';

export type BatchEntryState = 'confirmable' | 'blocked';

export interface BatchEntry {
  index: number;
  source: string;
  state: BatchEntryState;
  plan: ImportPlan;
}

export interface BatchData {
  kind: 'import-batch';
  version: 1;
  workspaceId: string;
  status: 'ready' | 'warning' | 'blocked';
  entries: BatchEntry[];
}

export type ImportBatch = Readonly<BatchData & { integrity: string }>;

export interface BatchPreviewOptions {
  workspace?: string;
}

export type BatchDecision =
  | { index: number; state: 'confirmed'; integrity: string }
  | { index: number; state: 'skipped' };

export interface BatchApplyEntry {
  index: number;
  source: string;
  state: 'applied' | 'skipped';
  written: string[];
}

export interface BatchApplyResult {
  status: 'applied' | 'skipped';
  entries: BatchApplyEntry[];
  written: string[];
  warnings?: string[];
}

export interface BatchApplyOptions {
  workspace?: string;
}

function batchStatus(entries: readonly BatchEntry[]): BatchData['status'] {
  if (entries.some((entry) => entry.state === 'blocked')) return 'blocked';
  if (entries.some((entry) => entry.plan.status === 'warning')) return 'warning';
  return 'ready';
}

function collides(first: ImportPlan, second: ImportPlan): boolean {
  return first.target === second.target ||
    first.draft.id === second.draft.id ||
    first.draft.slug === second.draft.slug;
}

function withBatchConflict(
  plan: ImportPlan,
  diagnostic: Diagnostic,
  conflictingTargets: readonly string[],
): ImportPlan {
  const { integrity: _integrity, status: _status, ...body } = plan;
  return seal({
    ...body,
    conflicts: [...new Set([...body.conflicts, ...conflictingTargets])],
    diagnostics: [...body.diagnostics, diagnostic],
  });
}

export async function previewImportBatch(
  files: readonly string[],
  options: BatchPreviewOptions = {},
): Promise<ImportBatch> {
  if (!files.length) throw new Error('请至少提供一个原始文件。');
  if (files.length > IMPORT_LIMITS.maxBatchFiles) {
    throw new ImportLimitError(
      'BATCH_TOO_LARGE',
      `单次批量最多导入 ${IMPORT_LIMITS.maxBatchFiles} 个文件，本次选择了 ${files.length} 个。`,
      IMPORT_LIMITS.maxBatchFiles,
      files.length,
    );
  }
  const previewOptions: PreviewOptions = { workspace: options.workspace };
  const previews: { index: number; source: string; plan: ImportPlan }[] = [];
  for (const [index, file] of files.entries()) {
    const plan = await previewImport(file, previewOptions);
    previews.push({ index, source: plan.source, plan });
  }
  const candidates = previews.filter(({ plan }) => plan.status !== 'blocked');
  const entries = previews.map(({ index, source, plan }) => {
    const conflicts = candidates.filter((other) => other.index !== index && collides(plan, other.plan));
    const resolved = conflicts.length
      ? withBatchConflict(plan, {
          severity: 'error',
          code: 'BATCH_CONFLICT',
          source,
          message: `批次内第 ${conflicts.map(({ index: other }) => other + 1).join('、')} 个文件也使用相同的目标或知识点标识，请修改文件名或分别导入。`,
        }, conflicts.map(({ plan: other }) => other.target))
      : plan;
    return {
      index,
      source,
      state: resolved.status === 'blocked' ? 'blocked' : 'confirmable',
      plan: resolved,
    } as const;
  });
  const body: BatchData = {
    kind: 'import-batch',
    version: 1,
    workspaceId: entries[0].plan.workspaceId,
    status: batchStatus(entries),
    entries: [...entries],
  };
  return freeze({ ...body, integrity: digest(JSON.stringify(body)) });
}

function verifyBatch(input: ImportBatch): BatchEntry[] {
  if (!input || input.kind !== 'import-batch' || input.version !== 1 || !input.integrity) {
    throw new Error('请确认有效的批次预览。');
  }
  const batch = structuredClone(input);
  const { integrity, ...body } = batch;
  if (digest(JSON.stringify(body)) !== integrity) {
    throw new Error('批次确认标识不匹配或计划已改变，请重新预览。');
  }
  if (!Array.isArray(batch.entries) || !batch.entries.length) {
    throw new Error('批次预览中没有可导入文件，请重新预览。');
  }
  const entries = batch.entries.map((entry, index): BatchEntry => {
    if (!entry || entry.index !== index || typeof entry.source !== 'string') {
      throw new Error('批次预览结构无效，请重新预览。');
    }
    const plan = assertPlanIntegrity(entry.plan);
    const expectedState = plan.status === 'blocked' ? 'blocked' : 'confirmable';
    if (entry.source !== plan.source || entry.state !== expectedState) {
      throw new Error('批次预览状态无效，请重新预览。');
    }
    if (plan.workspaceId !== batch.workspaceId) {
      throw new Error('批次内工作区不一致，请重新预览。');
    }
    return { index, source: entry.source, state: expectedState, plan };
  });
  if (batch.status !== batchStatus(entries)) {
    throw new Error('批次预览状态无效，请重新预览。');
  }
  return entries;
}

function verifyDecisions(entries: readonly BatchEntry[], decisions: readonly BatchDecision[]) {
  if (!Array.isArray(decisions) || decisions.length !== entries.length) {
    throw new Error('请为批次中的每个文件明确选择确认或跳过。');
  }
  const byIndex = new Map<number, BatchDecision>();
  for (const decision of decisions) {
    if (!decision || !Number.isInteger(decision.index) ||
        (decision.state !== 'confirmed' && decision.state !== 'skipped') ||
        byIndex.has(decision.index)) {
      throw new Error('批次确认或跳过选项无效。');
    }
    byIndex.set(decision.index, decision);
  }
  return entries.map((entry): {
    entry: BatchEntry;
    plan: ImportPlan;
    decision: BatchDecision;
  } => {
    const decision = byIndex.get(entry.index);
    if (!decision) throw new Error(`请为第 ${entry.index + 1} 个文件明确选择确认或跳过。`);
    if (decision.state === 'confirmed') {
      if (entry.state === 'blocked') {
        throw new Error(`第 ${entry.index + 1} 个文件已阻断，不能确认应用；请修正后重新预览或明确跳过。`);
      }
      if (decision.integrity !== entry.plan.integrity) {
        throw new Error(`第 ${entry.index + 1} 个文件的确认标识不匹配，请重新预览。`);
      }
      return { entry, plan: requireConfirmablePlan(entry.plan), decision };
    }
    return { entry, plan: assertPlanIntegrity(entry.plan), decision };
  });
}

export async function applyImportBatch(
  input: ImportBatch,
  decisions: readonly BatchDecision[],
  options: BatchApplyOptions = {},
): Promise<BatchApplyResult> {
  const entries = verifyBatch(input);
  if (entries.length > IMPORT_LIMITS.maxBatchFiles) {
    throw new ImportLimitError(
      'BATCH_TOO_LARGE',
      `单次批量最多导入 ${IMPORT_LIMITS.maxBatchFiles} 个文件，此批次包含 ${entries.length} 个。`,
      IMPORT_LIMITS.maxBatchFiles,
      entries.length,
    );
  }
  const resolved = verifyDecisions(entries, decisions);
  const confirmed = resolved.filter(({ decision }) => decision.state === 'confirmed');
  if (!confirmed.length) {
    return {
      status: 'skipped',
      entries: resolved.map(({ entry }) => ({
        index: entry.index,
        source: entry.source,
        state: 'skipped',
        written: [],
      })),
      written: [],
    };
  }
  const workspace = options.workspace ?? process.cwd();
  if (await workspaceId(workspace) !== entries[0].plan.workspaceId) {
    throw new Error('工作区已改变，请重新预览。');
  }
  const warnings: string[] = [];
  const committed = await commitPlans(workspace, confirmed.map(({ plan }) => plan), warnings);
  const writtenByIndex = new Map(confirmed.map(({ entry }, position) => [
    entry.index,
    committed.writtenByPlan[position],
  ]));
  return {
    status: 'applied',
    entries: resolved.map(({ entry, decision }) => ({
      index: entry.index,
      source: entry.source,
      state: decision.state === 'confirmed' ? 'applied' : 'skipped',
      written: writtenByIndex.get(entry.index) ?? [],
    })),
    written: committed.writes.map(({ path }) => path),
    ...(warnings.length ? { warnings } : {}),
  };
}
