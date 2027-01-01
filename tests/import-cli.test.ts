import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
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
  return { exitCode: result.status, plan: JSON.parse(result.stdout) as ImportPlan };
}

test('CLI help explains how to preview a file and interpret the exit status', () => {
  const { status, stdout, stderr } = runCli('--help');
  assert.equal(status, 0, stderr);
  assert.match(stdout, /preview <文件>/);
  assert.match(stdout, /0 .*1 .*2 /);
});

test('CLI rejects invalid commands and flags without printing a plan', () => {
  for (const args of [
    ['unknown', '原文.md'],
    ['preview'],
    ['preview', '甲.md', '乙.txt'],
    ['preview', '原文.md', '--unknown'],
    ['preview', '原文.md', '--difficulty', '普通'],
  ]) {
    const result = runCli(...args);
    assert.equal(result.status, 2, args.join(' '));
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /preview|--unknown|--difficulty/);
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

test('CLI reports a missing Markdown image as a warning with its source line', async (t) => {
  const { exitCode, plan } = await preview(t, '图示.md', '# 链表\n\n![图](missing.png)');
  assert.equal(exitCode, 1);
  assert.equal(plan.status, 'warning');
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
