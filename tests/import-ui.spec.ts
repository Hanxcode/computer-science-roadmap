import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { glob } from 'tinyglobby';
import { duringWrites } from '../scripts/import-document/core/transaction.ts';
import { IMPORT_LIMITS } from '../scripts/import-document/limits.ts';
import { startImportServer } from '../scripts/import-document/ui/server.ts';
import { BASE_PATH } from '../site.config.mjs';
import { seedConflictWorkspace, selection } from './helpers/import-fixtures.ts';
import { createFixtureSite } from './helpers/search-fixture-site.ts';

async function selectPlan(page: Page, filename: string) {
  await page.locator('#file-list').getByRole('button', { name: filename }).click();
}

async function refreshPreview(page: Page) {
  const refresh = page.getByRole('button', { name: '重新预览' });
  await expect(refresh).toBeEnabled();
  const preview = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/preview');
  await refresh.press('Enter');
  await preview;
  await expect(refresh).toBeEnabled();
  await expect(refresh).toBeFocused();
}

test('review four document formats, publish one attachment and skip a blocked document before building the site', async ({
  page,
}) => {
  test.slow();
  let imagePath = '';
  const site = await createFixtureSite(async (workspace) => {
    const { seededFile, seededContent } = await seedConflictWorkspace(workspace);
    const server = await startImportServer(workspace);
    try {
      await page.goto(server.url);
      const folderPicker = page.waitForEvent('filechooser');
      await page.getByRole('button', { name: '选择文件夹' }).click();
      await (await folderPicker).setFiles(selection);
      await expect(page.locator('#file-list button')).toHaveCount(6, { timeout: 15_000 });
      const preview = page.locator('#preview');
      const attachments = page.locator('#attachments').getByRole('checkbox');
      const confirm = page.getByRole('button', { name: '确认导入' });
      const apply = page.getByRole('button', { name: '应用批次' });

      await selectPlan(page, 'markdown-demo.md');
      await expect(preview.getByRole('heading', { name: '合成事务笔记' })).toBeVisible();
      await expect(preview.getByRole('cell', { name: '尚未确认' })).toBeVisible();
      await expect(page.locator('#fidelity')).toContainText('降级');
      await expect(page.locator('#diagnostics')).toContainText(/第\s*7\s*行/);
      await expect(preview.getByRole('img')).toHaveCount(0);
      await expect(attachments).not.toBeChecked();
      await expect(page.locator('#attachments')).toContainText('diagram.png');
      await confirm.press('Enter');
      await expect(confirm).toHaveAttribute('aria-pressed', 'true');
      await attachments.press('Space');
      await expect(confirm).toBeDisabled();
      await refreshPreview(page);
      await expect(confirm).toHaveAttribute('aria-pressed', 'false');
      await expect(preview.getByRole('img', { name: '合成示意图' })).toBeVisible();
      await expect(page.locator('#fidelity')).toContainText('完整保留');

      await selectPlan(page, 'conflict-demo.md');
      await expect(page.locator('#conflicts')).toContainText(seededFile);
      await expect(confirm).toBeDisabled();
      await page.locator('#point-id').fill('point:conflict-resolved');
      await page.locator('#slug').fill('conflict-resolved');
      await refreshPreview(page);
      await confirm.click();

      await selectPlan(page, 'markdown-demo.md');
      await expect(attachments).toBeChecked();
      await confirm.click();
      await selectPlan(page, 'text-demo.txt');
      await expect(preview).toContainText('纯文本样例');
      await confirm.click();
      await selectPlan(page, 'pdf-demo.pdf');
      await expect(preview.getByRole('cell', { name: 'O(1)' }).first()).toBeVisible();
      await expect(attachments).toHaveCount(2);
      await expect(attachments.nth(0)).not.toBeChecked();
      await expect(attachments.nth(1)).not.toBeChecked();
      await confirm.click();
      await selectPlan(page, 'docx-demo.docx');
      await expect(preview.locator('strong', { hasText: '输入规模' })).toBeVisible();
      await expect(attachments).not.toBeChecked();
      await confirm.click();

      await selectPlan(page, 'blocked-docx.docx');
      await expect(page.locator('#fidelity')).toContainText('不支持');
      await expect(page.locator('#diagnostics')).toContainText('修订');
      await expect(page.locator('#diagnostics')).toContainText(/第\s*3\s*段/);
      await expect(confirm).toBeDisabled();
      await expect(apply).toBeDisabled();
      await page.getByRole('button', { name: '跳过', exact: true }).click();
      await expect(apply).toBeEnabled();
      expect(await glob('src/content/points/*-demo.md', { cwd: workspace })).toEqual([seededFile]);
      expect(await glob('public/attachments/**', { cwd: workspace })).toEqual([]);
      await apply.click();
      const result = page.locator('#result');
      await expect(result).toContainText('导入完成');
      await expect(result).toBeFocused();
      await expect(result).toContainText('src/content/points/conflict-resolved.md');
      expect(await readFile(join(workspace, seededFile), 'utf8')).toBe(seededContent);
      expect(await glob(['src/content/points/blocked-docx.md', 'originals/**'], { cwd: workspace })).toEqual([]);
      const published = await glob('public/attachments/**', { cwd: workspace });
      expect(published).toHaveLength(1);
      imagePath = published[0].replace(/^public\//, '');
    } finally {
      await server.close();
    }
  });

  try {
    await page.goto(site.baseUrl + 'knowledge/markdown-demo/');
    const article = page.getByRole('article');
    const image = article.getByRole('img', { name: '合成示意图' });
    await expect(image).toHaveAttribute('src', BASE_PATH + '/' + imagePath);
    await expect(image).toHaveJSProperty('naturalWidth', 1);
    for (const slug of ['conflict-resolved', 'text-demo', 'pdf-demo', 'docx-demo']) {
      const response = await page.request.get(site.baseUrl + 'knowledge/' + slug + '/');
      expect(response.ok()).toBe(true);
    }
  } finally {
    await site.close();
  }
});

test('show limits and allow an explicit overwrite after skipping an oversized file', async ({ page }, testInfo) => {
  const workspace = testInfo.outputPath('workspace');
  const { seededFile, seededContent } = await seedConflictWorkspace(workspace);
  const oversized = testInfo.outputPath('oversize.txt');
  await writeFile(oversized, Buffer.alloc(IMPORT_LIMITS.maxFileBytes + 1, 97));
  const server = await startImportServer(workspace);
  try {
    await page.goto(server.url);
    await page.keyboard.press('Tab');
    const skipLink = page.getByRole('link', { name: '跳到导入审阅' });
    await expect(skipLink).toBeFocused();
    await expect(skipLink).toHaveCSS('outline-style', 'solid');
    await page.keyboard.press('Tab');
    const chooseFiles = page.getByRole('button', { name: '选择文件', exact: true });
    await expect(chooseFiles).toBeFocused();
    await page.locator('#limits').click();
    const limits = page.getByRole('dialog');
    await expect(limits).toContainText(/1\s*MiB/);
    await expect(limits).toContainText(/\b4\s*MiB/);
    await expect(limits).toContainText(/64\s*MiB/);
    await expect(limits).toContainText(String(IMPORT_LIMITS.maxBatchFiles));
    await page.keyboard.press('Escape');

    const filePicker = page.waitForEvent('filechooser');
    await chooseFiles.press('Enter');
    await (await filePicker).setFiles([oversized, join(selection, 'conflict-demo.md')]);
    await selectPlan(page, 'conflict-demo.md');
    const overwrite = page.locator('#overwrite');
    await expect(overwrite).not.toBeChecked();
    await expect(page.locator('#confirm')).toBeDisabled();
    await overwrite.check();
    await refreshPreview(page);
    await page.locator('#confirm').click();
    await selectPlan(page, 'oversize.txt');
    await expect(page.locator('#diagnostics')).toContainText('超过单文件上限');
    await expect(page.locator('#confirm')).toBeDisabled();
    await page.locator('#skip').click();
    expect(await readFile(join(workspace, seededFile), 'utf8')).toBe(seededContent);
    await page.locator('#apply').click();
    await expect(page.locator('#result')).toContainText('导入完成');
    expect(await readdir(join(workspace, 'src/content/points'))).toEqual(['conflict-demo.md']);
    const updated = await readFile(join(workspace, seededFile), 'utf8');
    expect(updated).toContain('该文件与隔离工作区中已有知识点使用相同的规范地址');
  } finally {
    await server.close();
  }
});

test('distinguish a private reference from an attachment approved in another plan', async ({ page }, testInfo) => {
  const workspace = testInfo.outputPath('workspace');
  await mkdir(workspace);
  const shared = testInfo.outputPath('shared.md');
  await writeFile(shared, '# 另一份笔记\n\n![图](diagram.png)');
  const server = await startImportServer(workspace);
  try {
    await page.goto(server.url);
    await page.locator('#files').setInputFiles([
      shared, join(selection, 'markdown-demo.md'), join(selection, 'diagram.png'),
    ]);
    await selectPlan(page, 'markdown-demo.md');
    await page.locator('#attachments input').check();
    await refreshPreview(page);
    await page.locator('#confirm').click();
    await selectPlan(page, 'shared.md');
    await expect(page.locator('#attachments input')).not.toBeChecked();
    await expect(page.locator('#attachments')).toContainText('markdown-demo.md');
    await expect(page.locator('#diagnostics')).not.toContainText('仅留在本机');
    await page.locator('#confirm').click();
    await page.locator('#apply').click();
    await expect(page.locator('#result')).toContainText('导入完成');
    expect(await glob('public/attachments/*', { cwd: workspace })).toHaveLength(1);
    expect(await readFile(join(workspace, 'src/content/points/shared.md'), 'utf8')).not.toContain('/attachments/');
  } finally {
    await server.close();
  }
});

test('report a mid-batch rollback and require a new preview before retrying', async ({ page }, testInfo) => {
  const workspace = testInfo.outputPath('workspace');
  await mkdir(workspace);
  let failed = false;
  const server = await duringWrites.run((_path, index) => {
    if (index === 1 && !failed) {
      failed = true;
      throw new Error('模拟第二个文件写入失败');
    }
  }, () => startImportServer(workspace));
  const files = ['text-demo.txt', 'conflict-demo.md'];
  async function confirmBoth() {
    for (const file of files) {
      await selectPlan(page, file);
      await page.locator('#confirm').click();
    }
    await page.locator('#apply').click();
  }

  try {
    await page.goto(server.url);
    await page.locator('#files').setInputFiles(files.map((file) => join(selection, file)));
    await confirmBoth();
    await expect(page.locator('#error')).toContainText('已回滚');
    await expect(page.locator('#error')).toContainText('重新预览');
    await expect(page.locator('#apply')).toBeDisabled();
    expect(failed).toBe(true);
    expect(await readdir(workspace)).toEqual([]);
    await refreshPreview(page);
    await confirmBoth();
    await expect(page.locator('#result')).toContainText('导入完成');
    const targets = await readdir(join(workspace, 'src/content/points'));
    expect(targets.sort()).toEqual(['conflict-demo.md', 'text-demo.md']);
  } finally {
    await server.close();
  }
});
