import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { applyImport } from '../scripts/import-document/core/apply.ts';
import { previewImport } from '../scripts/import-document/core/preview.ts';
import { readWorkspace } from '../scripts/import-document/core/workspace.ts';
import { validateContent } from '../src/lib/content-integrity.ts';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const text = [
  '# 查询分析', '', '![结构图](图%20表.png)', '', '[补充材料][文档]', '',
  '[文档]: ./未公开.txt', '', '![重复](<./图 表.png>)', '', '`![示例](代码.png)`',
].join('\n');

async function example(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), 'roadmap-attachments-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const workspace = join(directory, 'project');
  await mkdir(workspace);
  const file = join(directory, '原文.md');
  const image = join(directory, '图 表.png');
  await writeFile(file, text);
  await writeFile(image, png);
  await writeFile(join(directory, '未公开.txt'), '本地资料');
  return { workspace, file, directory, image, slug: 'query' };
}

test('local references are private by default, deduplicated, and omitted from published content', async (t) => {
  const { workspace, file, directory, slug } = await example(t);
  const plan = await previewImport(file, { workspace, slug });
  assert.equal(plan.attachments.length, 2);
  assert.match(plan.attachments[0].id, /^attachment:[a-z0-9-]+$/);
  assert.equal(plan.attachments[0].size, png.length);
  assert.equal(plan.attachments[0].mimeType, 'image/png');
  assert.equal(plan.attachments[0].filename, '图 表.png');
  assert.ok(plan.attachments.every((entry) => !entry.approved && !entry.base64));
  assert.ok(!JSON.stringify(plan).includes(directory));
  assert.deepEqual(await readdir(workspace), []);
  assert.equal(plan.status, 'warning');
  assert.equal(plan.fidelity, 'degraded');
  assert.match(plan.markdown, /结构图\s+补充材料\s+重复\s+`!\[示例\]\(代码.png\)`/);
  await applyImport(plan, { workspace, confirm: plan.integrity });
  assert.deepEqual(await readdir(workspace), ['src']);
  assert.deepEqual(await readdir(join(workspace, 'src/content')), ['points']);
  assert.doesNotMatch(await readFile(join(workspace, plan.target), 'utf8'), /未公开|图%20表|图 表/);
});

test('approving one attachment seals its bytes, renders every occurrence and checks both target baselines', async (t) => {
  const { workspace, slug, file, image } = await example(t);
  const draft = await previewImport(file, { workspace, slug });
  const { id, path } = draft.attachments[0];
  const options = { workspace, slug, title: '查询图示', publishAttachments: [id] };
  const plan = await previewImport(file, options);
  assert.equal(plan.status, 'warning', JSON.stringify(plan.diagnostics));
  assert.deepEqual(plan.draft.attachmentIds, [id]);
  assert.ok(plan.attachments[0].approved && !plan.attachments[1].approved);
  assert.deepEqual(plan.baseline.map((entry) => entry.path), [
    plan.target, path, 'src/content/attachments/' + id.slice('attachment:'.length) + '.json',
  ]);
  assert.equal(plan.markdown.split('/computer-science-roadmap/' + path.slice(7)).length, 3);
  assert.equal((await previewImport(file, { ...options, publishAttachments: ['attachment:unknown'] })).status, 'blocked');
  await mkdir(join(workspace, 'public/attachments'), { recursive: true });
  await writeFile(join(workspace, path), '目标已有其他内容');
  const conflict = await previewImport(file, options);
  assert.equal(conflict.status, 'blocked');
  assert.ok(conflict.conflicts.includes(path));
  await assert.rejects(applyImport(plan, { workspace, confirm: plan.integrity }), /重新预览/);
  assert.deepEqual(await readdir(workspace), ['public']);
  await rm(join(workspace, path));
  await rm(image);
  await rm(file);
  const result = await applyImport(plan, { workspace, confirm: plan.integrity });
  assert.equal(result.written.length, 3);
  assert.deepEqual(await readFile(join(workspace, path)), png);
  const checked = validateContent(await readWorkspace(workspace));
  assert.ok(checked.ok);
  assert.equal(checked.entities.attachments?.[0].id, id);
  assert.deepEqual(checked.entities.points[0].attachmentIds, [id]);
});

test('empty, disguised and unsupported attachments block writes at the source line', async (t) => {
  const { workspace, file, directory } = await example(t);
  for (const [name, bytes] of [['伪装.png', '文本'], ['空.txt', ''], ['未知.bin', '未知类型']]) {
    await writeFile(file, `# 示例\n\n[附件](${name})`);
    await writeFile(join(directory, name), bytes);
    const plan = await previewImport(file, { workspace });
    assert.equal(plan.status, 'blocked');
    assert.equal(plan.diagnostics[0].code, 'ATTACHMENT_INVALID');
    assert.equal(plan.diagnostics[0].line, 3);
    await assert.rejects(applyImport(plan, { workspace, confirm: plan.integrity }), /阻断/);
  }
  assert.deepEqual(await readdir(workspace), []);
});

test('approval is per file, covers reference definitions, and is invalidated if content changes', async (t) => {
  const { workspace, file, directory, slug } = await example(t);
  const first = await previewImport(file, { workspace, slug });
  const approved = first.attachments.map((entry) => entry.id);
  const options = { workspace, slug, publishAttachments: approved };
  const plan = await previewImport(file, options);
  assert.equal(plan.status, 'ready', JSON.stringify(plan.diagnostics));
  assert.ok(plan.markdown.includes('/computer-science-roadmap/attachments/'));
  assert.doesNotMatch(plan.markdown, /未公开.txt|图 表.png/);
  await writeFile(join(directory, '未公开.txt'), '另一份材料');
  assert.equal((await previewImport(file, options)).status, 'blocked');
  await applyImport(plan, { workspace, confirm: plan.integrity });
  assert.equal(await readFile(join(workspace, plan.attachments[1].path), 'utf8'), '本地资料');
});

test('re-imported site URLs refer to existing attachments and broken public files block new writes', async (t) => {
  const { workspace, file, slug } = await example(t);
  const draft = await previewImport(file, { workspace, slug });
  const { id, path } = draft.attachments[0];
  const plan = await previewImport(file, { workspace, slug, publishAttachments: [id] });
  await applyImport(plan, { workspace, confirm: plan.integrity });
  await writeFile(file, plan.markdown);
  const second = await previewImport(file, { workspace, slug: 'copy' });
  assert.equal(second.status, 'ready');
  assert.deepEqual(second.draft.attachmentIds, [id]);
  await writeFile(file, '# 资料\n\n![缺图](/computer-science-roadmap/attachments/missing.png)');
  const missing = await previewImport(file, { workspace, slug: 'broken' });
  assert.equal(missing.status, 'blocked');
  assert.ok(missing.diagnostics.some((item) => item.code === 'REFERENCE_DANGLING'));
  await writeFile(file, '普通文档');
  await writeFile(join(workspace, path), Buffer.alloc(png.length));
  await assert.rejects(applyImport(second, { workspace, confirm: second.integrity }), /重新预览/);
  await writeFile(join(workspace, path), '变更');
  await assert.rejects(applyImport(second, { workspace, confirm: second.integrity }), /重新预览/);
  await rm(join(workspace, path));
  const broken = await previewImport(file, { workspace, slug: 'other' });
  assert.ok(broken.diagnostics.some((item) => item.code === 'ATTACHMENT_FILE_INVALID'));
});

test('approved links keep fragments but remove local paths, and truncated images cannot publish', async (t) => {
  const { file, workspace, image } = await example(t);
  await writeFile(file, '[资料](未公开.txt?source=C:/Users/Alice/notes#part)');
  const { attachments } = await previewImport(file, { workspace });
  const plan = await previewImport(file, { workspace, publishAttachments: [attachments[0].id] });
  assert.doesNotMatch(plan.markdown, /Users|Alice/);
  assert.match(plan.markdown, /#part/);
  await writeFile(file, '![缺失像素](图%20表.png)');
  await writeFile(image, png.subarray(0, 44));
  assert.equal((await previewImport(file, { workspace })).status, 'blocked');
});
