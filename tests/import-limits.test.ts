import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { unzipSync } from 'fflate';
import { applyImport } from '../scripts/import-document/core/apply.ts';
import { applyImportBatch, previewImportBatch, type ImportBatch } from '../scripts/import-document/core/batch.ts';
import { digest, originalPath, seal, type ImportPlan } from '../scripts/import-document/core/plan.ts';
import { previewImport } from '../scripts/import-document/core/preview.ts';
import {
  attachmentEntry, readWorkspace, workspaceId,
} from '../scripts/import-document/core/workspace.ts';
import { IMPORT_LIMITS, ImportLimitError } from '../scripts/import-document/limits.ts';
import { validateContent } from '../src/lib/content-integrity.ts';
import { makeDocx, paragraph, textRun } from './helpers/docx-fixtures.ts';

const CLI = fileURLToPath(new URL('../scripts/import-document/cli.ts', import.meta.url));

function runCli(...args: string[]) {
  return spawnSync(process.execPath, [CLI, ...args], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
}

async function tempDirectory(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), 'roadmap-limits-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

async function tempWorkspace(t: TestContext) {
  const directory = await tempDirectory(t);
  const workspace = join(directory, 'site');
  await mkdir(workspace);
  return { directory, workspace };
}

async function sparseFile(path: string, size: number) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, '');
  await truncate(path, size);
}

async function diskBytes(root: string): Promise<number> {
  let total = 0;
  let entries;
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 0;
    throw error;
  }
  for (const entry of entries) {
    const child = join(root, entry.name);
    if (entry.isDirectory()) total += await diskBytes(child);
    else if (entry.isFile()) total += (await stat(child)).size;
  }
  return total;
}

async function workspaceAttachmentBytes(workspace: string): Promise<number> {
  return await diskBytes(join(workspace, 'public/attachments')) +
    await diskBytes(join(workspace, 'originals'));
}

async function writeLinkedSource(directory: string, stem: string, filename: string) {
  const source = join(directory, `${stem}.md`);
  await writeFile(source, `# ${stem}\n\n[资料](./${filename})`);
  return source;
}

async function approvedAttachmentPlan(source: string, workspace: string, slug: string) {
  const draft = await previewImport(source, { workspace, slug });
  const attachment = draft.attachments[0];
  assert.ok(attachment, JSON.stringify(draft.diagnostics));
  return previewImport(source, { workspace, slug, publishAttachments: [attachment.id] });
}

function expandedSize(bytes: Buffer): number {
  return Object.values(unzipSync(bytes)).reduce((total, part) => total + part.length, 0);
}

function docxWithExpandedSize(size: number): Buffer {
  const base = makeDocx(paragraph(textRun('大文档') + textRun('')));
  const fillerLength = size - expandedSize(base);
  assert.ok(fillerLength >= 0);
  const bytes = makeDocx(paragraph(textRun('大文档') + textRun('a'.repeat(fillerLength))));
  assert.equal(expandedSize(bytes), size);
  return bytes;
}

function asBatch(plans: readonly ImportPlan[]): ImportBatch {
  const entries = plans.map((plan, index) => ({
    index,
    source: plan.source,
    state: plan.status === 'blocked' ? 'blocked' as const : 'confirmable' as const,
    plan,
  }));
  const status: ImportBatch['status'] = entries.some((entry) => entry.state === 'blocked')
    ? 'blocked'
    : entries.some((entry) => entry.plan.status === 'warning')
      ? 'warning'
      : 'ready';
  const body = {
    kind: 'import-batch' as const,
    version: 1 as const,
    workspaceId: plans[0].workspaceId,
    status,
    entries,
  };
  return { ...body, integrity: digest(JSON.stringify(body)) };
}

test('documented import limits keep files, batches and repository attachments bounded', () => {
  assert.deepEqual(IMPORT_LIMITS, {
    maxFileBytes: 1024 * 1024,
    maxBatchFiles: 10,
    maxAttachmentTotalBytes: 64 * 1024 * 1024,
    maxDocxExpandedBytes: 4 * 1024 * 1024,
  });
});

test('single source file limit accepts exactly the limit and blocks one byte more before parsing', async (t) => {
  const { directory, workspace } = await tempWorkspace(t);
  const allowed = join(directory, '允许.txt');
  const over = join(directory, '超限.txt');
  await writeFile(allowed, 'a'.repeat(IMPORT_LIMITS.maxFileBytes));
  await writeFile(over, 'a'.repeat(IMPORT_LIMITS.maxFileBytes + 1));

  const ok = await previewImport(allowed, { workspace, slug: 'allowed' });
  assert.equal(ok.status, 'ready', JSON.stringify(ok.diagnostics));
  assert.equal(ok.diagnostics.length, 0);
  assert.equal(ok.markdown.length, IMPORT_LIMITS.maxFileBytes);

  const blocked = await previewImport(over, { workspace, slug: 'blocked' });
  assert.equal(blocked.status, 'blocked');
  assert.equal(blocked.fidelity, 'unsupported');
  assert.equal(blocked.markdown, '');
  assert.deepEqual(blocked.diagnostics.map((diagnostic) => ({
    code: diagnostic.code,
    severity: diagnostic.severity,
    source: diagnostic.source,
    limitBytes: diagnostic.limitBytes,
    actualBytes: diagnostic.actualBytes,
  })), [{
    code: 'SOURCE_TOO_LARGE',
    severity: 'error',
    source: '超限.txt',
    limitBytes: IMPORT_LIMITS.maxFileBytes,
    actualBytes: IMPORT_LIMITS.maxFileBytes + 1,
  }]);
  assert.deepEqual(await readdir(workspace), []);
});

test('CLI preview exits 0 at the file limit and 2 with a locatable diagnostic above it', async (t) => {
  const { directory, workspace } = await tempWorkspace(t);
  const allowed = join(directory, '允许.txt');
  const over = join(directory, '超限.txt');
  await writeFile(allowed, 'a'.repeat(IMPORT_LIMITS.maxFileBytes));
  await writeFile(over, 'a'.repeat(IMPORT_LIMITS.maxFileBytes + 1));

  const ok = runCli('preview', allowed, '--workspace', workspace, '--slug', 'allowed');
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(ok.stderr, '');
  assert.equal(JSON.parse(ok.stdout).status, 'ready');

  const blocked = runCli('preview', over, '--workspace', workspace, '--slug', 'blocked');
  assert.equal(blocked.status, 2);
  assert.equal(blocked.stderr, '');
  const plan = JSON.parse(blocked.stdout) as ImportPlan;
  assert.equal(plan.status, 'blocked');
  assert.equal(plan.diagnostics[0].code, 'SOURCE_TOO_LARGE');
  assert.equal(plan.diagnostics[0].source, '超限.txt');
  assert.equal(plan.diagnostics[0].limitBytes, IMPORT_LIMITS.maxFileBytes);
  assert.equal(plan.diagnostics[0].actualBytes, IMPORT_LIMITS.maxFileBytes + 1);
  assert.deepEqual(await readdir(workspace), []);

  const help = runCli('--help');
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /1 MiB/);
  assert.match(help.stdout, /4 MiB/);
  assert.match(help.stdout, /最多 10 个文件/);
  assert.match(help.stdout, /64 MiB/);
  assert.match(help.stdout, /SOURCE_TOO_LARGE/);
});

test('single attachment limit accepts exactly the limit and blocks one byte more at its source line', async (t) => {
  const { directory, workspace } = await tempWorkspace(t);
  const source = join(directory, '附件.md');
  const attachment = join(directory, '资料.txt');
  await writeFile(source, '# 附件\n\n[资料](./资料.txt)');
  await writeFile(attachment, 'a'.repeat(IMPORT_LIMITS.maxFileBytes));

  const ok = await previewImport(source, { workspace, slug: 'attachment-limit' });
  assert.equal(ok.status, 'warning');
  assert.deepEqual(ok.diagnostics.map(({ code }) => code), ['ATTACHMENT_PRIVATE']);
  assert.equal(ok.attachments.length, 1);
  assert.equal(ok.attachments[0].size, IMPORT_LIMITS.maxFileBytes);

  await writeFile(attachment, 'a'.repeat(IMPORT_LIMITS.maxFileBytes + 1));
  const blocked = await previewImport(source, { workspace, slug: 'attachment-over' });
  assert.equal(blocked.status, 'blocked');
  assert.equal(blocked.attachments.length, 0);
  const diagnostic = blocked.diagnostics.find(({ code }) => code === 'ATTACHMENT_TOO_LARGE');
  assert.ok(diagnostic);
  assert.deepEqual({
    severity: diagnostic.severity,
    source: diagnostic.source,
    line: diagnostic.line,
    limitBytes: diagnostic.limitBytes,
    actualBytes: diagnostic.actualBytes,
  }, {
    severity: 'error',
    source: '附件.md',
    line: 3,
    limitBytes: IMPORT_LIMITS.maxFileBytes,
    actualBytes: IMPORT_LIMITS.maxFileBytes + 1,
  });
  assert.deepEqual(await readdir(workspace), []);
});

test('DOCX expanded budget accepts exactly the limit and blocks one byte more before DOM parsing', async (t) => {
  const { directory, workspace } = await tempWorkspace(t);
  const allowed = join(directory, '达到上限.docx');
  const allowedBytes = docxWithExpandedSize(IMPORT_LIMITS.maxDocxExpandedBytes);
  assert.ok(allowedBytes.length < IMPORT_LIMITS.maxFileBytes);
  await writeFile(allowed, allowedBytes);
  const ok = await previewImport(allowed, { workspace, slug: 'docx-expanded-allowed' });
  assert.equal(ok.status, 'ready', JSON.stringify(ok.diagnostics));
  assert.equal(ok.fidelity, 'preserved');
  assert.deepEqual(ok.diagnostics, []);
  assert.equal(ok.markdown, '大文档' + 'a'.repeat(IMPORT_LIMITS.maxDocxExpandedBytes - expandedSize(
    makeDocx(paragraph(textRun('大文档') + textRun(''))),
  )));

  const over = join(directory, '超过上限.docx');
  const overBytes = docxWithExpandedSize(IMPORT_LIMITS.maxDocxExpandedBytes + 1);
  await writeFile(over, overBytes);
  const blocked = await previewImport(over, { workspace, slug: 'docx-expanded-over' });
  assert.equal(blocked.status, 'blocked');
  assert.equal(blocked.fidelity, 'unsupported');
  assert.equal(blocked.markdown, '');
  const diagnostic = blocked.diagnostics.find(({ code }) => code === 'DOCX_EXPANDED_TOO_LARGE');
  assert.ok(diagnostic);
  assert.equal(diagnostic.severity, 'error');
  assert.equal(diagnostic.source, '超过上限.docx');
  assert.equal(diagnostic.limitBytes, IMPORT_LIMITS.maxDocxExpandedBytes);
  assert.equal(diagnostic.actualBytes, IMPORT_LIMITS.maxDocxExpandedBytes + 1);
  assert.deepEqual(await readdir(workspace), []);
});

test('batch preview accepts exactly the batch limit and rejects one more before parsing', async (t) => {
  const { directory, workspace } = await tempWorkspace(t);
  const files: string[] = [];
  for (let index = 0; index < IMPORT_LIMITS.maxBatchFiles; index += 1) {
    const file = join(directory, `文件${index}.txt`);
    await writeFile(file, `第${index}份\n\n内容。`);
    files.push(file);
  }

  const batch = await previewImportBatch(files, { workspace });
  assert.equal(batch.entries.length, IMPORT_LIMITS.maxBatchFiles);
  assert.equal(batch.status, 'ready');

  const over = [...files, join(directory, '不存在.txt')];
  await assert.rejects(previewImportBatch(over, { workspace }), (error: unknown) => {
    assert.ok(error instanceof ImportLimitError);
    assert.equal(error.code, 'BATCH_TOO_LARGE');
    assert.equal(error.limit, IMPORT_LIMITS.maxBatchFiles);
    assert.equal(error.actual, IMPORT_LIMITS.maxBatchFiles + 1);
    assert.match(error.message, /10/);
    return true;
  });
  assert.deepEqual(await readdir(workspace), []);
});

test('attachment total preview accepts exactly the limit and blocks one byte more', async (t) => {
  const { directory, workspace } = await tempWorkspace(t);
  const content = 'attachment bytes';
  await writeFile(join(directory, '资料.txt'), content);
  const source = await writeLinkedSource(directory, '总量', '资料.txt');
  const filler = join(workspace, 'public/attachments/existing-filler.bin');
  const exact = IMPORT_LIMITS.maxAttachmentTotalBytes - content.length;
  await sparseFile(filler, exact);

  const ok = await approvedAttachmentPlan(source, workspace, 'total-allowed');
  assert.equal(ok.status, 'ready', JSON.stringify(ok.diagnostics));
  assert.deepEqual(ok.diagnostics, []);

  await truncate(filler, exact + 1);
  const blocked = await approvedAttachmentPlan(source, workspace, 'total-blocked');
  assert.equal(blocked.status, 'blocked');
  const diagnostic = blocked.diagnostics.find(({ code }) => code === 'ATTACHMENT_TOTAL_TOO_LARGE');
  assert.ok(diagnostic);
  assert.deepEqual({
    severity: diagnostic.severity,
    source: diagnostic.source,
    limitBytes: diagnostic.limitBytes,
    actualBytes: diagnostic.actualBytes,
  }, {
    severity: 'error',
    source: '总量.md',
    limitBytes: IMPORT_LIMITS.maxAttachmentTotalBytes,
    actualBytes: IMPORT_LIMITS.maxAttachmentTotalBytes + 1,
  });
  assert.deepEqual((await readdir(workspace)).sort(), ['public']);
  assert.equal((await stat(filler)).size, exact + 1);
});

test('existing attachment bytes count once and are not rewritten at the total limit', async (t) => {
  const { directory, workspace } = await tempWorkspace(t);
  const content = 'existing attachment bytes';
  const filename = '已有.txt';
  await writeFile(join(directory, filename), content);
  const source = await writeLinkedSource(directory, '已有附件', filename);
  const draft = await previewImport(source, { workspace, slug: 'existing-attachment' });
  const attachment = draft.attachments[0];
  assert.ok(attachment);

  const binary = join(workspace, attachment.path);
  await mkdir(dirname(binary), { recursive: true });
  await writeFile(binary, content);
  const entry = attachmentEntry(attachment);
  const metadata = join(workspace, entry.source);
  await mkdir(dirname(metadata), { recursive: true });
  await writeFile(metadata, JSON.stringify(entry.data, null, 2) + '\n');
  await sparseFile(
    join(workspace, 'public/attachments/existing-filler.bin'),
    IMPORT_LIMITS.maxAttachmentTotalBytes - content.length,
  );

  const plan = await previewImport(source, {
    workspace, slug: 'existing-attachment', publishAttachments: [attachment.id],
  });
  assert.equal(plan.status, 'ready', JSON.stringify(plan.diagnostics));
  assert.equal(plan.attachments[0].approved, true);

  const applied = await applyImport(plan, { workspace, confirm: plan.integrity });
  assert.deepEqual(applied.written, [plan.target]);
  assert.equal(await workspaceAttachmentBytes(workspace), IMPORT_LIMITS.maxAttachmentTotalBytes);
  assert.equal(validateContent(await readWorkspace(workspace)).ok, true);
});

test('batch preview and apply count a shared approved attachment once at the exact limit', async (t) => {
  const { directory, workspace } = await tempWorkspace(t);
  const content = 's'.repeat(64);
  await writeFile(join(directory, '共享.txt'), content);
  const firstSource = await writeLinkedSource(directory, '甲', '共享.txt');
  const secondSource = await writeLinkedSource(directory, '乙', '共享.txt');
  await sparseFile(
    join(workspace, 'public/attachments/existing-filler.bin'),
    IMPORT_LIMITS.maxAttachmentTotalBytes - content.length,
  );

  const draft = await previewImport(firstSource, { workspace });
  const options = { publishAttachments: [draft.attachments[0].id] };
  const batch = await previewImportBatch([
    { file: firstSource, options }, { file: secondSource, options },
  ], { workspace });
  assert.equal(batch.status, 'ready');
  assert.equal(batch.entries[0].plan.attachments[0].path, batch.entries[1].plan.attachments[0].path);
  const result = await applyImportBatch(batch, batch.entries.map((entry) => ({
    index: entry.index,
    state: 'confirmed',
    integrity: entry.plan.integrity,
  })), { workspace });
  assert.equal(result.status, 'applied');
  assert.equal(result.written.filter((path) => path.startsWith('public/attachments/')).length, 1);
  assert.equal(await workspaceAttachmentBytes(workspace), IMPORT_LIMITS.maxAttachmentTotalBytes);
  assert.equal(validateContent(await readWorkspace(workspace)).ok, true);
});

test('batch preview warns on combined overages and apply rejects only over-limit selections without partial writes', async (t) => {
  const { directory, workspace } = await tempWorkspace(t);
  const contentA = 'a'.repeat(64);
  const contentB = 'b'.repeat(64);
  await writeFile(join(directory, '甲资料.txt'), contentA);
  await writeFile(join(directory, '乙资料.txt'), contentB);
  const firstSource = await writeLinkedSource(directory, '甲', '甲资料.txt');
  const secondSource = await writeLinkedSource(directory, '乙', '乙资料.txt');
  const filler = join(workspace, 'public/attachments/existing-filler.bin');
  const existing = IMPORT_LIMITS.maxAttachmentTotalBytes - contentA.length - 1;
  await sparseFile(filler, existing);

  const files = [firstSource, secondSource];
  const draft = await previewImportBatch(files, { workspace });
  const approved = draft.entries.map(({ index, plan }) => ({
    file: files[index], options: { publishAttachments: [plan.attachments[0].id] },
  }));
  const batch = await previewImportBatch(approved, { workspace });
  const [{ plan: first }, { plan: second }] = batch.entries;
  assert.equal(batch.status, 'warning');
  for (const { state, plan } of batch.entries) {
    assert.equal(state, 'confirmable');
    const [diagnostic] = plan.diagnostics;
    assert.equal(diagnostic.code, 'ATTACHMENT_TOTAL_TOO_LARGE');
    assert.equal(diagnostic.severity, 'warning');
    assert.equal(diagnostic.limitBytes, IMPORT_LIMITS.maxAttachmentTotalBytes);
    assert.equal(diagnostic.actualBytes, existing + contentA.length + contentB.length);
    assert.match(diagnostic.message, /甲\.md.*乙\.md/);
    assert.match(diagnostic.message, /跳过/);
  }
  const reduced = await previewImportBatch([approved[0], secondSource], { workspace });
  assert.equal(reduced.entries[0].plan.status, 'ready');
  assert.equal(reduced.entries[1].plan.diagnostics[0].code, 'ATTACHMENT_PRIVATE');

  await assert.rejects(applyImportBatch(batch, batch.entries.map((entry) => ({
    index: entry.index,
    state: 'confirmed',
    integrity: entry.plan.integrity,
  })), { workspace }), (error: unknown) => {
    assert.ok(error instanceof ImportLimitError);
    assert.equal(error.code, 'ATTACHMENT_TOTAL_TOO_LARGE');
    assert.equal(error.limit, IMPORT_LIMITS.maxAttachmentTotalBytes);
    assert.equal(error.actual, existing + contentA.length + contentB.length);
    assert.match(error.message, /甲\.md/);
    assert.match(error.message, /乙\.md/);
    return true;
  });

  assert.deepEqual((await readdir(workspace)).sort(), ['public']);
  assert.deepEqual(await readdir(join(workspace, 'public/attachments')), ['existing-filler.bin']);
  assert.equal(await workspaceAttachmentBytes(workspace), existing);
  await assert.rejects(readFile(join(workspace, first.target), 'utf8'), { code: 'ENOENT' });
  await assert.rejects(readFile(join(workspace, second.target), 'utf8'), { code: 'ENOENT' });
  await assert.rejects(readdir(join(workspace, 'src')), { code: 'ENOENT' });

  const applied = await applyImportBatch(batch, [
    { index: 0, state: 'confirmed', integrity: first.integrity },
    { index: 1, state: 'skipped' },
  ], { workspace });
  assert.equal(applied.status, 'applied');
  assert.deepEqual(applied.entries.map(({ state, written }) => ({ state, written })), [
    { state: 'applied', written: [first.target, first.attachments[0].path, attachmentEntry(first.attachments[0]).source] },
    { state: 'skipped', written: [] },
  ]);
  assert.equal(await workspaceAttachmentBytes(workspace), existing + contentA.length);
  assert.equal(validateContent(await readWorkspace(workspace)).ok, true);
});

test('apply rechecks the attachment total inside the workspace lock after preview', async (t) => {
  const { directory, workspace } = await tempWorkspace(t);
  const content = 'r'.repeat(64);
  await writeFile(join(directory, '资料.txt'), content);
  const source = await writeLinkedSource(directory, '锁定复核', '资料.txt');
  const filler = join(workspace, 'public/attachments/existing-filler.bin');
  const exact = IMPORT_LIMITS.maxAttachmentTotalBytes - content.length;
  await sparseFile(filler, exact);

  const plan = await approvedAttachmentPlan(source, workspace, 'lock-recheck');
  assert.equal(plan.status, 'ready', JSON.stringify(plan.diagnostics));
  await truncate(filler, exact + 1);

  await assert.rejects(applyImport(plan, { workspace, confirm: plan.integrity }), (error: unknown) => {
    assert.ok(error instanceof ImportLimitError);
    assert.equal(error.code, 'ATTACHMENT_TOTAL_TOO_LARGE');
    assert.equal(error.actual, IMPORT_LIMITS.maxAttachmentTotalBytes + 1);
    return true;
  });
  assert.deepEqual((await readdir(workspace)).sort(), ['public']);
  assert.deepEqual(await readdir(join(workspace, 'public/attachments')), ['existing-filler.bin']);
  assert.equal((await stat(filler)).size, exact + 1);
});

test('plans saved before limits keep their version-one shape and still apply', async (t) => {
  const { directory, workspace } = await tempWorkspace(t);
  const source = join(directory, '旧计划.txt');
  await writeFile(source, '旧计划\n\n仍然可以应用。');
  const plan = await previewImport(source, { workspace, slug: 'legacy-plan' });
  assert.deepEqual(Object.keys(plan).sort(), [
    'attachments', 'baseline', 'conflicts', 'diagnostics', 'draft', 'encoding',
    'fidelity', 'format', 'integrity', 'markdown', 'original', 'overwrite',
    'references', 'source', 'status', 'target', 'version', 'workspaceId',
  ]);
  const applied = await applyImport(JSON.parse(JSON.stringify(plan)), {
    workspace, confirm: plan.integrity,
  });
  assert.deepEqual(applied, { status: 'applied', written: [plan.target] });
  assert.equal(validateContent(await readWorkspace(workspace)).ok, true);
});

test('a legacy version-one plan with an oversized approved attachment is rejected at apply without writes', async (t) => {
  const { workspace } = await tempWorkspace(t);
  const bytes = Buffer.from('a'.repeat(IMPORT_LIMITS.maxFileBytes + 1));
  const id = 'attachment:file-' + digest(digest(bytes) + '.txt').slice(0, 24);
  const data = {
    id,
    filename: '资料.txt',
    path: `public/attachments/${id.slice('attachment:'.length)}.txt`,
    mimeType: 'text/plain',
    size: bytes.length,
  };
  const metadata = attachmentEntry({ ...data, approved: true });
  const target = 'src/content/points/legacy-over.md';
  const plan = seal({
    version: 1,
    workspaceId: await workspaceId(workspace),
    overwrite: false,
    attachments: [{ ...data, approved: true, base64: bytes.toString('base64') }],
    original: { visibility: 'local' },
    source: '旧计划.md',
    format: 'txt',
    encoding: 'utf-8',
    fidelity: 'preserved',
    draft: {
      id: 'point:legacy-over', slug: 'legacy-over', title: '旧计划', summary: '旧计划',
      difficulty: '入门', prerequisites: [], related: [], attachmentIds: [id],
    },
    markdown: '# 旧计划\n\n正文。',
    target,
    baseline: [
      { path: target, digest: null },
      { path: data.path, digest: null },
      { path: metadata.source, digest: null },
    ],
    references: [],
    conflicts: [],
    diagnostics: [],
  });

  await assert.rejects(applyImport(plan, { workspace, confirm: plan.integrity }), (error: unknown) => {
    assert.ok(error instanceof ImportLimitError);
    assert.equal(error.code, 'ATTACHMENT_TOO_LARGE');
    assert.equal(error.limit, IMPORT_LIMITS.maxFileBytes);
    assert.equal(error.actual, IMPORT_LIMITS.maxFileBytes + 1);
    assert.match(error.message, /资料\.txt/);
    return true;
  });
  assert.deepEqual(await readdir(workspace), []);
});

test('a legacy version-one plan with an oversized retained original is rejected at apply without writes', async (t) => {
  const { workspace } = await tempWorkspace(t);
  const bytes = Buffer.from('a'.repeat(IMPORT_LIMITS.maxFileBytes + 1));
  const source = '旧原件.txt';
  const target = 'src/content/points/legacy-original.md';
  const retained = originalPath('repository', 'point:legacy-original', source);
  const plan = seal({
    version: 1,
    workspaceId: await workspaceId(workspace),
    overwrite: false,
    attachments: [],
    original: { visibility: 'repository', path: retained, base64: bytes.toString('base64') },
    source,
    format: 'txt',
    encoding: 'utf-8',
    fidelity: 'preserved',
    draft: {
      id: 'point:legacy-original', slug: 'legacy-original', title: '旧原件', summary: '旧原件',
      difficulty: '入门', prerequisites: [], related: [],
    },
    markdown: '# 旧原件\n\n正文。',
    target,
    baseline: [{ path: target, digest: null }, { path: retained, digest: null }],
    references: [],
    conflicts: [],
    diagnostics: [],
  });

  await assert.rejects(applyImport(plan, { workspace, confirm: plan.integrity }), (error: unknown) => {
    assert.ok(error instanceof ImportLimitError);
    assert.equal(error.code, 'SOURCE_TOO_LARGE');
    assert.equal(error.limit, IMPORT_LIMITS.maxFileBytes);
    assert.equal(error.actual, IMPORT_LIMITS.maxFileBytes + 1);
    assert.match(error.message, /旧原件\.txt/);
    return true;
  });
  assert.deepEqual(await readdir(workspace), []);
});

test('approved retained originals count toward the repository attachment total', async (t) => {
  const { directory, workspace } = await tempWorkspace(t);
  const body = '原件内容';
  const source = join(directory, '原件.txt');
  await writeFile(source, body);
  const filler = join(workspace, 'originals/existing.bin');
  await sparseFile(filler, IMPORT_LIMITS.maxAttachmentTotalBytes - Buffer.byteLength(body));

  const ok = await previewImport(source, {
    workspace, slug: 'original-limit', original: 'repository',
  });
  assert.equal(ok.status, 'ready', JSON.stringify(ok.diagnostics));
  assert.equal(ok.original.visibility, 'repository');

  await truncate(filler, IMPORT_LIMITS.maxAttachmentTotalBytes - Buffer.byteLength(body) + 1);
  const blocked = await previewImport(source, {
    workspace, slug: 'original-limit-over', original: 'public',
  });
  assert.equal(blocked.status, 'blocked');
  const diagnostic = blocked.diagnostics.find(({ code }) => code === 'ATTACHMENT_TOTAL_TOO_LARGE');
  assert.ok(diagnostic);
  assert.equal(diagnostic.source, '原件.txt');
  assert.equal(diagnostic.actualBytes, IMPORT_LIMITS.maxAttachmentTotalBytes + 1);
});

test('an oversized file blocks only its batch entry and can be skipped before applying the rest', async (t) => {
  const { directory, workspace } = await tempWorkspace(t);
  const oversized = join(directory, '超限.txt');
  const good = join(directory, '可用.txt');
  await writeFile(oversized, 'a'.repeat(IMPORT_LIMITS.maxFileBytes + 1));
  await writeFile(good, '可用\n\n其他文件继续导入。');

  const batch = await previewImportBatch([oversized, good], { workspace });
  assert.equal(batch.status, 'blocked');
  assert.deepEqual(batch.entries.map(({ state, plan }) => ({
    state,
    status: plan.status,
    codes: plan.diagnostics.map(({ code }) => code),
  })), [
    { state: 'blocked', status: 'blocked', codes: ['SOURCE_TOO_LARGE'] },
    { state: 'confirmable', status: 'ready', codes: [] },
  ]);
  const applied = await applyImportBatch(batch, [
    { index: 0, state: 'skipped' },
    { index: 1, state: 'confirmed', integrity: batch.entries[1].plan.integrity },
  ], { workspace });
  assert.equal(applied.status, 'applied');
  assert.deepEqual(applied.written, [batch.entries[1].plan.target]);
  assert.equal(validateContent(await readWorkspace(workspace)).ok, true);
});

test('CLI rejects batch counts and apply-time totals over the limits without writing', async (t) => {
  const { directory, workspace } = await tempWorkspace(t);
  const tooMany = Array.from({ length: IMPORT_LIMITS.maxBatchFiles + 1 }, (_, index) =>
    join(directory, `批量${index}.txt`));
  const batch = runCli('batch-preview', ...tooMany, '--workspace', workspace);
  assert.equal(batch.status, 2);
  assert.equal(batch.stdout, '');
  assert.match(batch.stderr, /10/);
  assert.match(batch.stderr, /11/);

  const content = 'c'.repeat(64);
  await writeFile(join(directory, '资料.txt'), content);
  const source = await writeLinkedSource(directory, '命令行总量', '资料.txt');
  const draft = runCli('preview', source, '--workspace', workspace, '--slug', 'cli-total');
  assert.equal(draft.status, 1, draft.stderr);
  const attachmentId = (JSON.parse(draft.stdout) as ImportPlan).attachments[0].id;
  const filler = join(workspace, 'public/attachments/existing-filler.bin');
  const exact = IMPORT_LIMITS.maxAttachmentTotalBytes - content.length;
  await sparseFile(filler, exact);

  const preview = runCli('preview', source, '--workspace', workspace, '--slug', 'cli-total',
    '--publish-attachment', attachmentId);
  assert.equal(preview.status, 0, preview.stderr);
  const plan = JSON.parse(preview.stdout) as ImportPlan;
  assert.equal(plan.status, 'ready');

  await truncate(filler, exact + 1);
  const applied = spawnSync(process.execPath, [
    CLI, 'apply', '-', '--workspace', workspace, '--confirm', plan.integrity,
  ], { input: preview.stdout, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  assert.equal(applied.status, 2);
  assert.equal(applied.stdout, '');
  assert.match(applied.stderr, /超过上限/);
  assert.deepEqual((await readdir(workspace)).sort(), ['public']);
  assert.deepEqual(await readdir(join(workspace, 'public/attachments')), ['existing-filler.bin']);
  assert.equal((await stat(filler)).size, exact + 1);
});

test('applyImportBatch rejects an envelope with more entries than the batch limit', async (t) => {
  const { directory, workspace } = await tempWorkspace(t);
  const plans: ImportPlan[] = [];
  for (let index = 0; index <= IMPORT_LIMITS.maxBatchFiles; index += 1) {
    const source = join(directory, `entry-${index}.txt`);
    await writeFile(source, `条目${index}\n\n内容。`);
    plans.push(await previewImport(source, { workspace, slug: `entry-${index}` }));
  }
  const batch = asBatch(plans);
  await assert.rejects(applyImportBatch(batch, batch.entries.map((entry) => ({
    index: entry.index,
    state: 'confirmed',
    integrity: entry.plan.integrity,
  })), { workspace }), (error: unknown) => {
    assert.ok(error instanceof ImportLimitError);
    assert.equal(error.code, 'BATCH_TOO_LARGE');
    assert.equal(error.limit, IMPORT_LIMITS.maxBatchFiles);
    assert.equal(error.actual, IMPORT_LIMITS.maxBatchFiles + 1);
    return true;
  });
  assert.deepEqual(await readdir(workspace), []);
});
