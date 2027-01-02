import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { applyImportBatch, previewImportBatch } from '../scripts/import-document/core/batch.ts';
import { digest } from '../scripts/import-document/core/plan.ts';
import { duringWrites } from '../scripts/import-document/core/transaction.ts';
import { attachmentEntry, readWorkspace } from '../scripts/import-document/core/workspace.ts';
import { BASE_PATH } from '../site.config.mjs';
import { validateContent } from '../src/lib/content-integrity.ts';
import { confirmAll, seedConflictWorkspace, selection } from './helpers/import-fixtures.ts';

async function example(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), 'roadmap-batch-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const workspace = join(directory, 'site');
  await mkdir(workspace);
  return { directory, workspace };
}

test('batch preview keeps each file plan, diagnostics and state independent without writing', async (t) => {
  const { directory, workspace } = await example(t);
  const good = join(directory, '事务.md');
  const blocked = join(directory, '缺图.md');
  const goodBody = '# 事务\n\n确认后写入。';
  const blockedBody = '# 缺图\n\n![缺失](missing.png)';
  await writeFile(good, goodBody);
  await writeFile(blocked, blockedBody);

  const batch = await previewImportBatch([good, blocked], { workspace });

  assert.equal(batch.kind, 'import-batch');
  assert.equal(batch.version, 1);
  assert.equal(batch.status, 'blocked');
  assert.match(batch.integrity, /^[a-f0-9]{64}$/);
  assert.equal(batch.entries.length, 2);
  assert.deepEqual(batch.entries.map(({ index, source, state, plan }) => ({
    index, source, state, planStatus: plan.status,
  })), [
    { index: 0, source: '事务.md', state: 'confirmable', planStatus: 'ready' },
    { index: 1, source: '缺图.md', state: 'blocked', planStatus: 'blocked' },
  ]);
  assert.match(batch.entries[0].plan.draft.slug, /^note-[a-f0-9]{12}$/);
  assert.deepEqual(batch.entries[0].plan.diagnostics, []);
  assert.equal(batch.entries[1].plan.diagnostics[0].code, 'REFERENCE_MISSING');
  assert.equal(batch.entries[1].plan.diagnostics[0].line, 3);
  assert.equal(batch.entries[0].plan.workspaceId, batch.workspaceId);
  assert.ok(Object.isFrozen(batch) && Object.isFrozen(batch.entries[0]) && Object.isFrozen(batch.entries[0].plan));
  assert.deepEqual(JSON.parse(JSON.stringify(batch)), batch);
  assert.deepEqual(await readdir(workspace), []);
  assert.equal(await readFile(good, 'utf8'), goodBody);
  assert.equal(await readFile(blocked, 'utf8'), blockedBody);
});

test('batch preview blocks every file that collides with another plan before confirmation', async (t) => {
  const { directory, workspace } = await example(t);
  const firstDirectory = join(directory, 'first');
  const secondDirectory = join(directory, 'second');
  await mkdir(firstDirectory);
  await mkdir(secondDirectory);
  const first = join(firstDirectory, '笔记.md');
  const second = join(secondDirectory, '笔记.md');
  await writeFile(first, '# 第一份\n\n内容甲。');
  await writeFile(second, '# 第二份\n\n内容乙。');

  const batch = await previewImportBatch([first, second], { workspace });

  assert.equal(batch.status, 'blocked');
  assert.deepEqual(batch.entries.map((entry) => entry.state), ['blocked', 'blocked']);
  for (const entry of batch.entries) {
    assert.equal(entry.plan.status, 'blocked');
    assert.equal(entry.plan.diagnostics.length, 1);
    assert.equal(entry.plan.diagnostics[0].code, 'BATCH_CONFLICT');
    assert.equal(entry.plan.diagnostics[0].severity, 'error');
    assert.match(entry.plan.diagnostics[0].message, /批次内/);
    assert.deepEqual(entry.plan.conflicts, [entry.plan.target]);
  }
  assert.notEqual(batch.entries[0].plan.target, undefined);
  assert.deepEqual(await readdir(workspace), []);
});

test('batch preview blocks conflicting attachment metadata until one approval is withdrawn', async (t) => {
  const { directory, workspace } = await example(t);
  const image = await readFile(join(selection, 'diagram.png'));
  const first = join(directory, 'first.md');
  const second = join(directory, 'second.md');
  await writeFile(join(directory, 'first.png'), image);
  await writeFile(join(directory, 'second.png'), image);
  await writeFile(first, '# 甲\n\n![图](first.png)');
  await writeFile(second, '# 乙\n\n![图](second.png)');
  const draft = await previewImportBatch([first, second], { workspace });
  const attachment = draft.entries[0].plan.attachments[0];
  const metadataPath = attachmentEntry(attachment).source;
  const options = { publishAttachments: [attachment.id] };
  const batch = await previewImportBatch([
    { file: first, options }, { file: second, options }, join(selection, 'text-demo.txt'),
  ], { workspace });

  assert.deepEqual(batch.entries.map(({ state }) => state), ['blocked', 'blocked', 'confirmable']);
  for (const { plan } of batch.entries.slice(0, 2)) {
    assert.deepEqual(plan.conflicts, [metadataPath]);
    const diagnostic = plan.diagnostics.find(({ code }) => code === 'BATCH_CONFLICT');
    assert.equal(diagnostic?.severity, 'error');
    assert.match(diagnostic.message, /first\.md.*second\.md/);
    assert.ok(diagnostic.message.includes(metadataPath));
  }
  await assert.rejects(applyImportBatch(batch, confirmAll(batch.entries), { workspace }), /阻断/);
  assert.deepEqual(await readdir(workspace), []);

  const resolved = await previewImportBatch([{ file: first, options }, second], { workspace });
  assert.deepEqual(resolved.entries.map(({ state }) => state), ['confirmable', 'confirmable']);
  await applyImportBatch(resolved, confirmAll(resolved.entries), { workspace });
  assert.equal(JSON.parse(await readFile(join(workspace, metadataPath), 'utf8')).filename, 'first.png');
  assert.deepEqual(await readFile(join(workspace, attachment.path)), image);
});

test('a blocked file does not poison a colliding valid file that can be confirmed after skipping', async (t) => {
  const { directory, workspace } = await example(t);
  const blockedDirectory = join(directory, 'blocked');
  const validDirectory = join(directory, 'valid');
  await mkdir(blockedDirectory);
  await mkdir(validDirectory);
  const blocked = join(blockedDirectory, '笔记.md');
  const valid = join(validDirectory, '笔记.md');
  await writeFile(blocked, '# 缺图\n\n![缺失](missing.png)');
  await writeFile(valid, '# 可用\n\n跳过另一份后写入。');

  const batch = await previewImportBatch([blocked, valid], { workspace });

  assert.equal(batch.entries[0].state, 'blocked');
  assert.equal(batch.entries[1].state, 'confirmable');
  assert.equal(batch.entries[1].plan.status, 'ready');
  const result = await applyImportBatch(batch, [
    { index: 0, state: 'skipped' },
    { index: 1, state: 'confirmed', integrity: batch.entries[1].plan.integrity },
  ], { workspace });
  assert.equal(result.status, 'applied');
  assert.equal(result.written.length, 1);
});

test('batch preview keeps a valid plan available when another file cannot be parsed', async (t) => {
  const { directory, workspace } = await example(t);
  const valid = join(directory, '有效.txt');
  const unsupported = join(directory, '扫描件.xyz');
  await writeFile(valid, '有效内容\n\n仍然可以预览。');
  await writeFile(unsupported, '无法识别的格式');

  const batch = await previewImportBatch([valid, unsupported], { workspace });

  assert.equal(batch.status, 'blocked');
  assert.deepEqual(batch.entries.map(({ state, plan }) => ({ state, status: plan.status })), [
    { state: 'confirmable', status: 'ready' },
    { state: 'blocked', status: 'blocked' },
  ]);
  assert.equal(batch.entries[0].plan.markdown, '# 有效内容\n\n仍然可以预览。');
  assert.equal(batch.entries[1].plan.diagnostics[0].code, 'FORMAT_UNSUPPORTED');
  assert.deepEqual(await readdir(workspace), []);
});

test('batch apply writes every confirmed plan as one valid snapshot', async (t) => {
  const { directory, workspace } = await example(t);
  const first = join(directory, '事务.md');
  const second = join(directory, '索引.txt');
  await writeFile(first, '# 事务\n\n确认后一起写入。');
  await writeFile(second, '索引\n\n通过索引加快查询。');
  const batch = await previewImportBatch([first, second], { workspace });
  assert.equal(batch.status, 'ready');

  const result = await applyImportBatch(batch, batch.entries.map((entry) => ({
    index: entry.index,
    state: 'confirmed',
    integrity: entry.plan.integrity,
  })), { workspace });

  assert.equal(result.status, 'applied');
  assert.deepEqual(result.written, batch.entries.map((entry) => entry.plan.target));
  assert.deepEqual(result.entries, batch.entries.map((entry) => ({
    index: entry.index,
    source: entry.source,
    state: 'applied',
    written: [entry.plan.target],
  })));
  assert.equal(validateContent(await readWorkspace(workspace)).ok, true);
  assert.deepEqual((await readdir(workspace)).sort(), ['src']);
  assert.deepEqual(await readdir(join(workspace, 'src/content/points')).then((files) => files.length), 2);
});

test('batch apply requires one explicit decision per file and skips blocked plans without failing', async (t) => {
  const { directory, workspace } = await example(t);
  const good = join(directory, '事务.md');
  const blocked = join(directory, '缺图.md');
  await writeFile(good, '# 事务\n\n只写入这一份。');
  await writeFile(blocked, '# 缺图\n\n![缺失](missing.png)');
  const batch = await previewImportBatch([good, blocked], { workspace });
  const [goodEntry, blockedEntry] = batch.entries;

  await assert.rejects(applyImportBatch(batch, [], { workspace }), /每个文件/);
  await assert.rejects(applyImportBatch(batch, [
    { index: 0, state: 'confirmed', integrity: goodEntry.plan.integrity },
  ], { workspace }), /每个文件/);
  await assert.rejects(applyImportBatch(batch, [
    { index: 0, state: 'confirmed', integrity: goodEntry.plan.integrity },
    { index: 1, state: 'confirmed', integrity: blockedEntry.plan.integrity },
  ], { workspace }), /阻断/);
  await assert.rejects(applyImportBatch(batch, [
    { index: 0, state: 'confirmed', integrity: '0'.repeat(64) },
    { index: 1, state: 'skipped' },
  ], { workspace }), /确认标识/);
  assert.deepEqual(await readdir(workspace), []);

  const result = await applyImportBatch(batch, [
    { index: 0, state: 'confirmed', integrity: goodEntry.plan.integrity },
    { index: 1, state: 'skipped' },
  ], { workspace });

  assert.equal(result.status, 'applied');
  assert.deepEqual(result.entries, [
    { index: 0, source: '事务.md', state: 'applied', written: [goodEntry.plan.target] },
    { index: 1, source: '缺图.md', state: 'skipped', written: [] },
  ]);
  assert.deepEqual(result.written, [goodEntry.plan.target]);
  assert.deepEqual(await readdir(join(workspace, 'src/content/points')), [goodEntry.plan.target.split('/').at(-1)]);
  assert.equal(await readFile(good, 'utf8'), '# 事务\n\n只写入这一份。');

  const allSkipped = await applyImportBatch(batch, [
    { index: 0, state: 'skipped' },
    { index: 1, state: 'skipped' },
  ], { workspace: join(directory, 'not-a-workspace') });
  assert.equal(allSkipped.status, 'skipped');
  assert.deepEqual(allSkipped.written, []);
});

test('failure during the second confirmed write restores the complete pre-apply batch state', async (t) => {
  const { directory, workspace } = await example(t);
  const first = join(directory, '事务.md');
  const second = join(directory, '索引.txt');
  await writeFile(first, '# 事务\n\n第一份。');
  await writeFile(second, '索引\n\n第二份。');
  const batch = await previewImportBatch([first, second], { workspace });
  let reachedSecond = false;

  await assert.rejects(duringWrites.run((_path, index) => {
    if (index === 1) {
      reachedSecond = true;
      throw new Error('模拟批量写入失败');
    }
  }, () => applyImportBatch(batch, batch.entries.map((entry) => ({
    index: entry.index,
    state: 'confirmed',
    integrity: entry.plan.integrity,
  })), { workspace })), /模拟批量写入失败/);

  assert.equal(reachedSecond, true);
  assert.deepEqual(await readdir(workspace), []);
  assert.equal(await readFile(first, 'utf8'), '# 事务\n\n第一份。');
  assert.equal(await readFile(second, 'utf8'), '索引\n\n第二份。');
});

test('a changed second baseline rejects the batch before the first plan is published', async (t) => {
  const { directory, workspace } = await example(t);
  const first = join(directory, '事务.md');
  const second = join(directory, '索引.txt');
  await writeFile(first, '# 事务\n\n第一份。');
  await writeFile(second, '索引\n\n第二份。');
  const batch = await previewImportBatch([first, second], { workspace });
  const secondTarget = batch.entries[1].plan.target;
  await mkdir(join(workspace, 'src/content/points'), { recursive: true });
  await writeFile(join(workspace, secondTarget), '预览后的独立修改');

  await assert.rejects(applyImportBatch(batch, batch.entries.map((entry) => ({
    index: entry.index,
    state: 'confirmed',
    integrity: entry.plan.integrity,
  })), { workspace }), /重新预览/);

  assert.equal(await readFile(join(workspace, secondTarget), 'utf8'), '预览后的独立修改');
  await assert.rejects(readFile(join(workspace, batch.entries[0].plan.target), 'utf8'), { code: 'ENOENT' });
});

test('batch apply rejects tampered plans, tampered batch envelopes and the wrong workspace', async (t) => {
  const { directory, workspace } = await example(t);
  const otherWorkspace = join(directory, 'other-site');
  await mkdir(otherWorkspace);
  const first = join(directory, '事务.md');
  const second = join(directory, '索引.txt');
  await writeFile(first, '# 事务\n\n第一份。');
  await writeFile(second, '索引\n\n第二份。');
  const batch = await previewImportBatch([first, second], { workspace });
  const decisions = batch.entries.map((entry) => ({
    index: entry.index,
    state: 'confirmed' as const,
    integrity: entry.plan.integrity,
  }));

  await assert.rejects(applyImportBatch({ ...batch, status: 'warning' }, decisions, { workspace }), /批次确认/);

  const { integrity: _batchIntegrity, ...body } = batch;
  const tamperedBody = {
    ...body,
    entries: [
      { ...batch.entries[0], plan: { ...batch.entries[0].plan, markdown: '未预览的正文' } },
      batch.entries[1],
    ],
  };
  const tampered = { ...tamperedBody, integrity: digest(JSON.stringify(tamperedBody)) };
  await assert.rejects(applyImportBatch(tampered, decisions, { workspace }), /确认标识/);

  await assert.rejects(applyImportBatch(batch, decisions, { workspace: otherWorkspace }), /工作区/);
  assert.deepEqual(await readdir(workspace), []);
  assert.deepEqual(await readdir(otherWorkspace), []);
  assert.equal(await readFile(first, 'utf8'), '# 事务\n\n第一份。');
  assert.equal(await readFile(second, 'utf8'), '索引\n\n第二份。');
});

test('batch preview accepts per-entry options and applies approved attachments and resolved conflicts atomically', async (t) => {
  const { workspace } = await example(t);
  const { seededFile, seededContent } = await seedConflictWorkspace(workspace);
  const files = [
    'markdown-demo.md', 'text-demo.txt', 'pdf-demo.pdf',
    'docx-demo.docx', 'conflict-demo.md', 'blocked-docx.docx',
  ].map((name) => join(selection, name));
  const before = (await readdir(workspace, { recursive: true })).sort();
  const draft = await previewImportBatch(files, { workspace });
  assert.equal(draft.status, 'blocked');
  assert.equal(draft.entries[0].plan.status, 'warning');
  assert.equal(draft.entries[0].plan.attachments[0].approved, false);
  const attachmentId = draft.entries[0].plan.attachments[0].id;

  const batch = await previewImportBatch([
    { file: files[0], options: { publishAttachments: [attachmentId] } },
    files[1],
    files[2],
    files[3],
    { file: files[4], options: { id: 'point:conflict-resolved', slug: 'conflict-resolved' } },
    files[5],
  ], { workspace });

  assert.notEqual(batch.integrity, draft.integrity);
  assert.deepEqual(batch.entries.map(({ state, plan }) => ({
    state, status: plan.status, fidelity: plan.fidelity,
  })), [
    { state: 'confirmable', status: 'ready', fidelity: 'preserved' },
    { state: 'confirmable', status: 'ready', fidelity: 'preserved' },
    { state: 'confirmable', status: 'warning', fidelity: 'degraded' },
    { state: 'confirmable', status: 'warning', fidelity: 'degraded' },
    { state: 'confirmable', status: 'ready', fidelity: 'preserved' },
    { state: 'blocked', status: 'blocked', fidelity: 'unsupported' },
  ]);
  const markdown = batch.entries[0].plan;
  assert.equal(markdown.attachments[0].approved, true);
  assert.ok(markdown.attachments[0].base64);
  assert.ok(markdown.markdown.includes(BASE_PATH + '/attachments/'));
  assert.deepEqual(markdown.draft.attachmentIds, [attachmentId]);
  assert.notEqual(markdown.integrity, draft.entries[0].plan.integrity);
  const conflict = batch.entries[4].plan;
  assert.equal(conflict.target, 'src/content/points/conflict-resolved.md');
  assert.deepEqual(conflict.conflicts, []);
  assert.deepEqual(conflict.diagnostics, []);
  assert.deepEqual((await readdir(workspace, { recursive: true })).sort(), before);
  assert.equal(await readFile(join(workspace, seededFile), 'utf8'), seededContent);

  const decisions = batch.entries.map(({ state, index, plan }) => (
    state === 'blocked'
      ? { index, state: 'skipped' as const }
      : { index, state: 'confirmed' as const, integrity: plan.integrity }
  ));
  const staleDecisions = [
    { index: 0, state: 'confirmed' as const, integrity: draft.entries[0].plan.integrity },
    ...decisions.slice(1),
  ];
  await assert.rejects(applyImportBatch(batch, staleDecisions, { workspace }), /确认标识/);
  assert.deepEqual((await readdir(workspace, { recursive: true })).sort(), before);

  const result = await applyImportBatch(batch, decisions, { workspace });
  const attachmentPath = markdown.attachments[0].path;
  const metadataPath = attachmentEntry(markdown.attachments[0]).source;
  assert.equal(result.status, 'applied');
  assert.deepEqual([...result.written].sort(), [
    'src/content/points/conflict-resolved.md',
    'src/content/points/docx-demo.md',
    'src/content/points/markdown-demo.md',
    'src/content/points/pdf-demo.md',
    'src/content/points/text-demo.md',
    attachmentPath,
    metadataPath,
  ].sort());
  assert.deepEqual(result.entries.map(({ index, state }) => ({ index, state })), [
    { index: 0, state: 'applied' },
    { index: 1, state: 'applied' },
    { index: 2, state: 'applied' },
    { index: 3, state: 'applied' },
    { index: 4, state: 'applied' },
    { index: 5, state: 'skipped' },
  ]);
  assert.equal(await readFile(join(workspace, seededFile), 'utf8'), seededContent);
  assert.ok((await readFile(join(workspace, attachmentPath))).equals(
    await readFile(join(selection, 'diagram.png')),
  ));
  assert.equal(JSON.parse(await readFile(join(workspace, metadataPath), 'utf8')).id, attachmentId);
  assert.ok((await readFile(join(workspace, 'src/content/points/markdown-demo.md'), 'utf8'))
    .includes(attachmentId));
  assert.deepEqual(await readdir(join(workspace, 'public/attachments')), [basename(attachmentPath)]);
  await assert.rejects(readdir(join(workspace, 'originals')), { code: 'ENOENT' });
  const checked = validateContent(await readWorkspace(workspace));
  assert.equal(checked.ok, true, JSON.stringify(checked.diagnostics));
});

test('batch preview applies an explicit overwrite through per-entry options without touching other entries', async (t) => {
  const { workspace } = await example(t);
  const { seededFile, seededContent } = await seedConflictWorkspace(workspace);
  const conflictFile = join(selection, 'conflict-demo.md');
  const textFile = join(selection, 'text-demo.txt');
  const blocked = await previewImportBatch([conflictFile, textFile], { workspace });
  assert.equal(blocked.entries[0].state, 'blocked');
  assert.ok(blocked.entries[0].plan.diagnostics.some(({ code }) => code === 'TARGET_CONFLICT'));

  const batch = await previewImportBatch([
    { file: conflictFile, options: { id: 'point:conflict-demo', slug: 'conflict-demo', overwrite: true } },
    textFile,
  ], { workspace });
  assert.equal(batch.status, 'ready');
  assert.equal(batch.entries[0].plan.overwrite, true);
  assert.equal(batch.entries[0].plan.target, seededFile);
  assert.deepEqual(batch.entries[0].plan.diagnostics, []);
  assert.equal(await readFile(join(workspace, seededFile), 'utf8'), seededContent);

  const result = await applyImportBatch(batch, confirmAll(batch.entries), { workspace });
  assert.deepEqual([...result.written].sort(), [
    seededFile,
    'src/content/points/text-demo.md',
  ].sort());
  const overwritten = await readFile(join(workspace, seededFile), 'utf8');
  assert.ok(overwritten.includes('该文件与隔离工作区中已有知识点使用相同的规范地址'));
  assert.ok(overwritten.includes('id: "point:conflict-demo"'));
  assert.equal(validateContent(await readWorkspace(workspace)).ok, true);
});
