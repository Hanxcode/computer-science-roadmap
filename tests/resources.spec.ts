import { expect, test, type Page } from '@playwright/test';
import { BASE_PATH } from '../site.config.mjs';
import { searchCorpusContent, searchCorpusPointBodies } from './fixtures/search-corpus-fixture.ts';
import { createSearchFixtureSite } from './helpers/search-fixture-site.ts';

function resourceFilterCheckbox(page: Page, group: string, option: string) {
  return page
    .getByRole('group', { name: group })
    .getByRole('checkbox', { name: option, exact: true });
}

function resourceLibrary(page: Page) {
  return page.getByRole('region', { name: '学习资源列表' });
}

async function visibleResourceTitles(page: Page): Promise<string[]> {
  return resourceLibrary(page).getByRole('article').getByRole('heading').allTextContents();
}

test('resource library filters by resource type and clear restores every resource', async ({
  page,
}) => {
  await page.goto('./resources/');
  expect(new URL(page.url()).pathname).toBe(`${BASE_PATH}/resources/`);

  const library = resourceLibrary(page);
  const clearFilters = page.getByRole('button', { name: '清除筛选' });
  const initialTitles = await visibleResourceTitles(page);
  expect(initialTitles.length).toBeGreaterThanOrEqual(18);
  await expect(clearFilters).toBeDisabled();

  await resourceFilterCheckbox(page, '资源类型', '技术书籍').check();
  await expect(library.getByRole('article')).toHaveCount(1);
  await expect(library.getByRole('article')).toContainText('技术书籍');
  await expect(library.getByRole('article').getByRole('heading')).toHaveText(
    'Java Concurrency in Practice',
  );
  await expect(page.getByRole('status')).toHaveText(
    `显示 1 / ${initialTitles.length} 个学习资源`,
  );

  const externalLink = library.getByRole('link', {
    name: '打开外部资源：Java Concurrency in Practice',
  });
  await expect(externalLink).toHaveAttribute('href', 'https://jcip.net/');
  await expect(externalLink).toHaveAttribute('target', '_blank');

  await resourceFilterCheckbox(page, '资源类型', '在线教程').check();
  expect((await visibleResourceTitles(page)).sort()).toEqual([
    'Building a RESTful Web Service', 'Java Concurrency in Practice', '廖雪峰 Java 教程',
  ]);

  await clearFilters.click();
  expect(await visibleResourceTitles(page)).toEqual(initialTitles);
  await expect(clearFilters).toBeDisabled();
});

test('directions distinguish individual paths, including shared points and indirect targets', async ({
  page,
}) => {
  const content = {
    ...searchCorpusContent,
    paths: [
      ...searchCorpusContent.paths,
      {
        id: 'path:mobile',
        slug: 'mobile',
        kind: 'career' as const,
        title: '移动端开发',
        summary: '移动应用开发学习路径',
        order: 3,
      },
    ],
    resources: [
      ...searchCorpusContent.resources.map((resource) =>
        resource.id === 'resource:via-career-path' ? { ...resource, id: 'resource:filters' } : resource,
      ),
      {
        id: 'resource:results',
        title: '移动应用开发指南',
        type: '官方文档' as const,
        url: 'https://example.com/mobile',
        summary: '移动应用开发入门',
        tags: ['移动应用'],
        targets: ['path:mobile'],
      },
    ],
  };
  const site = await createSearchFixtureSite(content, searchCorpusPointBodies);

  try {
    await page.goto(site.baseUrl + 'resources/#resource-filters');
    const target = resourceLibrary(page).getByRole('article').and(page.locator(':target'));
    await expect(target).toContainText('直接关联路径的资源');
    await page.goto(site.baseUrl + 'resources/#resource-results');
    await expect(target).toContainText('移动应用开发指南');
    const backend = resourceFilterCheckbox(page, '关联方向', '后端职业方向');
    const topic = resourceFilterCheckbox(page, '关联方向', '前端技术专题');
    const shared = '间接关联复用知识点的资源';
    const direct = '直接关联路径的资源';
    const stage = '关联阶段的资源';
    const module = '关联模块的资源';
    const expectTitles = async (...titles: string[]) => {
      expect((await visibleResourceTitles(page)).sort()).toEqual(titles.sort());
    };
    await backend.check();
    await expectTitles(direct, shared);
    await topic.check();
    await expectTitles(direct, shared, stage, module);
    await backend.uncheck();
    await expectTitles(shared, stage, module);
    await resourceFilterCheckbox(page, '资源类型', '官方文档').check();
    await expectTitles(stage, module);
    await page.getByRole('button', { name: '清除筛选' }).click();
    await resourceFilterCheckbox(page, '关联方向', '移动端开发').check();
    await expectTitles('移动应用开发指南');
  } finally {
    await site.close();
  }
});

test('language and tag choices narrow a path and type, with recoverable empty results', async ({
  page,
}) => {
  await page.goto('./resources/#resource-liaoxuefeng-java');
  const library = resourceLibrary(page);
  const status = page.getByRole('status');
  const tutorial = '廖雪峰 Java 教程';
  const guide = 'Building a RESTful Web Service';
  await resourceFilterCheckbox(page, '关联方向', 'Java 后端开发').check();
  await resourceFilterCheckbox(page, '资源类型', '在线教程').check();
  await resourceFilterCheckbox(page, '语言', '中文').check();
  expect(await visibleResourceTitles(page)).toEqual([tutorial]);
  await resourceFilterCheckbox(page, '语言', '未标注').check();
  expect((await visibleResourceTitles(page)).sort()).toEqual([guide, tutorial]);

  const java = resourceFilterCheckbox(page, '标签', '#Java');
  await java.check();
  expect(await visibleResourceTitles(page)).toEqual([tutorial]);
  await expect(library.getByRole('link', { name: tutorial, exact: true })).toHaveAttribute(
    'href', 'https://www.liaoxuefeng.com/wiki/1252599548343744',
  );
  expect(new URL(page.url()).pathname).toBe(BASE_PATH + '/resources/');
  await expect(page.locator(':target')).toContainText(tutorial);
  await resourceFilterCheckbox(page, '标签', '#REST').check();
  expect((await visibleResourceTitles(page)).sort()).toEqual([guide, tutorial]);
  await java.uncheck();
  expect(await visibleResourceTitles(page)).toEqual([guide]);
  await resourceFilterCheckbox(page, '语言', '未标注').uncheck();
  await expect(status).toContainText('没有找到匹配的学习资源');
  await expect(library.getByRole('article')).toHaveCount(0);
  await page.getByRole('button', { name: '清除筛选' }).click();
  await expect(page.getByRole('checkbox', { checked: true })).toHaveCount(0);
  await expect(page.locator(':target')).toBeVisible();
  await expect(library.getByRole('heading', { name: guide })).toBeVisible();
});

test('mobile keyboard users can select, clear and return to the first filter', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('./resources/');
  const first = resourceFilterCheckbox(page, '资源类型', '官方文档');
  await page.getByRole('navigation', { name: '面包屑' }).getByRole('link', { name: '首页' }).focus();
  await page.keyboard.press('Tab');
  await expect(first).toBeFocused();
  await page.keyboard.press('Space');
  await expect(first).toBeChecked();
  await expect(resourceLibrary(page).getByRole('heading', { name: 'The Java Tutorials' })).toBeVisible();
  await expect(resourceLibrary(page).getByRole('heading', { name: '廖雪峰 Java 教程' })).toHaveCount(0);
  await page.keyboard.press('Shift+Tab');
  await expect(page.getByRole('button', { name: '清除筛选' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(first).toBeFocused();
  await expect(first).not.toBeChecked();
  const skip = page.getByRole('link', { name: '跳到筛选结果' });
  await skip.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('region', { name: '学习资源库', exact: true })).toBeFocused();
  await resourceFilterCheckbox(page, '标签', '#OpenTelemetry').check();
  expect(await visibleResourceTitles(page)).toEqual(['OpenTelemetry Documentation']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
