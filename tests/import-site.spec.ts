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
