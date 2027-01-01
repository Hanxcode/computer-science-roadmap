import { expect, test, type Page } from '@playwright/test';
import { BASE_PATH } from '../site.config.mjs';

interface SearchHit {
  title: string;
  type: string;
  snippet: string;
  href: string;
}

async function search(page: Page, query: string): Promise<SearchHit[]> {
  await page.goto('./search/');
  const input = page.getByRole('searchbox', { name: '搜索全站内容' });
  await input.fill(query);
  await page.getByRole('button', { name: '搜索', exact: true }).click();

  const results = page.getByRole('region', { name: '搜索结果' });
  await expect(results.getByRole('status')).not.toContainText('正在加载', { timeout: 15_000 });
  await expect(results.getByRole('status')).toContainText(/共 \d+ 条结果|没有找到匹配结果/);

  return results.getByRole('listitem').evaluateAll((items) =>
    items.map((item) => ({
      title: item.querySelector('h2 a')?.textContent?.trim() ?? '',
      type: item.querySelector('[data-search-type]')?.textContent?.trim() ?? '',
      snippet: item.querySelector('[data-search-snippet]')?.textContent?.trim() ?? '',
      href: item.querySelector('h2 a')?.getAttribute('href') ?? '',
    })),
  );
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

  const moduleHit = hitsByQuery.get('Java 语法与核心类库')?.find((hit) => hit.type === '知识模块');
  expect(moduleHit?.href).toContain('#module-java-programming-basics');

  const resourceHit = hitsByQuery.get('廖雪峰')?.find((hit) => hit.title.includes('廖雪峰'));
  expect(resourceHit?.href).toBe(`${BASE_PATH}/resources/#resource-liaoxuefeng-java`);
});

test('title matches rank ahead of matches that only occur in the body', async ({ page }) => {
  const mysqlHits = await search(page, 'MySQL 索引');
  expect(mysqlHits[0]?.title).toContain('MySQL');
  expect(mysqlHits[0]?.title).toContain('索引');
  expect(mysqlHits[0]?.type).toBe('知识点');

  const concurrencyHits = await search(page, '并发');
  const bodyOnlyRank = concurrencyHits.findIndex((hit) => hit.title === '集合与泛型');
  const titleRank = concurrencyHits.findIndex((hit) => hit.title.includes('并发'));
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
  const liaoxuefeng = resourceHits.find((hit) => hit.title.includes('廖雪峰'));
  expect(liaoxuefeng?.type).toBe('学习资源');
  expect(liaoxuefeng?.href).toBe(`${BASE_PATH}/resources/#resource-liaoxuefeng-java`);

  const pathHits = await search(page, 'Java 后端开发');
  expect(pathHits[0]?.title).toBe('Java 后端开发');
  expect(pathHits[0]?.type).toBe('学习路径');
  expect(pathHits[0]?.href).toBe(`${BASE_PATH}/careers/java-backend/`);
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
  page,
}) => {
  const externalRequests: string[] = [];
  page.on('request', (request) => {
    const origin = new URL(request.url()).origin;
    if (origin !== 'http://127.0.0.1:4321' && origin !== 'data:') {
      externalRequests.push(request.url());
    }
  });

  await page.goto('./search/?q=MySQL%20索引');
  const results = page.getByRole('region', { name: '搜索结果' });
  await expect(results.getByRole('status')).toContainText(/共 \d+ 条结果/, { timeout: 15_000 });
  expect(results.getByRole('listitem').first().getByRole('link')).toContainText('MySQL');
  expect(externalRequests).toEqual([]);

  await page.getByRole('searchbox', { name: '搜索全站内容' }).fill('廖雪峰');
  await page.getByRole('button', { name: '搜索', exact: true }).click();
  await expect(results.getByRole('listitem').first().getByRole('link')).toContainText('廖雪峰');
  expect(new URL(page.url()).searchParams.get('q')).toBe('廖雪峰');
  expect(externalRequests).toEqual([]);
});
