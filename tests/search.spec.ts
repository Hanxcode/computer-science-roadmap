import { expect, test, type Page } from '@playwright/test';
import { BASE_PATH } from '../site.config.mjs';
import {
  searchCorpusContent,
  searchCorpusPointBodies,
} from './fixtures/search-corpus-fixture.ts';
import { createSearchFixtureSite } from './helpers/search-fixture-site.ts';

interface SearchHit {
  title: string;
  type: string;
  snippet: string;
  href: string;
}

async function readHits(page: Page): Promise<SearchHit[]> {
  return page.getByRole('region', { name: '搜索结果' }).getByRole('listitem').evaluateAll((items) =>
    items.map((item) => ({
      title: item.querySelector('h2 a')?.textContent?.trim() ?? '',
      type: item.querySelector('[data-search-type]')?.textContent?.trim() ?? '',
      snippet: item.querySelector('[data-search-snippet]')?.textContent?.trim() ?? '',
      href: item.querySelector('h2 a')?.getAttribute('href') ?? '',
    })),
  );
}

async function search(page: Page, query: string): Promise<SearchHit[]> {
  await page.goto('./search/');
  const input = page.getByRole('searchbox', { name: '搜索全站内容' });
  await input.fill(query);
  await page.getByRole('button', { name: '搜索', exact: true }).click();

  const results = page.getByRole('region', { name: '搜索结果' });
  await expect(results.getByRole('status')).not.toContainText('正在加载', { timeout: 15_000 });
  await expect(results.getByRole('status')).toContainText(/共 \d+ 条结果|没有找到匹配结果/);

  return readHits(page);
}

async function assertResolvedTarget(page: Page, href: string) {
  expect(href.startsWith(`${BASE_PATH}/`)).toBe(true);
  const url = new URL(href, new URL(page.url()).origin);
  const response = await page.request.get(`${url.origin}${url.pathname}`);
  expect(response.status()).toBe(200);

  if (url.hash) {
    const targetId = decodeURIComponent(url.hash.slice(1));
    const html = await response.text();
    expect(html).toContain(`id="${targetId}"`);
  }
}

function filterCheckbox(page: Page, group: string, option: string) {
  return page
    .getByRole('group', { name: group })
    .getByRole('checkbox', { name: option, exact: true });
}

test('visitor searches all five published entity types with visible type, snippet, and subpath links', async ({
  page,
}) => {
  const queries = ['Java 后端开发', 'Java 基础与面向对象', 'Java 语法与核心类库', 'MySQL 索引', '廖雪峰'];
  const hitsByQuery = new Map<string, SearchHit[]>();

  for (const query of queries) {
    const hits = await search(page, query);
    expect(hits.length).toBeGreaterThan(0);
    hitsByQuery.set(query, hits);
    for (const hit of hits) {
      expect(hit.title.length).toBeGreaterThan(0);
      expect(hit.snippet.length).toBeGreaterThan(0);
      expect(hit.href.startsWith(`${BASE_PATH}/`)).toBe(true);
      await assertResolvedTarget(page, hit.href);
    }
  }

  const allHits = [...hitsByQuery.values()].flat();
  for (const type of ['学习路径', '学习阶段', '知识模块', '知识点', '学习资源']) {
    expect(allHits.some((hit) => hit.type === type)).toBe(true);
  }

  const moduleHit = hitsByQuery.get('Java 语法与核心类库')?.find(
    (hit) => hit.title === 'Java 语法与核心类库' && hit.type === '知识模块',
  );
  expect(moduleHit?.href).toContain('#module-java-programming-basics');

  const resourceHit = hitsByQuery.get('廖雪峰')?.find((hit) => hit.title === '廖雪峰 Java 教程');
  expect(resourceHit?.href).toBe(`${BASE_PATH}/resources/#resource-liaoxuefeng-java`);
});

test('title matches rank ahead of matches that only occur in the body', async ({ page }) => {
  const mysqlHits = await search(page, 'MySQL 索引');
  expect(mysqlHits).toContainEqual(expect.objectContaining({
    title: 'MySQL 索引与查询优化', type: '知识点', href: `${BASE_PATH}/knowledge/mysql-indexes/`,
  }));

  const concurrencyHits = await search(page, '并发');
  const bodyOnlyRank = concurrencyHits.findIndex((hit) => hit.title === '集合与泛型');
  const titleRank = concurrencyHits.findIndex((hit) => hit.title === 'Java 并发与线程池');
  expect(bodyOnlyRank).toBeGreaterThan(0);
  expect(titleRank).toBeGreaterThanOrEqual(0);
  expect(bodyOnlyRank).toBeGreaterThan(titleRank);
});

test('Chinese queries surface expected snippets and canonical targets', async ({ page }) => {
  const indexHits = await search(page, '联合索引');
  const mysqlIndexes = indexHits.find((hit) => hit.title === 'MySQL 索引与查询优化');
  expect(mysqlIndexes?.snippet).toContain('联合索引');
  expect(mysqlIndexes?.href).toBe(`${BASE_PATH}/knowledge/mysql-indexes/`);

  const resourceHits = await search(page, '廖雪峰');
  const liaoxuefeng = resourceHits.find((hit) => hit.title === '廖雪峰 Java 教程');
  expect(liaoxuefeng?.type).toBe('学习资源');
  expect(liaoxuefeng?.href).toBe(`${BASE_PATH}/resources/#resource-liaoxuefeng-java`);

  const pathHits = await search(page, 'Java 后端开发');
  expect(pathHits).toContainEqual(expect.objectContaining({
    title: 'Java 后端开发', type: '学习路径', href: `${BASE_PATH}/careers/java-backend/`,
  }));
});

test('module results resolve to stable anchors on stage or path pages', async ({ page }) => {
  const hits = await search(page, '构建、测试与持续交付');
  const moduleHit = hits.find((hit) => hit.title === '构建、测试与持续交付');
  expect(moduleHit?.type).toBe('知识模块');
  expect(moduleHit?.href).toMatch(
    new RegExp(`^${BASE_PATH}/careers/java-backend/(?:stages/[^/]+/)?#module-build-test-delivery$`),
  );
  await assertResolvedTarget(page, moduleHit!.href);
});

test('search covers summaries, tags, and resource types without indexing IDs or external URLs', async ({
  page,
}) => {
  const stageHits = await search(page, '独立实现');
  expect(stageHits.some((hit) => hit.title === 'Web 服务与数据访问' && hit.type === '学习阶段')).toBe(
    true,
  );

  const tagHits = await search(page, '依赖管理');
  expect(
    tagHits.some(
      (hit) => hit.title === 'Apache Maven POM Introduction' && hit.type === '学习资源',
    ),
  ).toBe(true);

  const resourceTypeHits = await search(page, '技术书籍');
  expect(
    resourceTypeHits.some(
      (hit) => hit.title === 'Java Concurrency in Practice' && hit.type === '学习资源',
    ),
  ).toBe(true);

  const summaryHits = await search(page, '动态 SQL');
  expect(summaryHits.some((hit) => hit.title === 'MyBatis 3 Documentation')).toBe(true);

  const idHits = await search(page, 'point:oop-design');
  expect(idHits.some((hit) => hit.title === '面向对象与接口设计')).toBe(false);

  const urlHits = await search(page, 'https://www.liaoxuefeng.com/wiki/1252599548343744');
  expect(urlHits.some((hit) => hit.title === '廖雪峰 Java 教程')).toBe(false);
});

test('search runs in the browser without online API calls and preserves the query in the URL', async ({
  page, baseURL,
}) => {
  const siteOrigin = new URL(baseURL!).origin;
  const externalRequests: string[] = [];
  page.on('request', (request) => {
    const origin = new URL(request.url()).origin;
    if (origin !== siteOrigin && origin !== 'data:') {
      externalRequests.push(request.url());
    }
  });

  await page.goto('./search/?q=MySQL%20索引');
  const results = page.getByRole('region', { name: '搜索结果' });
  await expect(results.getByRole('status')).toContainText(/共 \d+ 条结果/, { timeout: 15_000 });
  await expect(results.getByRole('link', { name: 'MySQL 索引与查询优化', exact: true })).toBeVisible();
  expect(externalRequests).toEqual([]);

  await page.getByRole('searchbox', { name: '搜索全站内容' }).fill('廖雪峰');
  await page.getByRole('button', { name: '搜索', exact: true }).click();
  await expect(results.getByRole('link', { name: '廖雪峰 Java 教程', exact: true })).toBeVisible();
  expect(new URL(page.url()).searchParams.get('q')).toBe('廖雪峰');
  expect(externalRequests).toEqual([]);
});

test('content type and difficulty filters use OR within a group and AND across groups', async ({
  page,
}) => {
  const unfilteredHits = await search(page, 'Java');
  const clearFilters = page.getByRole('button', { name: '清除筛选' });
  const results = page.getByRole('region', { name: '搜索结果' });
  const knowledgeType = filterCheckbox(page, '内容类型', '知识点');
  const resourceType = filterCheckbox(page, '内容类型', '学习资源');
  const entryDifficulty = filterCheckbox(page, '难度（仅知识点）', '入门');

  await expect(clearFilters).toBeDisabled();
  await knowledgeType.check();
  await expect
    .poll(async () => (await readHits(page)).every((hit) => hit.type === '知识点'))
    .toBe(true);

  const knowledgeHits = await readHits(page);
  expect(knowledgeHits.length).toBeGreaterThan(0);
  const initialPoints = unfilteredHits.filter((hit) => hit.type === '知识点');
  expect(knowledgeHits).toEqual(expect.arrayContaining(initialPoints));
  expect(knowledgeHits.every((hit) => hit.snippet.length > 0)).toBe(true);

  await entryDifficulty.check();
  await expect
    .poll(async () => (await readHits(page)).some((hit) => hit.title === 'Java 语言基础'))
    .toBe(true);
  const combinedHits = await readHits(page);
  expect(combinedHits.every((hit) => hit.type === '知识点')).toBe(true);
  expect(combinedHits.some((hit) => hit.title === 'Java 并发与线程池')).toBe(false);
  for (const hit of combinedHits) {
    expect(hit.snippet.length).toBeGreaterThan(0);
    await assertResolvedTarget(page, hit.href);
  }

  await resourceType.check();
  await expect
    .poll(async () => (await readHits(page)).map((hit) => hit.title))
    .toEqual(combinedHits.map((hit) => hit.title));

  await knowledgeType.uncheck();
  await expect(results.getByRole('status')).toHaveText('没有找到匹配结果');
  await expect(results.getByRole('listitem')).toHaveCount(0);

  await clearFilters.click();
  await expect
    .poll(async () => (await readHits(page)).map((hit) => hit.title))
    .toEqual(unfilteredHits.map((hit) => hit.title));
  await expect(clearFilters).toBeDisabled();
});

test('resource filters inherit path types through knowledge-point associations and keep anchors', async ({
  page,
}) => {
  const unfilteredHits = await search(page, '廖雪峰');
  const href = `${BASE_PATH}/resources/#resource-liaoxuefeng-java`;
  const tutorial = unfilteredHits.find((hit) => hit.href === href);
  expect(tutorial).toMatchObject({ title: '廖雪峰 Java 教程', type: '学习资源' });
  expect(tutorial?.snippet.length).toBeGreaterThan(0);

  await filterCheckbox(page, '路径类型', '职业方向').check();
  expect((await readHits(page)).map((hit) => hit.href)).toContain(href);
  await filterCheckbox(page, '内容类型', '学习资源').check();
  const resourceHits = await readHits(page);
  expect(resourceHits.map((hit) => hit.href)).toContain(href);
  expect(resourceHits.every((hit) => hit.type === '学习资源')).toBe(true);
  await assertResolvedTarget(page, href);

  await page.getByRole('button', { name: '清除筛选' }).click();
  await expect.poll(() => readHits(page)).toEqual(unfilteredHits);
});

test('browser filters reused points and indirectly associated resources across path types', async ({
  page,
}) => {
  const fixtureSite = await createSearchFixtureSite(
    searchCorpusContent,
    searchCorpusPointBodies,
  );
  try {
    await page.goto(`${fixtureSite.baseUrl}search/?q=学习`);

    const results = page.getByRole('region', { name: '搜索结果' });
    await expect(results.getByRole('status')).toContainText(/共 \d+ 条结果/, {
      timeout: 15_000,
    });
    const initialHits = await readHits(page);
    const initialTitles = initialHits.map((hit) => hit.title).sort();
    const clearFilters = page.getByRole('button', { name: '清除筛选' });

    const careerPath = filterCheckbox(page, '路径类型', '职业方向');
    const topicPath = filterCheckbox(page, '路径类型', '技术专题');
    await careerPath.check();
    const careerHits = await readHits(page);
    const careerTitles = careerHits.map((hit) => hit.title);
    expect(careerTitles).toContain('后端职业方向');
    expect(careerTitles).toContain('复用知识点');
    expect(careerTitles).toContain('职业方向专属知识点');
    expect(careerTitles).toContain('直接关联路径的资源');
    expect(careerTitles).toContain('间接关联复用知识点的资源');
    expect(careerTitles).not.toContain('专题基础');
    expect(careerTitles).not.toContain('专题模块');
    expect(careerTitles).not.toContain('关联阶段的资源');
    expect(careerTitles).not.toContain('关联模块的资源');

    await topicPath.check();
    await expect
      .poll(async () =>
        (await readHits(page))
          .map((hit) => hit.title)
          .sort(),
      )
      .toEqual(initialTitles);

    await careerPath.uncheck();
    await expect
      .poll(async () => (await readHits(page)).some((hit) => hit.title === '专题基础'))
      .toBe(true);
    const topicHits = await readHits(page);
    const topicTitles = topicHits.map((hit) => hit.title);
    expect(topicTitles).toContain('前端技术专题');
    expect(topicTitles).toContain('专题基础');
    expect(topicTitles).toContain('专题模块');
    expect(topicTitles).toContain('复用知识点');
    expect(topicTitles).toContain('关联阶段的资源');
    expect(topicTitles).toContain('关联模块的资源');
    expect(topicTitles).toContain('间接关联复用知识点的资源');
    expect(topicTitles).not.toContain('职业方向专属知识点');
    expect(topicTitles).not.toContain('直接关联路径的资源');

    await clearFilters.click();
    await expect
      .poll(async () =>
        (await readHits(page))
          .map((hit) => hit.title)
          .sort(),
      )
      .toEqual(initialTitles);

    await filterCheckbox(page, '难度（仅知识点）', '入门').check();
    await filterCheckbox(page, '难度（仅知识点）', '进阶').check();
    await expect
      .poll(async () =>
        (await readHits(page))
          .map((hit) => hit.title)
          .sort(),
      )
      .toEqual(['职业方向专属知识点', '复用知识点'].sort());
    expect((await readHits(page)).every((hit) => hit.type === '知识点')).toBe(true);

    await clearFilters.click();
    await expect
      .poll(async () =>
        (await readHits(page))
          .map((hit) => hit.title)
          .sort(),
      )
      .toEqual(initialTitles);

    await topicPath.check();
    const knowledgeType = filterCheckbox(page, '内容类型', '知识点');
    const resourceType = filterCheckbox(page, '内容类型', '学习资源');
    await knowledgeType.check();
    await expect
      .poll(async () => (await readHits(page)).map((hit) => hit.title))
      .toEqual(['复用知识点']);

    await resourceType.check();
    const mixedHits = await readHits(page);
    expect(new Set(mixedHits.map((hit) => hit.type))).toEqual(
      new Set(['知识点', '学习资源']),
    );
    expect(mixedHits.some((hit) => hit.title === '间接关联复用知识点的资源')).toBe(true);

    const sharedPoint = mixedHits.find((hit) => hit.title === '复用知识点');
    expect(sharedPoint?.snippet).toContain('可复用的学习知识点，同时出现在职业方向与技术专题。');
    expect(sharedPoint?.href).toBe(`${BASE_PATH}/knowledge/shared/`);
    const indirectResource = mixedHits.find(
      (hit) => hit.title === '间接关联复用知识点的资源',
    );
    expect(indirectResource?.snippet).toContain(
      '关联复用学习知识点的资源，继承其出现过的全部路径类型。',
    );
    expect(indirectResource?.href).toBe(
      `${BASE_PATH}/resources/#resource-via-shared-point`,
    );

    await filterCheckbox(page, '难度（仅知识点）', '入门').check();
    await expect
      .poll(async () => (await readHits(page)).map((hit) => hit.title))
      .toEqual(['复用知识点']);

    await knowledgeType.uncheck();
    await expect(results.getByRole('status')).toHaveText('没有找到匹配结果');
    await expect(results.getByRole('listitem')).toHaveCount(0);

    await clearFilters.click();
    await expect
      .poll(async () => (await readHits(page)).map((hit) => hit.title))
      .toEqual(initialHits.map((hit) => hit.title));
  } finally {
    await fixtureSite.close();
  }
});

test('mobile keyboard visitor can filter without overflow and clear with usable focus', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 720 });
  const unfilteredHits = await search(page, 'Java');
  const hasHorizontalOverflow = () =>
    page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
  expect(await hasHorizontalOverflow()).toBe(false);

  const pathType = filterCheckbox(page, '内容类型', '学习路径');
  const clearFilters = page.getByRole('button', { name: '清除筛选' });
  await page.locator('#search-query').focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(pathType).toBeFocused();

  await page.keyboard.press('Space');
  await expect(pathType).toBeChecked();
  const paths = await readHits(page);
  expect(paths.every((hit) => hit.type === '学习路径')).toBe(true);
  expect(paths).toContainEqual(expect.objectContaining({
    title: 'Java 后端开发', href: `${BASE_PATH}/careers/java-backend/`,
  }));
  expect(await hasHorizontalOverflow()).toBe(false);

  await page.keyboard.press('Shift+Tab');
  await expect(clearFilters).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(pathType).not.toBeChecked();
  await expect(clearFilters).toBeDisabled();
  await expect
    .poll(async () => (await readHits(page)).map((hit) => hit.title))
    .toEqual(unfilteredHits.map((hit) => hit.title));
  expect(await hasHorizontalOverflow()).toBe(false);

  await page.keyboard.press('Tab');
  await expect(pathType).toBeFocused();
});
