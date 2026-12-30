import { expect, test } from '@playwright/test';
import { BASE_PATH } from '../site.config.mjs';

test('visitor navigates from the home page to the about page', async ({ page }) => {
  await page.goto('./');

  await expect(
    page.getByRole('heading', { level: 1, name: '计算机学习路径与资源导航' }),
  ).toBeVisible();

  await page.getByRole('link', { name: '关于本站' }).first().click();

  expect(new URL(page.url()).pathname).toBe(`${BASE_PATH}/about/`);
  await expect(page.getByRole('heading', { level: 1, name: '关于本站' })).toBeVisible();
});

test('keyboard visitor can skip navigation and move focus to main content', async ({ page }) => {
  await page.goto('./');

  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: '跳到主要内容' })).toBeFocused();

  await page.keyboard.press('Enter');
  await expect(page.locator('#main-content')).toBeFocused();
});

test('mobile visitor can navigate without horizontal overflow', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('./');

  const overflows = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(overflows).toBe(false);

  await page.getByRole('link', { name: '关于本站' }).first().click();
  await expect(page.getByRole('heading', { level: 1, name: '关于本站' })).toBeVisible();
});
