import { expect, test, type Locator, type Page } from '@playwright/test';
import type { LearningResourceData } from '../src/content/schemas.ts';
import { BASE_PATH } from '../site.config.mjs';
import { searchCorpusContent } from './fixtures/search-corpus-fixture.ts';
import { withSearchFixtureSite } from './helpers/search-fixture-site.ts';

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

async function resourceUrls(region: Locator) {
  return region.getByRole('heading', { level: 3 }).getByRole('link')
    .evaluateAll((links) => links.map((link) => link.getAttribute('href')).sort());
}

async function expectTitles(page: Page, ...titles: string[]) {
  expect((await visibleResourceTitles(page)).sort()).toEqual(titles.sort());
}

async function expectFilteredResources(page: Page, total: number, ...labels: (string | RegExp)[]) {
  const articles = await resourceLibrary(page).getByRole('article').all();
  expect(articles.length).toBeGreaterThan(0);
  for (const article of articles) {
    for (const label of labels) {
      await expect(article.getByText(label, { exact: true })).toBeVisible();
    }
  }
  await expect(page.getByRole('status')).toHaveText(`显示 ${articles.length} / ${total} 个学习资源`);
}

async function clearAndCheckAll(page: Page, initialTitles: string[]) {
  const clear = page.getByRole('button', { name: '清除筛选' });
  await clear.click();
  expect(await visibleResourceTitles(page)).toEqual(initialTitles);
  await expect(page.getByRole('status')).toHaveText(`显示全部 ${initialTitles.length} 个学习资源`);
  await expect(page.getByRole('checkbox', { checked: true })).toHaveCount(0);
  await expect(clear).toBeDisabled();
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
  await expectFilteredResources(page, initialTitles.length, '技术书籍');
  const externalLink = library.locator('#resource-java-concurrency-in-practice').getByRole('link', {
    name: '打开外部资源：Java Concurrency in Practice', exact: true,
  });
  await expect(externalLink).toHaveAttribute('href', 'https://jcip.net/');
  await expect(externalLink).toHaveAttribute('target', '_blank');

  await resourceFilterCheckbox(page, '资源类型', '在线教程').check();
  await expectFilteredResources(page, initialTitles.length, /^(技术书籍|在线教程)$/);
  await expect(externalLink).toBeVisible();
  await expect(library.locator('#resource-liaoxuefeng-java')).toBeVisible();
  await clearAndCheckAll(page, initialTitles);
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
  await withSearchFixtureSite(content, async (site) => {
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
    await backend.check();
    await expectTitles(page, direct, shared);
    await topic.check();
    await expectTitles(page, direct, shared, stage, module);
    await backend.uncheck();
    await expectTitles(page, shared, stage, module);
    await resourceFilterCheckbox(page, '资源类型', '官方文档').check();
    await expectTitles(page, stage, module);
    await page.getByRole('button', { name: '清除筛选' }).click();
    await resourceFilterCheckbox(page, '关联方向', '移动端开发').check();
    await expectTitles(page, '移动应用开发指南');
  });
});

test('fixed resources cover type, language and tag unions, intersections and empty results', async ({ page }) => {
  const samples: LearningResourceData[] = [
    { id: 'resource:one', title: '基础教程', type: '在线教程', language: '中文', tags: ['Java'],
      targets: ['point:career-specialist'], url: 'https://example.com/one', summary: '中文基础教程' },
    { id: 'resource:two', title: '进阶教程', type: '在线教程', language: '中文', tags: ['Java'],
      targets: ['path:career-track'], url: 'https://example.com/two', summary: '中文进阶教程' },
    { id: 'resource:english', title: '英文教程', type: '在线教程', language: '英文', tags: ['Java'],
      targets: ['path:career-track'], url: 'https://example.com/en', summary: '英文基础教程' },
    { id: 'resource:unlabeled', title: '接口实践', type: '在线教程', tags: ['REST'],
      targets: ['path:career-track'], url: 'https://example.com/rest', summary: '接口教程' },
    { id: 'resource:book', title: '基础读本', type: '技术书籍', language: '中文', tags: ['Java'],
      targets: ['path:career-track'], url: 'https://example.com/book', summary: '中文书籍' },
    { id: 'resource:other-book', title: '进阶读本', type: '技术书籍', language: '英文', tags: ['REST'],
      targets: ['path:career-track'], url: 'https://example.com/other-book', summary: '英文书籍' },
    { id: 'resource:topic', title: '专题教程', type: '在线教程', language: '中文', tags: ['Java'],
      targets: ['path:topic-track'], url: 'https://example.com/topic', summary: '其他学习路径' },
  ];
  await withSearchFixtureSite({ ...searchCorpusContent, resources: samples }, async (site) => {
    await page.goto(site.baseUrl + 'resources/');
    const initial = await visibleResourceTitles(page);
    await expectTitles(page, ...samples.map((sample) => sample.title));
    const books = resourceFilterCheckbox(page, '资源类型', '技术书籍');
    await books.check();
    await expectTitles(page, '基础读本', '进阶读本');
    await resourceFilterCheckbox(page, '关联方向', '后端职业方向').check();
    await resourceFilterCheckbox(page, '资源类型', '在线教程').check();
    await expectTitles(page, '基础读本', '进阶读本', '基础教程', '进阶教程', '英文教程', '接口实践');
    await books.uncheck();
    await resourceFilterCheckbox(page, '语言', '中文').check();
    await expectTitles(page, '基础教程', '进阶教程');
    const unlabeled = resourceFilterCheckbox(page, '语言', '未标注');
    await unlabeled.check();
    await expectTitles(page, '基础教程', '进阶教程', '接口实践');
    const java = resourceFilterCheckbox(page, '标签', '#Java');
    await java.check();
    await expectTitles(page, '基础教程', '进阶教程');
    await resourceFilterCheckbox(page, '标签', '#REST').check();
    await expectTitles(page, '基础教程', '进阶教程', '接口实践');
    await java.uncheck();
    await expectTitles(page, '接口实践');
    await unlabeled.uncheck();
    await expect(page.getByRole('status')).toContainText('没有找到匹配的学习资源');
    await expect(resourceLibrary(page).getByRole('article')).toHaveCount(0);
    await clearAndCheckAll(page, initial);
  });
});

test('language and tag choices narrow a path and type while retaining the resource anchor', async ({ page }) => {
  await page.goto('./careers/java-backend/');
  const backendUrls = await resourceUrls(page.getByRole('region', { name: /^学习路径(直接关联资源|汇总学习资源)$/ }));
  await page.goto('./resources/#resource-liaoxuefeng-java');
  const initial = await visibleResourceTitles(page);
  const tutorial = '廖雪峰 Java 教程';
  await resourceFilterCheckbox(page, '关联方向', 'Java 后端开发').check();
  expect(await resourceUrls(resourceLibrary(page))).toEqual(backendUrls);
  await resourceFilterCheckbox(page, '资源类型', '在线教程').check();
  await resourceFilterCheckbox(page, '语言', '中文').check();
  await expectFilteredResources(page, initial.length, '在线教程', '中文');
  await resourceFilterCheckbox(page, '标签', '#Java').check();
  await expectFilteredResources(page, initial.length, '在线教程', '中文', '#Java');
  await expect(page.locator(':target').getByRole('link', { name: tutorial, exact: true })).toHaveAttribute(
    'href', 'https://www.liaoxuefeng.com/wiki/1252599548343744',
  );
  expect(new URL(page.url()).pathname).toBe(BASE_PATH + '/resources/');
  await expect(page.locator(':target')).toContainText(tutorial);
  await clearAndCheckAll(page, initial);
  await expect(page.locator(':target')).toBeVisible();
});

test('mobile keyboard users can select, clear and return to the first filter', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('./resources/');
  const initial = await visibleResourceTitles(page);
  const first = resourceFilterCheckbox(page, '资源类型', '官方文档');
  await page.getByRole('navigation', { name: '面包屑' }).getByRole('link', { name: '首页' }).focus();
  await page.keyboard.press('Tab');
  await expect(first).toBeFocused();
  await page.keyboard.press('Space');
  await expect(first).toBeChecked();
  await expect(resourceLibrary(page).locator('#resource-oracle-java-tutorial')).toBeVisible();
  await expect(resourceLibrary(page).locator('#resource-liaoxuefeng-java')).toBeHidden();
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
  await expectFilteredResources(page, initial.length, '#OpenTelemetry');
  expect(await visibleResourceTitles(page)).toContain('OpenTelemetry Documentation');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
