import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { parseFrontmatter } from 'astro/markdown';
import { applyImport } from '../scripts/import-document/core/apply.ts';
import { previewImport } from '../scripts/import-document/core/preview.ts';
import { duringWrites } from '../scripts/import-document/core/transaction.ts';
import { readWorkspace } from '../scripts/import-document/core/workspace.ts';
import { validateContent } from '../src/lib/content-integrity.ts';

const body = '# 事务隔离\n\n第二次读到了相同的数据。';

async function example(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), 'roadmap-apply-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const workspace = join(directory, 'site');
  await mkdir(workspace);
  const file = join(directory, '隔离级别.md');
  await writeFile(file, body);
  return { file, workspace };
}

test('confirmation applies the reviewed draft and body after the private original is removed', async (t) => {
  const { workspace, file } = await example(t);
  const plan = await previewImport(file, { workspace, slug: 'tx', title: '隔离："事务"', difficulty: '进阶' });
  assert.equal(plan.status, 'ready');
  assert.deepEqual(plan.original, { visibility: 'local' });
  await rm(file);
  const result = await applyImport(JSON.parse(JSON.stringify(plan)), { workspace, confirm: plan.integrity });
  assert.deepEqual(result, { status: 'applied', written: ['src/content/points/tx.md'] });
  const saved = parseFrontmatter(await readFile(join(workspace, plan.target), 'utf8'));
  assert.equal(saved.content.trim(), body);
  assert.deepEqual(saved.frontmatter, plan.draft);
  assert.equal(validateContent(await readWorkspace(workspace)).ok, true);
  assert.deepEqual(await readdir(workspace), ['src']);
});

test('only the approved unchanged plan can be applied in its original workspace', async (t) => {
  const { workspace, file } = await example(t);
  const plan = await previewImport(file, { workspace, slug: 'tx' });
  const confirm = plan.integrity;
  await assert.rejects(applyImport(plan, { workspace }), /确认/);
  await assert.rejects(applyImport(plan, { workspace, confirm: 'wrong' }), /确认/);
  await assert.rejects(applyImport({ ...plan, markdown: '未预览的内容' }, { workspace, confirm }), /重新预览/);
  await assert.rejects(applyImport({ ...plan, target: '../other.md' }, { workspace, confirm }), /重新预览/);
  await assert.rejects(applyImport(plan, { workspace: (await example(t)).workspace, confirm }), /工作区/);
  assert.deepEqual(await readdir(workspace), []);
  await mkdir(join(workspace, 'src/content/points'), { recursive: true });
  await writeFile(join(workspace, plan.target), '其他人的内容');
  await assert.rejects(applyImport(plan, { workspace, confirm }), /重新预览/);
  assert.equal(await readFile(join(workspace, plan.target), 'utf8'), '其他人的内容');
  const conflict = await previewImport(file, { workspace, slug: 'tx' });
  await assert.rejects(applyImport(conflict, { workspace, confirm: conflict.integrity }), /阻断/);
  assert.deepEqual(await applyImport(conflict, { workspace, skip: true }), { status: 'skipped', written: [] });
});

test('new IDs create separate points, explicit updates preserve the real path, URL and relationships', async (t) => {
  const { workspace, file } = await example(t);
  const folder = join(workspace, 'src/content/points');
  await mkdir(folder, { recursive: true });
  const existing = join(folder, 'original.md');
  const original = '---\nid: point:tx\nslug: isolation\ntitle: 原标题\nsummary: 原简介\ndifficulty: 高级\nprerequisites: [point:sql]\nrelated: [point:view]\n---\n已有数据';
  await writeFile(existing, original);
  for (const slug of ['sql', 'view']) {
    await writeFile(join(folder, slug + '.md'), `---\nid: point:${slug}\nslug: ${slug}\ntitle: 说明\nsummary: 文档\ndifficulty: 入门\n---\n正文`);
  }
  const id = 'point:tx';
  const conflict = await previewImport(file, { workspace, id });
  assert.equal(conflict.status, 'blocked');
  const copy = await previewImport(file, { workspace, id: 'point:copy', slug: 'copy' });
  await applyImport(copy, { workspace, confirm: copy.integrity });
  assert.equal(await readFile(existing, 'utf8'), original);
  assert.equal((await previewImport(file, { workspace, overwrite: true })).status, 'blocked');
  assert.equal((await previewImport(file, { workspace, id: 'point:missing', slug: 'isolation', overwrite: true })).status, 'blocked');
  const update = await previewImport(file, { workspace, id, overwrite: true });
  assert.equal(update.status, 'ready', JSON.stringify(update.diagnostics));
  assert.equal(update.target, 'src/content/points/original.md');
  assert.equal(update.draft.slug, 'isolation');
  assert.equal(update.draft.difficulty, '高级');
  assert.deepEqual(update.draft.prerequisites, ['point:sql']);
  assert.deepEqual(update.draft.related, ['point:view']);
  await writeFile(existing, original + '已变化');
  await assert.rejects(applyImport(update, { workspace, confirm: update.integrity }), /重新预览/);
  assert.equal(await readFile(existing, 'utf8'), original + '已变化');
  const reviewed = await previewImport(file, { workspace, id, overwrite: true });
  await applyImport(reviewed, { workspace, confirm: reviewed.integrity });
  const saved = parseFrontmatter(await readFile(existing, 'utf8'));
  assert.deepEqual(saved.frontmatter, update.draft);
  assert.equal(saved.content.trim(), body);
  assert.equal(validateContent(await readWorkspace(workspace)).ok, true);
});

test('repository and public policies save only explicitly approved, previewed original bytes', async (t) => {
  const bytes = Buffer.from('\uFEFF事务隔离\r\n\r\n简短样例。', 'utf16le');
  for (const visibility of ['repository', 'public'] as const) {
    const { workspace, file } = await example(t);
    const source = file + '.TXT';
    await writeFile(source, bytes);
    const plan = await previewImport(source, { workspace, slug: 'tx', original: visibility });
    const target = visibility === 'repository' ? 'originals/tx.txt' : 'public/attachments/originals/tx.txt';
    assert.equal(plan.status, 'ready');
    assert.equal(plan.original.visibility, visibility);
    assert.deepEqual(plan.baseline[1], { path: target, digest: null });
    await writeFile(source, '原件后续变更');
    const result = await applyImport(plan, { workspace, confirm: plan.integrity });
    assert.deepEqual(result.written, [plan.target, target]);
    assert.deepEqual(await readFile(join(workspace, target)), bytes);
    assert.deepEqual((await readdir(workspace)).sort(), [target.split('/')[0], 'src']);
    const changed = await previewImport(source, { workspace, id: 'point:tx', original: visibility, overwrite: true });
    await writeFile(join(workspace, target), '独立修改');
    await assert.rejects(applyImport(changed, { workspace, confirm: changed.integrity }), /重新预览/);
    assert.equal(await readFile(join(workspace, target), 'utf8'), '独立修改');
  }
});

test('failure on a second file restores both a new directory tree and a pre-existing point', async (t) => {
  const { workspace, file } = await example(t);
  for (const overwrite of [false, true]) {
    const options = { workspace, slug: 'tx', id: 'point:tx' };
    if (overwrite) {
      const first = await previewImport(file, { ...options, title: '恢复后的标题' });
      await applyImport(first, { workspace, confirm: first.integrity });
    }
    const plan = await previewImport(file, { ...options, overwrite, original: 'public' });
    const before = overwrite ? await readFile(join(workspace, plan.target)) : null;
    let reachedSecond = false;
    await assert.rejects(duringWrites.run((_path, index) => {
      if (index === 1) {
        reachedSecond = true;
        throw new Error('模拟磁盘空间不足');
      }
    }, () => applyImport(plan, { workspace, confirm: plan.integrity })), /磁盘空间不足/);
    assert.ok(reachedSecond);
    assert.deepEqual(await readdir(workspace), overwrite ? ['src'] : []);
    if (before) assert.deepEqual(await readFile(join(workspace, plan.target)), before);
  }
});

test('concurrent application and redirected directories cannot overwrite another target', async (t) => {
  const { workspace, file } = await example(t);
  const plan = await previewImport(file, { workspace, slug: 'tx' });
  const outside = (await example(t)).workspace;
  await symlink(outside, join(workspace, 'src'), 'junction');
  await assert.rejects(applyImport(plan, { workspace, confirm: plan.integrity }), /符号链接/);
  assert.deepEqual(await readdir(outside), []);
  await rm(join(workspace, 'src'));
  const attempts = await Promise.allSettled([1, 2].map(() => applyImport(plan, { workspace, confirm: plan.integrity })));
  assert.equal(attempts.filter((attempt) => attempt.status === 'fulfilled').length, 1);
  assert.deepEqual(await readdir(workspace), ['src']);
});

test('unresolved relative files cannot be published as broken site links', async (t) => {
  const { workspace, file } = await example(t);
  await writeFile(file, '# 查询计划\n\n![图](missing.png)');
  const plan = await previewImport(file, { workspace });
  assert.equal(plan.status, 'warning');
  await assert.rejects(applyImport(plan, { workspace, confirm: plan.integrity }), /引用/);
  assert.deepEqual(await readdir(workspace), []);
});

test('cleanup problems after commit report the successful write and a warning', async (t) => {
  const { workspace, file } = await example(t);
  const plan = await previewImport(file, { workspace });
  const result = await duringWrites.run(async () => {
    await writeFile(join(workspace, '.import-document.lock', 'occupied'), '占用');
  }, () => applyImport(plan, { workspace, confirm: plan.integrity }));
  assert.equal(result.status, 'applied');
  assert.match(result.warnings?.[0] ?? '', /清理/);
  assert.ok((await readFile(join(workspace, plan.target), 'utf8')).includes(body));
});
