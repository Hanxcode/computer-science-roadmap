import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { previewImport } from '../scripts/import-document/core/preview.ts';

async function tempDirectory(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'roadmap-preview-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

const markdown = [
  '# 事务隔离', '', '多次读取同一行数据。', '', '- 一致性读', '- 快照读', '',
  '| 级别 | 含义 |', '| --- | --- |', '| RC | 读已提交 |', '',
  '```sql', 'SELECT 1;', '```', '', '[参考](https://example.org/sql)',
].join('\n');

test('a serializable frozen plan previews Chinese Markdown without changing the workspace', async (t) => {
  const workspace = await tempDirectory(t);
  const file = join(workspace, '事务隔离.md');
  await writeFile(file, markdown);
  const options = { workspace, id: 'point:tx', slug: 'transaction-isolation' };
  const plan = await previewImport(file, options);
  assert.equal(plan.status, 'ready');
  assert.equal(plan.fidelity, 'preserved');
  assert.equal(plan.markdown, markdown);
  assert.deepEqual(plan.draft, {
    id: 'point:tx', slug: 'transaction-isolation', title: '事务隔离', summary: '多次读取同一行数据。',
    difficulty: '入门', prerequisites: [], related: [],
  });
  assert.equal(plan.target, 'src/content/points/transaction-isolation.md');
  assert.deepEqual(plan.baseline, [{ path: plan.target, digest: null }]);
  assert.deepEqual(plan.diagnostics, []);
  assert.match(plan.integrity, /^[a-f0-9]{64}$/);
  assert.ok(Object.isFrozen(plan) && Object.isFrozen(plan.draft) && Object.isFrozen(plan.baseline[0]));
  assert.deepEqual(JSON.parse(JSON.stringify(plan)), plan);
  assert.deepEqual(await previewImport(file, options), plan);
  assert.deepEqual(await readdir(workspace), ['事务隔离.md']);
  assert.equal(await readFile(file, 'utf8'), markdown);
});

test('relative references retain source lines and missing images warn alongside private images', async (t) => {
  const workspace = await tempDirectory(t);
  const file = join(workspace, '图文.md');
  const body = [
    '# 链表', '', '![示例](./图.png)', '![结构图][链表图]', '',
    '[链表图]: <missing image.png>', '', '`![代码](demo.png)`',
    '![远程图](https://example.org/logo.png)',
  ].join('\n');
  await writeFile(file, body);
  await writeFile(join(workspace, '图.png'), Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'));
  const plan = await previewImport(file, { workspace });
  assert.ok(plan.markdown.includes('示例') && !plan.markdown.includes('./图.png'));
  assert.equal(plan.status, 'warning');
  assert.equal(plan.fidelity, 'degraded');
  assert.deepEqual(plan.references, [
    { kind: 'image', reference: './图.png', line: 3 },
    { kind: 'image', reference: 'missing image.png', line: 4 },
  ]);
  assert.deepEqual(plan.diagnostics.map(({ source, line, code }) => ({ source, line, code })), [
    { source: '图文.md', line: 3, code: 'ATTACHMENT_PRIVATE' },
    { source: '图文.md', line: 4, code: 'REFERENCE_MISSING' },
  ]);
  assert.ok(!JSON.stringify(plan).includes(workspace));
});

test('preview records conflicting IDs, slugs and files and seals the actual target baseline', async (t) => {
  const workspace = await tempDirectory(t);
  const directory = join(workspace, 'src/content/points');
  await mkdir(directory, { recursive: true });
  const existing = join(directory, 'existing.md');
  const original = '---\nid: point:tx\nslug: tx\ntitle: 旧标题\nsummary: 旧简介\ndifficulty: 入门\n---\n旧正文';
  await writeFile(existing, original);
  const file = join(workspace, '计划.md');
  await writeFile(file, markdown);
  const options = { workspace, id: 'point:tx', slug: 'tx' };
  const conflict = await previewImport(file, options);
  assert.equal(conflict.status, 'blocked');
  assert.deepEqual(conflict.conflicts, ['src/content/points/existing.md']);
  assert.equal(conflict.target, 'src/content/points/existing.md');
  assert.match(conflict.baseline[0].digest ?? '', /^[0-9a-f]{64}$/);
  assert.equal(await readFile(existing, 'utf8'), original);
  await writeFile(existing, original + '有变化');
  const changed = await previewImport(file, options);
  assert.notEqual(changed.integrity, conflict.integrity);
  const collision = await previewImport(file, { workspace, id: 'point:other', slug: 'existing' });
  assert.equal(collision.status, 'blocked');
  assert.deepEqual(collision.conflicts, [conflict.target]);
  assert.equal((await previewImport(file, { workspace, id: 'point:other', slug: 'tx' })).status, 'blocked');
  const invalid = await previewImport(file, { workspace, slug: '../outside' });
  assert.equal(invalid.status, 'blocked');
  assert.equal(invalid.baseline.length, 0);
});

test('invalid targets never get a baseline even with other metadata errors', async (t) => {
  const workspace = await tempDirectory(t);
  const file = join(workspace, '中间件.md');
  await writeFile(file, markdown);
  const plan = await previewImport(file, { workspace, slug: '../outside', title: '' });
  assert.equal(plan.status, 'blocked');
  assert.deepEqual(plan.baseline, []);
});

test('Markdown reports unsafe references, binary content, and empty files before writing', async (t) => {
  const workspace = await tempDirectory(t);
  const file = join(workspace, '示例.md');
  for (const [body, code] of [
    ['# 安全\n\n![图](%2e%2e/图片.png)', 'REFERENCE_UNSUPPORTED'],
    ['# 安全\n\n![图](%5c%5cserver/图片.png)', 'REFERENCE_UNSUPPORTED'],
    ['# 安全\n\n<span>内容</span>', 'HTML_UNSUPPORTED'],
    ['# 安全\n\n原文\0', 'BINARY_CONTENT'],
    ['\t\n  ', 'EMPTY_DOCUMENT'],
  ]) {
    await writeFile(file, body);
    const plan = await previewImport(file, { workspace });
    assert.equal(plan.status, 'blocked', code);
    assert.equal(plan.fidelity, 'unsupported');
    assert.equal(plan.diagnostics[0].code, code);
    if (code !== 'EMPTY_DOCUMENT') assert.equal(plan.diagnostics[0].line, 3);
  }
  assert.deepEqual(await readdir(workspace), ['示例.md']);
});

test('both readers preserve whole Unicode characters and ignore directories named like entries', async (t) => {
  const workspace = await tempDirectory(t);
  await mkdir(join(workspace, 'src/content/points/archive.md'), { recursive: true });
  const excerpt = '中'.repeat(149) + '𠀀';
  for (const extension of ['md', 'txt']) {
    const file = join(workspace, '摘要.' + extension);
    await writeFile(file, excerpt + '继续阅读');
    const plan = await previewImport(file, { workspace });
    assert.equal(plan.status, 'ready');
    assert.equal(plan.draft.summary, excerpt);
  }
});

test('GFM footnote images retain source locations and site links keep the configured base', async (t) => {
  const workspace = await tempDirectory(t);
  const file = join(workspace, '脚注.md');
  await writeFile(file, '[教程](/computer-science-roadmap/knowledge/mysql-index/)[^图]\n\n[^图]: ![示意](图.png)');
  const plan = await previewImport(file, { workspace });
  assert.equal(plan.status, 'warning');
  assert.deepEqual(plan.references, [{ kind: 'image', reference: '图.png', line: 3 }]);
  assert.equal(plan.diagnostics[0].line, 3);
  const missing = await previewImport(file, { workspace: join(workspace, 'missing') });
  assert.equal(missing.status, 'blocked');
  assert.ok(missing.diagnostics.some((item) => item.code === 'WORKSPACE_UNREADABLE'));
});
