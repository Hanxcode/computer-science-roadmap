import { readFile } from 'node:fs/promises';
import { buffer } from 'node:stream/consumers';
import { parseArgs } from 'node:util';
import { DIFFICULTIES } from '../../src/lib/point-taxonomy.ts';
import { IMPORT_LIMITS } from './limits.ts';

const MIB = 1024 * 1024;
const help = `node scripts/import-document/cli.ts preview <文件> [预览选项] [--workspace <目录>]
node scripts/import-document/cli.ts apply <计划.json|-> (--confirm <integrity> | --skip) [--workspace <目录>]
node scripts/import-document/cli.ts batch-preview <文件> <文件>... [--workspace <目录>]
node scripts/import-document/cli.ts batch-apply <批次.json|-> (--confirm <序号>=<integrity> | --skip <序号>)... [--workspace <目录>]
node scripts/import-document/cli.ts unreferenced-report [--workspace <目录>]
node scripts/import-document/cli.ts unreferenced-delete <报告.json|-> --confirm <integrity> [--workspace <目录>]

preview 只读预览单个 Markdown、TXT、普通文本型 PDF 或 DOCX 文件，将导入计划以 JSON 输出到标准输出。
  --title <标题> --summary <简介> --difficulty <${DIFFICULTIES.join('|')}>
  --id <point:slug> --slug <slug>  指定新知识点的 ID 和地址，避开冲突。
  --overwrite --id <已有知识点 ID>  预览覆盖已有知识点。
  --original local  仅在本机留存原始文件（默认）。
  --original repository  批准将原始文件存入公开仓库。
  --original public  批准将原始文件作为网站公开附件。
  --publish-attachment <attachment:ID>  批准公开指定附件，可多次使用。

apply 从文件或标准输入（-）读取计划。核对计划后用其 integrity 值确认写入，或用 --skip 跳过。
batch-preview 为每个文件生成独立计划、诊断和状态，输出包含全部计划的导入批次，不修改工作区。
batch-apply 要求为批次中的每个文件明确选择确认或跳过；阻断文件不能确认，只能修正后重新预览或跳过。
unreferenced-report 只读报告没有有效引用的附件及其元数据，不修改或删除任何文件。
unreferenced-delete 读取同一份无引用附件报告，核对 integrity 后原子删除报告中仍无引用的附件元数据与公开文件。
限制：单个原始文件与单个附件不超过 ${IMPORT_LIMITS.maxFileBytes} 字节（${IMPORT_LIMITS.maxFileBytes / MIB} MiB）；DOCX 解压后全部条目不超过 ${IMPORT_LIMITS.maxDocxExpandedBytes} 字节（${IMPORT_LIMITS.maxDocxExpandedBytes / MIB} MiB）；单次批量最多 ${IMPORT_LIMITS.maxBatchFiles} 个文件；仓库附件与留存原件总量不超过 ${IMPORT_LIMITS.maxAttachmentTotalBytes} 字节（${IMPORT_LIMITS.maxAttachmentTotalBytes / MIB} MiB）。超限计划以 SOURCE_TOO_LARGE、ATTACHMENT_TOO_LARGE、DOCX_EXPANDED_TOO_LARGE 或 ATTACHMENT_TOTAL_TOO_LARGE 诊断阻断；批次数量超过上限时直接失败。
退出码：0 就绪、已写入、已跳过或已删除，1 预览有警告，2 已阻断、参数错误或应用失败。`;

async function readJson(file: string) {
  const bytes = file === '-' ? await buffer(process.stdin) : await readFile(file);
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : 'utf-8';
  return JSON.parse(new TextDecoder(encoding, { fatal: true }).decode(bytes));
}

function batchIndex(value: string, option: string): number {
  if (!/^(0|[1-9]\d*)$/.test(value)) throw new Error(`--${option} 需要从 0 开始的批次序号。`);
  return Number(value);
}

function rejectDuplicateOptions(tokens: readonly { kind: string; name?: string }[]) {
  const seen = new Set<string>();
  for (const token of tokens) {
    if (token.kind !== 'option' || !token.name) continue;
    if (seen.has(token.name)) throw new Error(`--${token.name} 只能指定一次。`);
    seen.add(token.name);
  }
}

async function runUnreferencedReport(args: string[]) {
  const { values, tokens } = parseArgs({
    args,
    tokens: true,
    options: {
      help: { type: 'boolean' },
      workspace: { type: 'string' },
    },
  });
  rejectDuplicateOptions(tokens);
  if (values.help) {
    console.log(help);
    return;
  }
  const { reportUnreferencedAttachments } = await import('./core/cleanup.ts');
  const report = await reportUnreferencedAttachments({ workspace: values.workspace });
  console.log(JSON.stringify(report, null, 2));
}

async function runUnreferencedDelete(args: string[]) {
  const { positionals, values, tokens } = parseArgs({
    args,
    allowPositionals: true,
    tokens: true,
    options: {
      help: { type: 'boolean' },
      workspace: { type: 'string' },
      confirm: { type: 'string' },
    },
  });
  rejectDuplicateOptions(tokens);
  if (values.help) {
    console.log(help);
    return;
  }
  if (positionals.length !== 1) throw new Error(help);
  if (!values.confirm?.trim()) throw new Error('unreferenced-delete 需要用 --confirm <integrity> 明确确认删除。');
  const { deleteUnreferencedAttachments } = await import('./core/cleanup.ts');
  const report = await readJson(positionals[0]);
  const result = await deleteUnreferencedAttachments(report, {
    workspace: values.workspace,
    confirm: values.confirm,
  });
  console.log(JSON.stringify(result, null, 2));
}

async function runBatchApply(args: string[]) {
  const { positionals, values } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      help: { type: 'boolean' },
      workspace: { type: 'string' },
      confirm: { type: 'string', multiple: true },
      skip: { type: 'string', multiple: true },
    },
  });
  if (values.help) {
    console.log(help);
    return;
  }
  if (positionals.length !== 1) throw new Error(help);
  const decisions = [
    ...(values.skip ?? []).map((value) => ({
      index: batchIndex(value, 'skip'),
      state: 'skipped' as const,
    })),
    ...(values.confirm ?? []).map((value) => {
      const match = value.match(/^(\d+)=(.+)$/s);
      if (!match) throw new Error('--confirm 需要 <序号>=<integrity>。');
      return {
        index: batchIndex(match[1], 'confirm'),
        state: 'confirmed' as const,
        integrity: match[2],
      };
    }),
  ];
  if (!decisions.length) throw new Error('batch-apply 需要为每个文件指定 --confirm 或 --skip。');
  const { applyImportBatch } = await import('./core/batch.ts');
  const batch = await readJson(positionals[0]);
  const result = await applyImportBatch(batch, decisions, { workspace: values.workspace });
  console.log(JSON.stringify(result, null, 2));
}

async function main() {
  const rawArgs = process.argv.slice(2);
  if (rawArgs[0] === 'batch-apply') {
    await runBatchApply(rawArgs.slice(1));
    return;
  }
  if (rawArgs[0] === 'unreferenced-report') {
    await runUnreferencedReport(rawArgs.slice(1));
    return;
  }
  if (rawArgs[0] === 'unreferenced-delete') {
    await runUnreferencedDelete(rawArgs.slice(1));
    return;
  }
  const { positionals, values, tokens } = parseArgs({
    args: rawArgs,
    allowPositionals: true,
    tokens: true,
    options: {
      help: { type: 'boolean' },
      workspace: { type: 'string' },
      id: { type: 'string' },
      slug: { type: 'string' },
      title: { type: 'string' },
      summary: { type: 'string' },
      difficulty: { type: 'string' },
      overwrite: { type: 'boolean' },
      original: { type: 'string' },
      'publish-attachment': { type: 'string', multiple: true },
      confirm: { type: 'string' },
      skip: { type: 'boolean' },
    },
  });
  const seen = new Set<string>();
  for (const token of tokens) {
    if (token.kind !== 'option') continue;
    if (token.name !== 'publish-attachment' && seen.has(token.name)) throw new Error(`--${token.name} 只能指定一次。`);
    seen.add(token.name);
  }
  const [command, file, ...rest] = positionals;
  const { help: showHelp, workspace, confirm, skip, ...options } = values;
  if (showHelp) {
    console.log(help);
  } else if (command === 'batch-preview') {
    const files = file ? [file, ...rest] : [];
    if (files.length < 2 || Object.keys(options).length || confirm !== undefined || skip) {
      throw new Error('batch-preview 只接受至少两个原始文件，以及可选的 --workspace。');
    }
    const { previewImportBatch } = await import('./core/batch.ts');
    const batch = await previewImportBatch(files, { workspace });
    console.log(JSON.stringify(batch, null, 2));
    process.exitCode = { ready: 0, warning: 1, blocked: 2 }[batch.status];
  } else if (!file || rest.length) {
    throw new Error(help);
  } else if (command === 'apply') {
    if (Object.keys(options).length || (skip ? confirm !== undefined : !confirm?.trim())) {
      throw new Error('apply 只接受 --confirm <integrity> 或 --skip 其中一项，以及可选的 --workspace。');
    }
    const plan = await readJson(file);
    const { applyImport } = await import('./core/apply.ts');
    const result = await applyImport(plan, { workspace, confirm, skip });
    console.log(JSON.stringify(result, null, 2));
  } else if (command !== 'preview' || confirm !== undefined || skip) {
    throw new Error(help);
  } else {
    const { difficulty, original, 'publish-attachment': publishAttachments, ...metadata } = options;
    const level = DIFFICULTIES.find((value) => value === difficulty);
    if (difficulty !== undefined && !level) {
      throw new Error(`--difficulty 请选择${DIFFICULTIES.join('、')}。`);
    }
    if (original !== undefined && original !== 'local' && original !== 'repository' && original !== 'public') {
      throw new Error('--original 请选择 local、repository 或 public。');
    }
    if (options.overwrite && !options.id?.trim()) {
      throw new Error('--overwrite 需要用 --id 指定已有知识点。');
    }
    const { previewImport } = await import('./core/preview.ts');
    const plan = await previewImport(file, { ...metadata, workspace, difficulty: level, original, publishAttachments });
    console.log(JSON.stringify(plan, null, 2));
    process.exitCode = { ready: 0, warning: 1, blocked: 2 }[plan.status];
  }
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 2;
}
