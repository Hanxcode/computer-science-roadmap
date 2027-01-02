import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';
import test, { type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { deleteUnreferencedAttachments, reportUnreferencedAttachments } from '../scripts/import-document/core/cleanup.ts';
import { duringWrites } from '../scripts/import-document/core/transaction.ts';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const BASE = '/computer-science-roadmap';

interface FixtureAttachment {
  id: string;
  filename: string;
  extension: string;
  mimeType: string;
  bytes: Buffer;
  file?: boolean;
}

function attachment(id: string, extension: string, bytes = Buffer.from('合成附件内容')): FixtureAttachment {
  return {
    id: `attachment:${id}`,
    filename: `示例${extension}`,
    extension,
    mimeType: extension === '.png' ? 'image/png' : 'text/plain',
    bytes,
  };
}

async function workspace(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), 'roadmap-cleanup-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const root = join(directory, 'site');
  await mkdir(join(root, 'src/content/points'), { recursive: true });
  await mkdir(join(root, 'src/content/attachments'), { recursive: true });
  await mkdir(join(root, 'public/attachments/originals'), { recursive: true });

  async function addAttachment(item: FixtureAttachment, { metadata = true, file = true } = {}) {
    const slug = item.id.slice('attachment:'.length);
    const path = `public/attachments/${slug}${item.extension}`;
    if (metadata) {
      await writeFile(join(root, `src/content/attachments/${slug}.json`), JSON.stringify({
        id: item.id,
        filename: item.filename,
        path,
        mimeType: item.mimeType,
        size: item.bytes.length,
      }, null, 2) + '\n');
    }
    if (file) await writeFile(join(root, path), item.bytes);
    return path;
  }

  async function addPoint(slug: string, { attachmentIds = [], body = '正文。' }: {
    attachmentIds?: string[];
    body?: string;
  } = {}) {
    const fields = [
      `id: point:${slug}`,
      `slug: ${slug}`,
      `title: ${slug}`,
      `summary: ${slug}`,
      'difficulty: 入门',
      ...(attachmentIds.length ? [`attachmentIds: [${attachmentIds.join(', ')}]`] : []),
    ];
    await writeFile(join(root, `src/content/points/${slug}.md`), `---\n${fields.join('\n')}\n---\n\n${body}\n`);
  }

  return { root, addAttachment, addPoint };
}

async function snapshot(root: string) {
  const entries: Record<string, string> = {};
  async function walk(directory: string) {
    for (const entry of (await readdir(join(root, directory), { withFileTypes: true }))
      .sort((left, right) => left.name.localeCompare(right.name))) {
      const path = posix.join(directory, entry.name);
      if (entry.isDirectory()) await walk(path);
      else entries[path] = (await readFile(join(root, path))).toString('base64');
    }
  }
  await walk('.');
  return entries;
}

test('report lists only unreferenced attachments across frontmatter, body links and images without writing', async (t) => {
  const site = await workspace(t);
  const frontmatter = await site.addAttachment(attachment('file-frontmatter', '.txt'));
  const image = await site.addAttachment(attachment('file-image', '.png', png));
  const link = await site.addAttachment(attachment('file-link', '.txt'));
  const relative = await site.addAttachment(attachment('file-relative', '.png', png));
  const absolute = await site.addAttachment(attachment('file-absolute', '.txt'));
  await site.addAttachment(attachment('file-orphan-a', '.txt'));
  await site.addAttachment(attachment('file-orphan-b', '.png', png));
  const codeMentioned = await site.addAttachment(attachment('file-code', '.txt'));
  const external = await site.addAttachment(attachment('file-external', '.txt'));
  const wrongRelative = await site.addAttachment(attachment('file-wrong-relative', '.txt'));
  await writeFile(join(site.root, 'public/attachments/unrelated.txt'), '无关文件');
  await writeFile(join(site.root, 'public/attachments/originals/point-sample.txt'), '原始文件');
  await site.addPoint('frontmatter', { attachmentIds: ['attachment:file-frontmatter'] });
  await site.addPoint('image', { body: `![结构图](${BASE}${image.slice('public'.length)})` });
  await site.addPoint('link', { body: `[下载][资料]\n\n[资料]: ${BASE}${link.slice('public'.length)}` });
  await site.addPoint('relative', { body: `![相对](../../attachments/${relative.split('/').at(-1)})` });
  await site.addPoint('absolute', {
    body: `[绝对](https://hanxcode.github.io${BASE}${absolute.slice('public'.length)})`,
  });
  await site.addPoint('external', {
    body: `[外站](https://example.com${BASE}${external.slice('public'.length)})`,
  });
  await site.addPoint('wrong-relative', { body: `[层级](../../../attachments/${wrongRelative.split('/').at(-1)})` });
  await site.addPoint('code', { body: `\`![示例](${BASE}${codeMentioned.slice('public'.length)})\`` });
  await site.addPoint('plain', { body: `${BASE}${frontmatter.slice('public'.length)}` });
  const before = await snapshot(site.root);

  const report = await reportUnreferencedAttachments({ workspace: site.root });

  assert.equal(report.version, 1);
  assert.equal(report.kind, 'unreferenced-attachment-report');
  assert.deepEqual(report.attachments.map(({ id, metadataPath, path, fileDigest }) => ({
    id, metadataPath, path, present: fileDigest !== null,
  })), [
    {
      id: 'attachment:file-code',
      metadataPath: 'src/content/attachments/file-code.json',
      path: codeMentioned,
      present: true,
    },
    {
      id: 'attachment:file-external',
      metadataPath: 'src/content/attachments/file-external.json',
      path: external,
      present: true,
    },
    {
      id: 'attachment:file-orphan-a',
      metadataPath: 'src/content/attachments/file-orphan-a.json',
      path: 'public/attachments/file-orphan-a.txt',
      present: true,
    },
    {
      id: 'attachment:file-orphan-b',
      metadataPath: 'src/content/attachments/file-orphan-b.json',
      path: 'public/attachments/file-orphan-b.png',
      present: true,
    },
    {
      id: 'attachment:file-wrong-relative',
      metadataPath: 'src/content/attachments/file-wrong-relative.json',
      path: wrongRelative,
      present: true,
    },
  ]);
  assert.match(report.integrity, /^[a-f0-9]{64}$/);
  assert.deepEqual(await snapshot(site.root), before);
});

test('explicit delete removes only unreferenced metadata and files while referenced content stays', async (t) => {
  const site = await workspace(t);
  const frontmatter = await site.addAttachment(attachment('file-frontmatter', '.txt'));
  const image = await site.addAttachment(attachment('file-image', '.png', png));
  const orphan = await site.addAttachment(attachment('file-orphan', '.txt'));
  const orphanMetadataOnly = await site.addAttachment(attachment('file-missing', '.txt'), { file: false });
  await writeFile(join(site.root, 'public/attachments/unrelated.txt'), '无关文件');
  await writeFile(join(site.root, 'public/attachments/originals/point-sample.txt'), '公开原始文件');
  await writeFile(join(site.root, 'notes.txt'), '其他内容');
  await site.addPoint('frontmatter', { attachmentIds: ['attachment:file-frontmatter'] });
  await site.addPoint('image', { body: `![结构图](${BASE}${image.slice('public'.length)})` });
  const report = await reportUnreferencedAttachments({ workspace: site.root });
  assert.deepEqual(report.attachments.map(({ id }) => id), ['attachment:file-missing', 'attachment:file-orphan']);

  const result = await deleteUnreferencedAttachments(report, { workspace: site.root, confirm: report.integrity });

  assert.deepEqual(result, {
    status: 'deleted',
    deleted: [
      'src/content/attachments/file-missing.json',
      'src/content/attachments/file-orphan.json',
      orphan,
    ],
  });
  for (const path of [
    frontmatter,
    image,
    'src/content/attachments/file-frontmatter.json',
    'src/content/attachments/file-image.json',
    'public/attachments/unrelated.txt',
    'public/attachments/originals/point-sample.txt',
    'notes.txt',
    'src/content/points/frontmatter.md',
    'src/content/points/image.md',
  ]) {
    assert.ok((await snapshot(site.root))[path] !== undefined, `${path} should remain`);
  }
  const remaining = await snapshot(site.root);
  assert.equal(remaining['src/content/attachments/file-orphan.json'], undefined);
  assert.equal(remaining[orphan], undefined);
  assert.equal(remaining['src/content/attachments/file-missing.json'], undefined);
  assert.equal(remaining[orphanMetadataOnly], undefined);
  assert.equal(remaining['.import-document.lock'], undefined);
});

test('report and delete handle fully referenced and fully unreferenced workspaces without touching unrelated files', async (t) => {
  const allReferenced = await workspace(t);
  const kept = await allReferenced.addAttachment(attachment('file-kept', '.txt'));
  await allReferenced.addPoint('kept', { attachmentIds: ['attachment:file-kept'] });
  const referencedReport = await reportUnreferencedAttachments({ workspace: allReferenced.root });
  assert.deepEqual(referencedReport.attachments, []);
  const referencedBefore = await snapshot(allReferenced.root);
  assert.deepEqual(
    await deleteUnreferencedAttachments(referencedReport, {
      workspace: allReferenced.root,
      confirm: referencedReport.integrity,
    }),
    { status: 'deleted', deleted: [] },
  );
  assert.deepEqual(await snapshot(allReferenced.root), referencedBefore);
  assert.ok((await snapshot(allReferenced.root))[kept]);

  const allUnreferenced = await workspace(t);
  const first = await allUnreferenced.addAttachment(attachment('file-first', '.txt'));
  const second = await allUnreferenced.addAttachment(attachment('file-second', '.png', png));
  await writeFile(join(allUnreferenced.root, 'public/attachments/keep.txt'), '无关附件目录文件');
  await mkdir(join(allUnreferenced.root, 'originals'), { recursive: true });
  await writeFile(join(allUnreferenced.root, 'originals/private.txt'), '仓库留存原件');
  const orphanReport = await reportUnreferencedAttachments({ workspace: allUnreferenced.root });
  assert.deepEqual(orphanReport.attachments.map(({ id }) => id), ['attachment:file-first', 'attachment:file-second']);
  const deleted = await deleteUnreferencedAttachments(orphanReport, {
    workspace: allUnreferenced.root,
    confirm: orphanReport.integrity,
  });
  assert.deepEqual(deleted, {
    status: 'deleted',
    deleted: [
      'src/content/attachments/file-first.json',
      first,
      'src/content/attachments/file-second.json',
      second,
    ],
  });
  const after = await snapshot(allUnreferenced.root);
  assert.deepEqual(Object.keys(after).sort(), ['originals/private.txt', 'public/attachments/keep.txt']);
});

test('delete rejects tampered, unconfirmed or cross-workspace reports without changing files', async (t) => {
  const site = await workspace(t);
  const orphan = await site.addAttachment(attachment('file-orphan', '.txt'));
  const report = await reportUnreferencedAttachments({ workspace: site.root });
  const before = await snapshot(site.root);
  const tampered = { ...report, attachments: report.attachments.map((item) => ({ ...item, filename: '改名.txt' })) };
  await assert.rejects(
    deleteUnreferencedAttachments(tampered, { workspace: site.root, confirm: report.integrity }),
    /确认标识|报告/,
  );
  await assert.rejects(
    deleteUnreferencedAttachments(report, { workspace: site.root, confirm: '0'.repeat(64) }),
    /确认标识|报告/,
  );
  await assert.rejects(deleteUnreferencedAttachments(report, { workspace: site.root }), /确认标识|报告/);
  const other = await workspace(t);
  await other.addAttachment(attachment('file-other', '.txt'));
  const otherBefore = await snapshot(other.root);
  await assert.rejects(
    deleteUnreferencedAttachments(report, { workspace: other.root, confirm: report.integrity }),
    /工作区/,
  );
  assert.deepEqual(await snapshot(site.root), before);
  assert.deepEqual(await snapshot(other.root), otherBefore);
});

test('delete rechecks references added after the report and only deletes after a fresh report', async (t) => {
  const site = await workspace(t);
  await site.addAttachment(attachment('file-now-referenced', '.txt'));
  await site.addAttachment(attachment('file-still-orphan', '.txt'));
  const stale = await reportUnreferencedAttachments({ workspace: site.root });
  assert.deepEqual(stale.attachments.map(({ id }) => id), [
    'attachment:file-now-referenced',
    'attachment:file-still-orphan',
  ]);
  await site.addPoint('fresh', { attachmentIds: ['attachment:file-now-referenced'] });
  const referencedBefore = await snapshot(site.root);
  await assert.rejects(
    deleteUnreferencedAttachments(stale, { workspace: site.root, confirm: stale.integrity }),
    /重新生成报告/,
  );
  assert.deepEqual(await snapshot(site.root), referencedBefore);

  const fresh = await reportUnreferencedAttachments({ workspace: site.root });
  assert.deepEqual(fresh.attachments.map(({ id }) => id), ['attachment:file-still-orphan']);
  await deleteUnreferencedAttachments(fresh, { workspace: site.root, confirm: fresh.integrity });
  const after = await snapshot(site.root);
  assert.ok(after['src/content/attachments/file-now-referenced.json']);
  assert.ok(after['public/attachments/file-now-referenced.txt']);
  assert.ok(after['src/content/points/fresh.md']);
  assert.equal(after['src/content/attachments/file-still-orphan.json'], undefined);
  assert.equal(after['public/attachments/file-still-orphan.txt'], undefined);
});

test('delete rejects changed attachment files or metadata and a held workspace lock', async (t) => {
  for (const change of ['file', 'metadata'] as const) {
    const site = await workspace(t);
    await site.addAttachment(attachment('file-orphan', '.txt'));
    const report = await reportUnreferencedAttachments({ workspace: site.root });
    const target = change === 'file'
      ? join(site.root, 'public/attachments/file-orphan.txt')
      : join(site.root, 'src/content/attachments/file-orphan.json');
    if (change === 'file') {
      await writeFile(target, await readFile(target, 'utf8') + ' changed');
    } else {
      const metadata = JSON.parse(await readFile(target, 'utf8'));
      await writeFile(target, JSON.stringify({ ...metadata, filename: '改名.txt' }, null, 2));
    }
    const changed = await snapshot(site.root);
    await assert.rejects(
      deleteUnreferencedAttachments(report, { workspace: site.root, confirm: report.integrity }),
      /重新生成报告/,
    );
    assert.deepEqual(await snapshot(site.root), changed);
  }

  const locked = await workspace(t);
  await locked.addAttachment(attachment('file-orphan', '.txt'));
  const report = await reportUnreferencedAttachments({ workspace: locked.root });
  const before = await snapshot(locked.root);
  await mkdir(join(locked.root, '.import-document.lock'));
  await writeFile(join(locked.root, '.import-document.lock/holder'), '占用');
  await assert.rejects(
    deleteUnreferencedAttachments(report, { workspace: locked.root, confirm: report.integrity }),
    /工作区正在导入/,
  );
  await rm(join(locked.root, '.import-document.lock'), { recursive: true });
  assert.deepEqual(await snapshot(locked.root), before);
  await deleteUnreferencedAttachments(report, { workspace: locked.root, confirm: report.integrity });
  assert.equal((await snapshot(locked.root))['public/attachments/file-orphan.txt'], undefined);
});

test('failure while deleting later attachment files restores every earlier removal', async (t) => {
  const site = await workspace(t);
  await site.addAttachment(attachment('file-first', '.txt'));
  await site.addAttachment(attachment('file-second', '.png', png));
  const report = await reportUnreferencedAttachments({ workspace: site.root });
  const before = await snapshot(site.root);
  let lastIndex = -1;
  await assert.rejects(duringWrites.run((_path, index) => {
    lastIndex = Math.max(lastIndex, index);
    if (index === 3) throw new Error('模拟删除失败');
  }, () => deleteUnreferencedAttachments(report, {
    workspace: site.root,
    confirm: report.integrity,
  })), /模拟删除失败/);
  assert.equal(lastIndex, 3);
  assert.deepEqual(await snapshot(site.root), before);
  assert.deepEqual((await readdir(site.root)).sort(), ['public', 'src']);
});

test('CLI report is read-only, preview leaves attachments alone, and delete needs explicit confirmation', async (t) => {
  const site = await workspace(t);
  const orphan = await site.addAttachment(attachment('file-orphan', '.txt'));
  const kept = await site.addAttachment(attachment('file-kept', '.txt'));
  await site.addPoint('kept', { attachmentIds: ['attachment:file-kept'] });
  const before = await snapshot(site.root);
  const cli = fileURLToPath(new URL('../scripts/import-document/cli.ts', import.meta.url));
  const runCli = (...args: string[]) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });

  const help = runCli('--help');
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /unreferenced-report \[--workspace/);
  assert.match(help.stdout, /unreferenced-delete <报告\.json\|-> --confirm <integrity>/);
  for (const args of [
    ['unreferenced-report', '多余参数'],
    ['unreferenced-report', '--confirm', 'abc'],
    ['unreferenced-delete'],
    ['unreferenced-delete', '报告.json', '多余参数', '--confirm', 'abc'],
    ['unreferenced-delete', '报告.json', '--confirm', 'a', '--confirm', 'b'],
    ['unreferenced-delete', '报告.json', '--workspace', '甲', '--workspace', '乙', '--confirm', 'a'],
    ['unreferenced-report', '--workspace', '甲', '--workspace', '乙'],
  ]) {
    const invalid = runCli(...args);
    assert.equal(invalid.status, 2, args.join(' '));
    assert.equal(invalid.stdout, '');
    assert.ok(invalid.stderr.length > 0);
  }

  const reported = runCli('unreferenced-report', '--workspace', site.root);
  assert.equal(reported.status, 0, reported.stderr);
  assert.equal(reported.stderr, '');
  const report = JSON.parse(reported.stdout);
  assert.equal(report.integrity, (await reportUnreferencedAttachments({ workspace: site.root })).integrity);
  assert.deepEqual(report.attachments.map(({ id }: { id: string }) => id), ['attachment:file-orphan']);
  assert.deepEqual(await snapshot(site.root), before);

  const source = join(dirname(site.root), '预览笔记.txt');
  await writeFile(source, '# 预览\n\n只读检查。');
  const previewed = runCli('preview', source, '--workspace', site.root, '--slug', 'preview');
  assert.equal(previewed.status, 0, previewed.stderr);
  assert.equal(JSON.parse(previewed.stdout).status, 'ready');
  assert.deepEqual(await snapshot(site.root), before);

  const reportFile = join(dirname(site.root), 'cleanup-report.json');
  await writeFile(reportFile, reported.stdout);
  const noConfirm = runCli('unreferenced-delete', reportFile, '--workspace', site.root);
  assert.equal(noConfirm.status, 2);
  assert.equal(noConfirm.stdout, '');
  assert.match(noConfirm.stderr, /--confirm/);
  const wrong = runCli('unreferenced-delete', reportFile, '--workspace', site.root, '--confirm', '0'.repeat(64));
  assert.equal(wrong.status, 2);
  assert.equal(wrong.stdout, '');
  assert.match(wrong.stderr, /确认标识|报告/);
  assert.deepEqual(await snapshot(site.root), before);

  const deleted = runCli('unreferenced-delete', reportFile, '--workspace', site.root, '--confirm', report.integrity);
  assert.equal(deleted.status, 0, deleted.stderr);
  assert.equal(deleted.stderr, '');
  assert.deepEqual(JSON.parse(deleted.stdout), {
    status: 'deleted',
    deleted: ['src/content/attachments/file-orphan.json', orphan],
  });
  const after = await snapshot(site.root);
  assert.equal(after['src/content/attachments/file-orphan.json'], undefined);
  assert.equal(after[orphan], undefined);
  assert.ok(after['src/content/attachments/file-kept.json']);
  assert.ok(after[kept]);
  assert.ok(after['src/content/points/kept.md']);
  const expected = { ...before };
  delete expected['src/content/attachments/file-orphan.json'];
  delete expected[orphan];
  assert.deepEqual(after, expected);
});
