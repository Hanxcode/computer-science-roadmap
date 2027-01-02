import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { ImportBatch } from '../scripts/import-document/core/batch.ts';
import type { ImportPlan } from '../scripts/import-document/core/plan.ts';

const cli = fileURLToPath(new URL('../scripts/import-document/cli.ts', import.meta.url));

function runCli(...args: string[]) {
  return spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });
}

async function preview(t: TestContext, name: string, body: string, ...options: string[]) {
  const workspace = await mkdtemp(join(tmpdir(), 'roadmap-cli-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  const file = join(workspace, name);
  await writeFile(file, body);
  const result = runCli('preview', file, '--workspace', workspace, ...options);
  assert.equal(result.stderr, '');
  assert.deepEqual(await readdir(workspace), [name]);
  assert.equal(await readFile(file, 'utf8'), body);
  return { workspace, file, exitCode: result.status, plan: JSON.parse(result.stdout) as ImportPlan };
}

test('CLI help explains preview, original visibility, confirmation and exit status', () => {
  const { status, stdout, stderr } = runCli('--help');
  assert.equal(status, 0, stderr);
  assert.match(stdout, /preview <文件>/);
  assert.match(stdout, /Markdown、TXT、普通文本型 PDF 或 DOCX/);
  assert.match(stdout, /--overwrite.*--id/);
  assert.match(stdout, /repository.*公开仓库/);
  assert.match(stdout, /public.*公开附件/);
  assert.match(stdout, /apply .*--confirm <integrity>.*--skip/);
  assert.match(stdout, /batch-preview <文件> <文件>/);
  assert.match(stdout, /batch-apply .*--confirm <序号>=<integrity>.*--skip <序号>/);
  assert.match(stdout, /0 .*1 .*2 /);
});

test('CLI rejects invalid commands and flags without printing a plan', () => {
  for (const args of [
    ['unknown', '原文.md'],
    ['preview'],
    ['preview', '甲.md', '乙.txt'],
    ['preview', '原文.md', '--unknown'],
    ['preview', '原文.md', '--difficulty', '普通'],
    ['preview', '原文.md', '--original', 'private'],
    ['preview', '原文.md', '--overwrite'],
    ['preview', '原文.md', '--id', 'point:a', '--id', 'point:b'],
    ['preview', '原文.md', '--confirm', 'abc'],
    ['preview', '原文.md', '--skip'],
    ['batch-preview'],
    ['batch-preview', '原文.md'],
    ['batch-preview', '原文.md', '--slug', 'batch'],
    ['batch-preview', '原文.md', '--original', 'public'],
    ['batch-apply'],
    ['batch-apply', '批次.json', '--confirm', 'missing-separator'],
    ['batch-apply', '批次.json', '--skip', 'first'],
    ['batch-apply', '批次.json', '--skip', '-1'],
    ['apply', '计划.json'],
    ['apply', '计划.json', '--confirm', 'abc', '--skip'],
    ['apply', '计划.json', '--skip', '--original', 'public'],
    ['apply', '计划.json', '另一份.json', '--skip'],
  ]) {
    const result = runCli(...args);
    assert.equal(result.status, 2, args.join(' '));
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /preview|apply|--[a-z]+/);
  }
});

test('CLI previews a Chinese TXT file with the requested knowledge point metadata', async (t) => {
  const { exitCode, plan } = await preview(t, '索引 笔记.txt', '索引结构\n\n使用索引加快查询。',
    '--id', 'point:index', '--slug', 'mysql-index', '--title', 'MySQL 索引',
    '--summary', '介绍索引的用途。', '--difficulty', '进阶',
  );
  assert.equal(exitCode, 0);
  assert.equal(plan.status, 'ready');
  assert.equal(plan.markdown, '# 索引结构\n\n使用索引加快查询。');
  assert.deepEqual(plan.draft, {
    id: 'point:index', slug: 'mysql-index', title: 'MySQL 索引', summary: '介绍索引的用途。',
    difficulty: '进阶', prerequisites: [], related: [],
  });
  assert.equal(plan.target, 'src/content/points/mysql-index.md');
  assert.deepEqual(plan.baseline, [{ path: plan.target, digest: null }]);
  assert.match(plan.integrity, /^[a-f0-9]{64}$/);
});

test('CLI previews a text PDF, approves attachments individually, and applies after the source is removed', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'roadmap-cli-pdf-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const workspace = join(directory, 'site');
  await mkdir(workspace);
  const file = join(directory, 'preserved-basic.pdf');
  await copyFile(fileURLToPath(new URL('../docs/pdf-proof/fixtures/preserved-basic.pdf', import.meta.url)), file);

  const baseArgs = ['preview', file, '--workspace', workspace, '--slug', 'pdf-cli'];
  const draftResult = runCli(...baseArgs);
  assert.equal(draftResult.status, 1, draftResult.stderr);
  assert.equal(draftResult.stderr, '');
  const draft: ImportPlan = JSON.parse(draftResult.stdout);
  assert.equal(draft.format, 'pdf');
  assert.equal(draft.status, 'warning');
  assert.equal(draft.attachments.length, 2);
  assert.deepEqual(await readdir(workspace), []);

  const flags = draft.attachments.flatMap(({ id }) => ['--publish-attachment', id]);
  const approvedResult = runCli(...baseArgs, ...flags);
  assert.equal(approvedResult.status, 0, approvedResult.stderr);
  assert.equal(approvedResult.stderr, '');
  const approved: ImportPlan = JSON.parse(approvedResult.stdout);
  assert.equal(approved.status, 'ready');
  assert.equal(approved.fidelity, 'preserved');
  assert.deepEqual(approved.diagnostics, []);
  assert.equal(approved.draft.attachmentIds?.length, 2);
  assert.equal(approved.baseline.length, 5);
  assert.deepEqual(await readdir(workspace), []);

  await rm(file);
  const applied = spawnSync(process.execPath, [
    cli, 'apply', '-', '--workspace', workspace, '--confirm', approved.integrity,
  ], { input: JSON.stringify(approved), encoding: 'utf8' });
  assert.equal(applied.status, 0, applied.stderr);
  assert.equal(applied.stderr, '');
  const result = JSON.parse(applied.stdout);
  assert.equal(result.status, 'applied');
  assert.equal(result.written.length, 5);
  assert.deepEqual((await readdir(workspace)).sort(), ['public', 'src']);
  assert.match(await readFile(join(workspace, approved.target), 'utf8'), /attachments\/file-[a-f0-9]+\.png/);
});

test('CLI identifies a missing Markdown image by its source line and blocks application', async (t) => {
  const { exitCode, plan } = await preview(t, '图示.md', '# 链表\n\n![图](missing.png)');
  assert.equal(exitCode, 2);
  assert.equal(plan.status, 'blocked');
  assert.equal(plan.diagnostics[0].code, 'REFERENCE_MISSING');
  assert.equal(plan.diagnostics[0].line, 3);
  assert.deepEqual(plan.references, [{ kind: 'image', reference: 'missing.png', line: 3 }]);
});

test('CLI emits a blocked plan for an unsupported file format', async (t) => {
  const { exitCode, plan } = await preview(t, '笔记.xyz', '二叉树的遍历。');
  assert.equal(exitCode, 2);
  assert.equal(plan.status, 'blocked');
  assert.equal(plan.diagnostics[0].code, 'FORMAT_UNSUPPORTED');
  assert.equal(plan.diagnostics[0].source, '笔记.xyz');
});

test('CLI skips a blocked plan from UTF-8 stdin with or without a BOM', async (t) => {
  const { workspace, plan } = await preview(t, '笔记.xyz', '二叉树的遍历。');
  const args = [cli, 'apply', '-', '--workspace', workspace, '--skip'];
  for (const prefix of ['', '\uFEFF']) {
    const input = prefix + JSON.stringify(plan);
    const result = spawnSync(process.execPath, args, { input, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), { status: 'skipped', written: [] });
  }
  assert.deepEqual(await readdir(workspace), ['笔记.xyz']);
});

test('CLI applies only the confirmed plan saved by Windows PowerShell', async (t) => {
  const { workspace, file, plan } = await preview(t, '索引.txt', '索引结构\n\n加快查询。', '--slug', 'index');
  const saved = join(workspace, '导入计划.json');
  await writeFile(saved, '\uFEFF' + JSON.stringify(plan) + '\r\n', 'utf16le');
  await rm(file);
  const args = ['apply', saved, '--workspace', workspace, '--confirm'];
  const rejected = runCli(...args, '0'.repeat(64));
  assert.equal(rejected.status, 2);
  assert.equal(rejected.stdout, '');
  assert.deepEqual(await readdir(workspace), ['导入计划.json']);

  const result = runCli(...args, plan.integrity);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), { status: 'applied', written: ['src/content/points/index.md'] });
  assert.match(await readFile(join(workspace, plan.target), 'utf8'), /# 索引结构\n\n加快查询。/);
});

test('CLI previews an explicit overwrite and publishes the original only after confirmation', async (t) => {
  const workspace = await mkdtemp(join(tmpdir(), 'roadmap-cli-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  const source = join(workspace, '事务.txt');
  const point = join(workspace, 'src/content/points/tx.md');
  const body = '事务隔离\n\n避免脏读。';
  await mkdir(join(workspace, 'src/content/points'), { recursive: true });
  await writeFile(source, body);
  await writeFile(point, '---\nid: point:tx\nslug: tx\ntitle: 事务\nsummary: 旧简介\ndifficulty: 进阶\n---\n旧正文');

  const result = runCli('preview', source, '--workspace', workspace,
    '--overwrite', '--id', 'point:tx', '--original', 'public');
  assert.equal(result.status, 0, result.stderr);
  assert.match(await readFile(point, 'utf8'), /旧正文/);
  assert.ok(!(await readdir(workspace)).includes('public'));
  const args = [cli, 'apply', '-', '--workspace', workspace, '--confirm', JSON.parse(result.stdout).integrity];
  const applied = spawnSync(process.execPath, args, { input: result.stdout, encoding: 'utf8' });
  assert.equal(applied.status, 0, applied.stderr);
  assert.match(await readFile(point, 'utf8'), /# 事务隔离\n\n避免脏读。/);
  assert.equal(await readFile(join(workspace, 'public/attachments/originals/tx.txt'), 'utf8'), body);
});

test('CLI keeps publication separate from original retention and accepts individual attachment IDs', async (t) => {
  const workspace = await mkdtemp(join(tmpdir(), 'roadmap-cli-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  const file = join(workspace, '笔记.md');
  await writeFile(file, '# 查询\n\n[第一份](a.txt) 和 [第二份](b.txt)');
  await writeFile(join(workspace, 'a.txt'), '第一份内容');
  await writeFile(join(workspace, 'b.txt'), '第二份内容');
  const args = ['preview', file, '--workspace', workspace];
  const privateResult = runCli(...args);
  assert.equal(privateResult.status, 1, privateResult.stderr);
  const draft: ImportPlan = JSON.parse(privateResult.stdout);
  const flags = draft.attachments.flatMap(({ id }) => ['--publish-attachment', id]);
  const published = runCli(...args, ...flags);
  assert.equal(published.status, 0, published.stderr);
  const approved: ImportPlan = JSON.parse(published.stdout);
  assert.deepEqual(approved.draft.attachmentIds, draft.attachments.map(({ id }) => id));
  assert.equal(approved.original.visibility, 'local');
  assert.equal(approved.baseline.length, 5);
  assert.deepEqual((await readdir(workspace)).sort(), ['a.txt', 'b.txt', '笔记.md']);
});

test('CLI batch-preview reports every file and returns an overall blocked status without writing', async (t) => {
  const workspace = await mkdtemp(join(tmpdir(), 'roadmap-cli-batch-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  const good = join(workspace, '事务.md');
  const blocked = join(workspace, '缺图.md');
  await writeFile(good, '# 事务\n\n等待确认。');
  await writeFile(blocked, '# 缺图\n\n![缺失](missing.png)');

  const result = runCli('batch-preview', good, blocked, '--workspace', workspace);

  assert.equal(result.status, 2, result.stderr);
  assert.equal(result.stderr, '');
  const batch = JSON.parse(result.stdout) as ImportBatch;
  assert.equal(batch.kind, 'import-batch');
  assert.equal(batch.status, 'blocked');
  assert.deepEqual(batch.entries.map((entry) => ({
    source: entry.source,
    state: entry.state,
    status: entry.plan.status,
    diagnostics: entry.plan.diagnostics.map((diagnostic) => diagnostic.code),
  })), [
    { source: '事务.md', state: 'confirmable', status: 'ready', diagnostics: [] },
    { source: '缺图.md', state: 'blocked', status: 'blocked', diagnostics: ['REFERENCE_MISSING'] },
  ]);
  assert.deepEqual((await readdir(workspace)).sort(), ['事务.md', '缺图.md']);
});

test('CLI batch-apply requires explicit per-file decisions and applies only confirmed plans', async (t) => {
  const workspace = await mkdtemp(join(tmpdir(), 'roadmap-cli-batch-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  const good = join(workspace, '事务.md');
  const blocked = join(workspace, '缺图.md');
  await writeFile(good, '# 事务\n\n只确认这一份。');
  await writeFile(blocked, '# 缺图\n\n![缺失](missing.png)');
  const preview = runCli('batch-preview', good, blocked, '--workspace', workspace);
  const batch = JSON.parse(preview.stdout) as ImportBatch;
  const [goodEntry, blockedEntry] = batch.entries;
  const args = [cli, 'batch-apply', '-', '--workspace', workspace];

  const missing = spawnSync(process.execPath, [
    ...args, '--confirm', `0=${goodEntry.plan.integrity}`,
  ], { input: preview.stdout, encoding: 'utf8' });
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /每个文件/);

  const blockedConfirm = spawnSync(process.execPath, [
    ...args,
    '--confirm', `0=${goodEntry.plan.integrity}`,
    '--confirm', `1=${blockedEntry.plan.integrity}`,
  ], { input: preview.stdout, encoding: 'utf8' });
  assert.equal(blockedConfirm.status, 2);
  assert.match(blockedConfirm.stderr, /阻断/);
  assert.deepEqual((await readdir(workspace)).sort(), ['事务.md', '缺图.md']);

  const applied = spawnSync(process.execPath, [
    ...args,
    '--confirm', `0=${goodEntry.plan.integrity}`,
    '--skip', '1',
  ], { input: preview.stdout, encoding: 'utf8' });
  assert.equal(applied.status, 0, applied.stderr);
  assert.equal(applied.stderr, '');
  const result = JSON.parse(applied.stdout);
  assert.equal(result.status, 'applied');
  assert.deepEqual(result.entries, [
    { index: 0, source: '事务.md', state: 'applied', written: [goodEntry.plan.target] },
    { index: 1, source: '缺图.md', state: 'skipped', written: [] },
  ]);
  assert.deepEqual(await readdir(join(workspace, 'src/content/points')), [
    goodEntry.plan.target.split('/').at(-1),
  ]);
});

test('CLI batch-preview exits zero for ready batches and one for warning batches', async (t) => {
  const workspace = await mkdtemp(join(tmpdir(), 'roadmap-cli-batch-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  const first = join(workspace, '事务.md');
  const second = join(workspace, '索引.txt');
  await writeFile(first, '# 事务\n\n第一份。');
  await writeFile(second, '索引\n\n第二份。');
  const ready = runCli('batch-preview', first, second, '--workspace', workspace);
  assert.equal(ready.status, 0, ready.stderr);
  assert.equal(JSON.parse(ready.stdout).status, 'ready');

  const attachment = join(workspace, '图文.md');
  await writeFile(attachment, '# 图文\n\n![示意](图.png)');
  await writeFile(join(workspace, '图.png'), Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64'));
  const warning = runCli('batch-preview', attachment, first, '--workspace', workspace);
  assert.equal(warning.status, 1, warning.stderr);
  assert.equal(JSON.parse(warning.stdout).status, 'warning');
});
