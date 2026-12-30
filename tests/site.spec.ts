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

  await page.getByRole('button', { name: '打开导航菜单' }).click();
  await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '关于本站' }).click();
  await expect(page.getByRole('heading', { level: 1, name: '关于本站' })).toBeVisible();
});

test('tablet visitor sees the navigation directly without horizontal overflow', async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 900 });
  await page.goto('./');

  const overflows = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(overflows).toBe(false);
  await expect(page.getByRole('button', { name: '打开导航菜单' })).toBeHidden();
  await expect(page.getByRole('navigation', { name: '主导航' })).toBeVisible();
});

test('visitor can toggle theme with mouse and keyboard, and the choice survives reload', async ({
  page,
}) => {
  await page.goto('./');

  const root = page.locator('html');
  const initialTheme = await root.getAttribute('data-theme');
  if (initialTheme !== 'light' && initialTheme !== 'dark') {
    throw new Error(`Expected a resolved color theme, received ${String(initialTheme)}`);
  }

  const initialBackground = await page
    .locator('body')
    .evaluate((element) => getComputedStyle(element).backgroundColor);
  const toggledTheme = initialTheme === 'dark' ? 'light' : 'dark';

  await page
    .getByRole('button', {
      name: initialTheme === 'dark' ? '切换到浅色主题' : '切换到深色主题',
    })
    .click();
  await expect(root).toHaveAttribute('data-theme', toggledTheme);
  await expect
    .poll(() =>
      page.locator('body').evaluate((element) => getComputedStyle(element).backgroundColor),
    )
    .not.toBe(initialBackground);

  await page.reload();
  await expect(root).toHaveAttribute('data-theme', toggledTheme);

  const toggle = page.getByRole('button', {
    name: toggledTheme === 'dark' ? '切换到浅色主题' : '切换到深色主题',
  });
  await toggle.focus();
  await page.keyboard.press('Enter');
  await expect(root).toHaveAttribute('data-theme', initialTheme);
});

test('mobile visitor can open, close, and navigate with the responsive menu', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('./');

  const menuButton = page.getByRole('button', { name: '打开导航菜单' });
  const navigation = page.getByRole('navigation', { name: '主导航' });

  await expect(menuButton).toBeVisible();
  await expect(menuButton).toHaveAttribute('aria-expanded', 'false');
  await expect(navigation).toBeHidden();

  await menuButton.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: '关闭导航菜单' })).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  await expect(navigation).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(navigation).toBeHidden();
  await expect(page.getByRole('button', { name: '打开导航菜单' })).toBeFocused();

  await page.getByRole('button', { name: '打开导航菜单' }).click();
  await navigation.getByRole('link', { name: '关于本站' }).click();

  expect(new URL(page.url()).pathname).toBe(`${BASE_PATH}/about/`);
  await expect(page.getByRole('heading', { level: 1, name: '关于本站' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: '主导航' })).toBeHidden();
});
