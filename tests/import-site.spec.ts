import { readFile, rm, writeFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { glob } from 'tinyglobby';
import { applyImport } from '../scripts/import-document/core/apply.ts';
import { previewImport } from '../scripts/import-document/core/preview.ts';
import { BASE_PATH } from '../site.config.mjs';
import { createFixtureSite } from './helpers/search-fixture-site.ts';

test('confirmed Markdown and TXT render under the site base while originals stay private', async ({
  page,
}, testInfo) => {
  const literal = '<b>行锁</b>、**表锁**和[示例](锁.md)';
  const documents = [
    {
      file: testInfo.outputPath('隔离级别.md'),
      slug: 'import-isolation',
      title: '事务隔离级别',
      body: [
        '## 比较读取结果', '', '两次读取之间，另一个事务提交了修改。', '',
        '| 隔离级别 | 结果 |', '| --- | --- |', '| 可重复读 | 两次结果相同 |', '',
        '```sql', 'SELECT balance FROM accounts;', '```', '',
        `[锁的种类](${BASE_PATH}/knowledge/import-locks/)`,
      ].join('\n'),
    },
    {
      file: testInfo.outputPath('锁的种类.txt'),
      slug: 'import-locks',
      title: '数据库锁',
      body: `锁的种类\n\n行锁仅锁定相关记录。\n\n${literal}`,
    },
  ];

  const site = await createFixtureSite(async (workspace) => {
    for (const { file, body, slug, title } of documents) {
      await writeFile(file, body);
      const plan = await previewImport(file, { workspace, slug, title });
      expect(plan.diagnostics).toEqual([]);
      await applyImport(plan, { workspace, confirm: plan.integrity });
      expect(await readFile(file, 'utf8')).toBe(body);
      await rm(file);
    }
    const originals = await glob(['originals/**', 'public/attachments/originals/**'], {
      cwd: workspace,
      dot: true,
    });
    expect(originals).toEqual([]);
  });

  try {
    await page.goto(site.baseUrl + 'knowledge/import-isolation/');
    const article = page.getByRole('article');
    await expect(article.getByRole('heading', { level: 1, name: '事务隔离级别' })).toBeVisible();
    await expect(article.getByRole('heading', { level: 2, name: '比较读取结果' })).toBeVisible();
    await expect(article.getByRole('cell', { name: '两次结果相同' })).toBeVisible();
    await expect(article.getByRole('code')).toHaveText('SELECT balance FROM accounts;');
    await article.getByRole('link', { name: '锁的种类' }).click();

    await expect(page).toHaveURL(site.baseUrl + 'knowledge/import-locks/');
    await expect(article.getByRole('heading', { level: 1, name: '数据库锁' })).toBeVisible();
    await expect(article.getByText(literal, { exact: true })).toBeVisible();
    await expect(article.getByRole('link', { name: '示例' })).toHaveCount(0);

    for (const original of ['import-isolation.md', 'import-locks.txt']) {
      const response = await page.request.get(site.baseUrl + 'attachments/originals/' + original);
      expect(response.status()).toBe(404);
    }
  } finally {
    await site.close();
  }
});

test('only approved Markdown attachments render and download under the site base', async ({
  page,
}, testInfo) => {
  const file = testInfo.outputPath('查询计划.md');
  const slug = 'import-query-plan';
  const query = 'SELECT name FROM students WHERE id = 1;\n';
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64',
  );
  await writeFile(file, [
    '通过执行计划观察索引的使用情况。',
    '![索引查找流程](./流程图.png)',
    '[下载示例查询](./示例.txt)',
    '[内部分析记录](./internal-notes.txt)',
  ].join('\n\n'));
  await writeFile(testInfo.outputPath('流程图.png'), png);
  await writeFile(testInfo.outputPath('示例.txt'), query);
  await writeFile(testInfo.outputPath('internal-notes.txt'), '仅供内部使用的慢查询记录');

  const paths: Record<string, string> = {};
  const site = await createFixtureSite(async (workspace) => {
    const plan = await previewImport(file, { workspace, slug });
    expect(plan.attachments).toHaveLength(3);
    for (const attachment of plan.attachments) {
      expect(attachment.approved).toBe(false);
      expect(attachment.path).toMatch(/^public\/attachments\//);
      paths[attachment.filename] = attachment.path.replace(/^public\//, '');
    }
    const image = plan.attachments.find(({ filename }) => filename === '流程图.png')!;
    const text = plan.attachments.find(({ filename }) => filename === '示例.txt')!;
    const reviewed = await previewImport(file, {
      workspace, slug, publishAttachments: [image.id, text.id],
    });
    await applyImport(reviewed, { workspace, confirm: reviewed.integrity });
    const published = await glob('public/attachments/**', { cwd: workspace, dot: true });
    expect(published.sort()).toEqual([image.path, text.path].sort());
  });

  try {
    await page.goto(site.baseUrl + 'knowledge/' + slug + '/');
    const article = page.getByRole('article');
    const image = article.getByRole('img', { name: '索引查找流程' });
    await expect(image).toHaveAttribute('src', BASE_PATH + '/' + paths['流程图.png']);
    await expect(image).toBeVisible();
    await expect(image).toHaveJSProperty('naturalWidth', 1);

    await expect(article.getByText('内部分析记录', { exact: true })).toBeVisible();
    await expect(article.getByRole('link', { name: '内部分析记录' })).toHaveCount(0);
    const html = await page.content();
    expect(html).not.toContain('internal-notes.txt');
    expect(html).not.toContain(paths['internal-notes.txt']);
    expect(html).not.toContain('file:///');
    expect(html).not.toContain(testInfo.outputDir);
    expect(html).not.toContain(testInfo.outputDir.replaceAll('\\', '/'));
    const privateFile = await page.request.get(site.baseUrl + paths['internal-notes.txt']);
    expect(privateFile.status()).toBe(404);

    const link = article.getByRole('link', { name: '下载示例查询' });
    await expect(link).toHaveAttribute('href', BASE_PATH + '/' + paths['示例.txt']);
    const pendingDownload = page.waitForEvent('download');
    await link.click();
    const download = await pendingDownload;
    expect(await readFile(await download.path(), 'utf8')).toBe(query);
  } finally {
    await site.close();
  }
});
