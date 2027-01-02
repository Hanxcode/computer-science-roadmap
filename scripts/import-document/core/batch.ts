import {
  assertPlanIntegrity,
  commitPlans,
  planFileChanges,
  requireConfirmablePlan,
  writesFromChanges,
} from './apply.ts';
import { IMPORT_LIMITS, ImportLimitError } from '../limits.ts';
import {
  attachmentTotalAfter,
  attachmentTotalMessage,
  isAttachmentPath,
  scanAttachmentUsage,
  type CountedWrite,
} from './limits.ts';
import { digest, freeze, seal, type Diagnostic, type ImportPlan } from './plan.ts';
import { previewImport, type PreviewOptions } from './preview.ts';
import type { FileChange } from './transaction.ts';
import { readWorkspace, workspaceId } from './workspace.ts';

export type BatchEntryOptions = Omit<PreviewOptions, 'workspace'>;

export interface BatchPreviewEntry {
  file: string;
  options?: BatchEntryOptions;
}

export type BatchPreviewInput = string | BatchPreviewEntry;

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

function assertBatchCount(count: number): void {
  if (count <= IMPORT_LIMITS.maxBatchFiles) return;
  throw new ImportLimitError(
    'BATCH_TOO_LARGE',
    `单次批量最多导入 ${IMPORT_LIMITS.maxBatchFiles} 个文件，本次包含 ${count} 个。`,
    IMPORT_LIMITS.maxBatchFiles,
    count,
  );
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

function withBatchDiagnostic(
  plan: ImportPlan,
  diagnostic: Diagnostic,
  conflictingTargets: readonly string[] = [],
): ImportPlan {
  const { integrity: _integrity, status: _status, ...body } = plan;
  return seal({
    ...body,
    conflicts: [...new Set([...body.conflicts, ...conflictingTargets])],
    diagnostics: [...body.diagnostics, diagnostic],
  });
}

function attachmentConflicts(changes: (FileChange & { entry: BatchEntry })[]) {
  const conflicts = new Map<string, string>();
  for (const [path, targets] of Map.groupBy(changes, ({ path }) => path)) {
    const [first, ...others] = targets;
    if (others.every((other) => other.digest === first.digest &&
        Buffer.compare(other.content, first.content) === 0)) continue;
    const sources = targets.map(({ entry }) => `第 ${entry.index + 1} 项 ${entry.source}`).join('、');
    conflicts.set(path, `批次内${sources} 的附件目标 ${path} 内容冲突。`);
  }
  return conflicts;
}

async function reviewBatchAttachments(
  workspace: string,
  entries: BatchEntry[],
): Promise<BatchEntry[]> {
  const candidates = entries.filter(({ state, plan }) => state === 'confirmable' &&
    (plan.original.visibility !== 'local' || plan.attachments.some(({ approved }) => approved)));
  if (candidates.length < 2) return entries;

  const snapshot = await readWorkspace(workspace);
  const changes = candidates.flatMap((entry) => planFileChanges(entry.plan, snapshot)
    .filter(({ path }) => path !== entry.plan.target)
    .map((change) => ({ ...change, entry })));
  const conflicts = attachmentConflicts(changes);
  const reviewed = [...entries];
  const writes: CountedWrite[] = [];
  const contributors = new Set<BatchEntry>();
  for (const [entry, targets] of Map.groupBy(changes, ({ entry }) => entry)) {
    const paths = targets.map(({ path }) => path).filter((path) => conflicts.has(path));
    if (paths.length) {
      const plan = withBatchDiagnostic(entry.plan, {
        severity: 'error',
        code: 'BATCH_CONFLICT',
        source: entry.source,
        message: paths.map((path) => conflicts.get(path)).join('') + '请撤销其中一项公开或统一附件文件名后重新预览。',
      }, paths);
      reviewed[entry.index] = { ...entry, state: 'blocked', plan };
      continue;
    }
    const pending = writesFromChanges(targets.filter(({ path }) => isAttachmentPath(path)));
    if (!pending.length) continue;
    contributors.add(entry);
    writes.push(...pending);
  }
  if (contributors.size < 2) return reviewed;

  const usage = await scanAttachmentUsage(workspace);
  const projected = attachmentTotalAfter(usage, writes);
  if (projected <= IMPORT_LIMITS.maxAttachmentTotalBytes) return reviewed;

  const sources = [...contributors].map(({ source }) => source).join('、');
  const message = `若全部确认（${sources}），${attachmentTotalMessage(usage.total, projected)}` +
    '请跳过部分文件，或调整公开选项后重新预览。';
  return reviewed.map((entry) => {
    if (!contributors.has(entry)) return entry;
    const plan = withBatchDiagnostic(entry.plan, {
      severity: 'warning',
      code: 'ATTACHMENT_TOTAL_TOO_LARGE',
      source: entry.source,
      message,
      limitBytes: IMPORT_LIMITS.maxAttachmentTotalBytes,
      actualBytes: projected,
    });
    return { ...entry, plan };
  });
}

export async function previewImportBatch(
  inputs: readonly BatchPreviewInput[],
  options: BatchPreviewOptions = {},
): Promise<ImportBatch> {
  if (!inputs.length) throw new Error('请至少提供一个原始文件。');
  assertBatchCount(inputs.length);
  const previews: { index: number; source: string; plan: ImportPlan }[] = [];
  for (const [index, input] of inputs.entries()) {
    const file = typeof input === 'string' ? input : input?.file;
    if (typeof file !== 'string' || !file) throw new Error('请为批次中的每个条目提供原始文件。');
    const previewOptions: PreviewOptions = {
      ...(typeof input === 'string' ? {} : input.options),
      workspace: options.workspace,
    };
    const plan = await previewImport(file, previewOptions);
    previews.push({ index, source: plan.source, plan });
  }
  const candidates = previews.filter(({ plan }) => plan.status !== 'blocked');
  const resolvedEntries: BatchEntry[] = previews.map(({ index, source, plan }) => {
    const conflicts = candidates.filter((other) => other.index !== index && collides(plan, other.plan));
    const resolved = conflicts.length
      ? withBatchDiagnostic(plan, {
          severity: 'error',
          code: 'BATCH_CONFLICT',
          source,
          message: `批次内第 ${conflicts.map(({ index: other }) => other + 1).join('、')} 个文件也使用相同的目标或知识点标识，请更换 ID 和地址或分别导入。`,
        }, conflicts.map(({ plan: other }) => other.target))
      : plan;
    return {
      index,
      source,
      state: resolved.status === 'blocked' ? 'blocked' : 'confirmable',
      plan: resolved,
    };
  });
  const entries = await reviewBatchAttachments(options.workspace ?? process.cwd(), resolvedEntries);
  const body: BatchData = {
    kind: 'import-batch',
    version: 1,
    workspaceId: entries[0].plan.workspaceId,
    status: batchStatus(entries),
    entries,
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
  assertBatchCount(entries.length);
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
