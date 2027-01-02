import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { duringWrites } from '../scripts/import-document/core/transaction.ts';
import { IMPORT_LIMITS } from '../scripts/import-document/limits.ts';
import { startImportServer } from '../scripts/import-document/ui/server.ts';
import { confirmAll, selection } from './helpers/import-fixtures.ts';

async function example(t: TestContext) {
  const workspace = await mkdtemp(join(tmpdir(), 'roadmap-import-ui-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  const server = await startImportServer(workspace);
  t.after(server.close);
  const { url } = server;
  const origin = new URL(url).origin;
  const preview = (files: Record<string, BlobPart>, options = {}) => {
    const body = new FormData();
    body.append('options', JSON.stringify(options));
    for (const [path, bytes] of Object.entries(files)) {
      body.append('file:' + path, new File([bytes], basename(path)));
    }
    return fetch(url + 'api/preview', { method: 'POST', headers: { origin }, body });
  };
  const apply = (integrity: string, decisions: object[]) => fetch(url + 'api/apply', {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ integrity, decisions }),
  });
  return { workspace, url, preview, apply };
}

test('loopback review keeps attachments private until re-preview and applies only the latest plan once', async (t) => {
  const { url, workspace, preview, apply } = await example(t);
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/$/);
  const limits = await fetch(url + 'api/limits');
  const { maxUploadBytes, ...fileLimits } = await limits.json();
  assert.deepEqual(fileLimits, IMPORT_LIMITS);
  assert.equal(maxUploadBytes, 75 * 1024 * 1024);
  assert.equal(limits.headers.get('cache-control'), 'no-store');

  const path = '目录/notes.md';
  const image = await readFile(join(selection, 'diagram.png'));
  const files = { [path]: '# 计划\n\n**示意图**\n\n![图](img/图.png)', '目录/img/图.png': image };
  const first = await (await preview(files)).json();
  assert.equal(first.entries.length, 1);
  assert.equal(first.entries[0].path, path);
  const attachment = first.entries[0].plan.attachments[0];
  assert.equal(attachment.approved, false);
  assert.doesNotMatch(first.entries[0].html, /<img/);
  const options = { [path]: { id: 'point:recipe', slug: 'recipe', publishAttachments: [attachment.id] } };
  const batch = await (await preview(files, options)).json();
  const entry = batch.entries[0];
  assert.equal(entry.state, 'confirmable');
  assert.equal(entry.plan.attachments[0].approved, true);
  assert.equal(entry.plan.attachments[0].base64, undefined);
  assert.equal(entry.plan.workspaceId, undefined);
  assert.equal(entry.plan.baseline, undefined);
  assert.equal(entry.plan.references, undefined);
  assert.match(entry.html, /<strong>示意图<\/strong>/);
  assert.match(entry.html, /<img [^>]*src="data:image\/png;base64,/);
  assert.equal((await apply(first.integrity, [{ index: 0, state: 'skipped' }])).status, 409);
  assert.deepEqual(await readdir(workspace), []);

  const decisions = [{ index: 0, state: 'confirmed', integrity: entry.plan.integrity }];
  const result = await (await apply(batch.integrity, decisions)).json();
  assert.equal(result.status, 'applied');
  assert.deepEqual(await readFile(join(workspace, attachment.path)), image);
  assert.match(await readFile(join(workspace, 'src/content/points/recipe.md'), 'utf8'), /示意图/);
  assert.equal((await apply(batch.integrity, decisions)).status, 409);
});

test('loopback review preserves core limit diagnostics, allowing the oversized file to be skipped', async (t) => {
  const { workspace, preview, apply } = await example(t);
  const count = IMPORT_LIMITS.maxBatchFiles + 1;
  const entries = Array.from({ length: count }, (_, index) => [index + '.md', '笔记']);
  const tooMany = await preview(Object.fromEntries(entries));
  assert.equal(tooMany.status, 400);
  assert.equal((await tooMany.json()).code, 'BATCH_TOO_LARGE');

  const bytes = IMPORT_LIMITS.maxFileBytes + 1;
  const batch = await (await preview({ 'large.txt': new Uint8Array(bytes), 'good.txt': '可以导入。' })).json();
  const [blocked, good] = batch.entries;
  assert.equal(blocked.state, 'blocked');
  assert.equal(blocked.plan.diagnostics[0].code, 'SOURCE_TOO_LARGE');
  assert.equal(blocked.plan.diagnostics[0].actualBytes, bytes);
  const result = await (await apply(batch.integrity, [
    { index: 0, state: 'skipped' },
    { index: 1, state: 'confirmed', integrity: good.plan.integrity },
  ])).json();
  assert.deepEqual(result.written, ['src/content/points/good.md']);
  assert.deepEqual(await readdir(join(workspace, 'src/content/points')), ['good.md']);
});

test('loopback review renders the same footnote text and numbering as the Astro site', async (t) => {
  const { preview } = await example(t);
  const response = await preview({ 'notes.md': '注释[^1]\n\n[^1]: 补充材料' });
  const { entries: [entry] } = await response.json();
  assert.equal(entry.state, 'confirmable');
  assert.match(entry.html, /<sup>.*1.*<\/sup>/);
  assert.match(entry.html, /<section[^>]*>[\s\S]*补充材料/);
});

test('an invalid image URL is a per-document diagnostic and the rest of the batch can be reviewed', async (t) => {
  const { preview } = await example(t);
  const response = await preview({ 'broken.md': '![图](https://example.org/100%.png)', 'good.txt': '可导入。' });
  assert.equal(response.status, 200);
  const { entries: [broken, good] } = await response.json();
  assert.equal(broken.state, 'blocked');
  assert.equal(broken.plan.diagnostics[0].code, 'REFERENCE_UNSUPPORTED');
  assert.equal(broken.plan.diagnostics[0].line, 1);
  assert.equal(good.state, 'confirmable');
});

test('loopback review accepts only same-origin actions and scoped uploads and renders inert previews', async (t) => {
  const { workspace, url, preview } = await example(t);
  assert.equal((await fetch(url + 'api/preview', { method: 'POST' })).status, 403);
  assert.equal((await fetch(url + 'api/limits', { headers: { origin: 'https://example.org' } })).status, 403);
  assert.equal((await fetch(url + 'server.ts')).status, 404);
  assert.equal((await preview({ '../outside.md': '越界' })).status, 400);
  assert.equal((await preview({ 'bad.md': '原件' }, { 'bad.md': { original: 'public' } })).status, 400);
  const markdown = [
    '# 文档',
    '换行前  \n换行后 & 1 < 2',
    '<img src="https://example.org/image">',
    '![外部图片](https://example.org/image)',
    '[外部链接](https://example.org)',
    '<script>document.title="title"</script>',
  ].join('\n\n');
  const batch = await (await preview({ 'raw.md': markdown })).json();
  assert.equal(batch.entries[0].state, 'blocked');
  assert.match(batch.entries[0].html, /换行前<br>\s*换行后 &amp; 1 &lt; 2/);
  assert.match(batch.entries[0].html, /外部链接/);
  assert.doesNotMatch(batch.entries[0].html, /<img|<script|<a href/i);
  assert.deepEqual(await readdir(workspace), []);
});

test('a changed baseline is rejected before writes and reports the need for a fresh preview', async (t) => {
  const { workspace, preview, apply } = await example(t);
  const original = await (await preview({ 'first.md': '已有正文。' })).json();
  const result = await apply(original.integrity, confirmAll(original.entries));
  assert.equal(result.status, 200);
  const update = await (await preview({ 'first.md': '更新正文。' }, {
    'first.md': { id: 'point:first', slug: 'first', overwrite: true },
  })).json();
  const target = join(workspace, update.entries[0].plan.target);
  const changed = (await readFile(target, 'utf8')) + '\n独立修改。\n';
  await writeFile(target, changed);
  const rejected = await apply(update.integrity, confirmAll(update.entries));
  assert.equal(rejected.status, 400);
  const failure = await rejected.json();
  assert.match(failure.error, /已改变.*重新预览/);
  assert.equal(failure.recovery, '本次写入尚未开始。');
  assert.equal(await readFile(target, 'utf8'), changed);
});

for (const incomplete of [false, true]) {
  test('loopback application reports ' + (incomplete ? 'incomplete' : 'successful') + ' rollback', async (t) => {
    const { workspace, preview, apply } = await duringWrites.run(async (_, index) => {
      if (index !== 1) return;
      if (incomplete) await writeFile(join(workspace, 'src/content/points/first.md'), '保留并发变更。');
      throw new Error('模拟写入失败');
    }, () => example(t));
    const batch = await (await preview({ 'first.md': '第一项。', 'second.md': '第二项。' })).json();
    const decisions = confirmAll(batch.entries);
    const result = await apply(batch.integrity, decisions);
    assert.equal(result.status, 400);
    const failure = await result.json();
    if (incomplete) {
      assert.match(failure.recovery, /回滚未完成.*\.import-/);
      assert.equal(failure.recovery.includes(workspace), false);
      assert.equal(await readFile(join(workspace, 'src/content/points/first.md'), 'utf8'), '保留并发变更。');
    } else {
      assert.equal(failure.recovery, '本次写入已回滚。请重新预览。');
      assert.deepEqual(await readdir(workspace), []);
    }
    assert.equal((await apply(batch.integrity, decisions)).status, 409);
  });
}
