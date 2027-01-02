import { expect, test, type Locator } from '@playwright/test';
import { BASE_PATH } from '../site.config.mjs';
import { searchCorpusContent } from './fixtures/search-corpus-fixture.ts';
import { withSearchFixtureSite } from './helpers/search-fixture-site.ts';

async function resourceLinks(region: Locator) {
  return region.getByRole('article').evaluateAll((cards) => cards.map((card) => {
    const title = card.querySelector('h3 a');
    const external = card.querySelector('a[aria-label]');
    return {
      title: title?.textContent?.trim(),
      url: title?.getAttribute('href'),
      external: external?.getAttribute('href'),
      type: card.querySelector('span')?.textContent?.trim(),
    };
  }));
}

test('homepage presents published learning paths and recommended resources from content', async ({
  page,
}) => {
  await page.goto('./');

  const main = page.getByRole('main');
  const primaryNavigation = page.getByRole('navigation', { name: '主导航' });

  await expect(primaryNavigation.getByRole('link', { name: '职业方向' })).toBeVisible();

  await expect(main.getByRole('link', { name: '查看 Java 后端开发学习路径', exact: true })).toHaveAttribute(
    'href',
    `${BASE_PATH}/careers/java-backend/`,
  );
  await expect(main.getByRole('link', { name: '查看全部职业方向' })).toHaveAttribute(
    'href',
    `${BASE_PATH}/careers/`,
  );

  const recommendations = main.getByRole('region', { name: '推荐学习资源列表' });
  await expect(recommendations.getByRole('article')).toHaveCount(4);
  const featured = await resourceLinks(recommendations);
  for (const resource of featured) {
    expect(resource.title).toBeTruthy();
    expect(resource.type).toBeTruthy();
    expect(resource.url).toMatch(/^https?:\/\//);
    expect(resource.external).toBe(resource.url);
  }
  await expect(main.getByRole('link', { name: '查看全部学习资源' })).toHaveAttribute(
    'href',
    `${BASE_PATH}/resources/`,
  );

  const cards = main.getByRole('article');
  expect(await cards.count()).toBeGreaterThan(0);
  for (let index = 0; index < (await cards.count()); index += 1) {
    await expect(cards.nth(index).getByRole('link').first()).toBeVisible();
  }
  await main.getByRole('link', { name: '查看全部学习资源' }).click();
  const library = await resourceLinks(page.getByRole('region', { name: '学习资源列表' }));
  expect(library).toEqual(expect.arrayContaining(featured));
});

test('visitor completes the core learning journey from the homepage using internal links', async ({
  page,
}) => {
  await page.goto('./');

  await page.getByRole('main').getByRole('link', { name: '查看 Java 后端开发学习路径', exact: true }).click();
  expect(new URL(page.url()).pathname).toBe(`${BASE_PATH}/careers/java-backend/`);
  await expect(page.getByRole('heading', { level: 1, name: 'Java 后端开发' })).toBeVisible();

  await page.getByRole('link', { name: '查看阶段：Java 基础与面向对象', exact: true }).click();
  expect(new URL(page.url()).pathname).toBe(
    `${BASE_PATH}/careers/java-backend/stages/foundations/`,
  );
  await expect(
    page.getByRole('heading', { level: 1, name: 'Java 基础与面向对象' }),
  ).toBeVisible();

  await page.getByRole('main').getByRole('link', { name: 'Java 语言基础', exact: true }).click();
  expect(new URL(page.url()).pathname).toBe(`${BASE_PATH}/knowledge/java-basics/`);
  await expect(page.getByRole('heading', { level: 1, name: 'Java 语言基础' })).toBeVisible();

  const resources = page.getByRole('region', { name: '学习资源', exact: true });
  const tutorial = resources.getByRole('article').filter({
    has: page.getByRole('heading', { name: 'The Java Tutorials', exact: true }),
  });
  await expect(tutorial).toBeVisible();
  const externalLink = tutorial.getByRole('link', {
    name: '打开外部资源：The Java Tutorials',
  });
  await expect(externalLink).toHaveAttribute('href', 'https://docs.oracle.com/javase/tutorial/');
  await expect(externalLink).toHaveAttribute('target', '_blank');
  await expect(externalLink).toHaveAttribute('rel', 'noopener noreferrer');

  const [resourcePage] = await Promise.all([
    page.context().waitForEvent('page'),
    externalLink.click(),
  ]);
  await expect.poll(() => resourcePage.url()).toBe('https://docs.oracle.com/javase/tutorial/');
  await resourcePage.close();
});

test('visitor navigates from the home page to the about page', async ({ page }) => {
  await page.goto('./');

  await expect(
    page.getByRole('heading', { level: 1, name: '计算机学习路径与资源导航' }),
  ).toBeVisible();

  await page.getByRole('link', { name: '关于本站' }).first().click();

  expect(new URL(page.url()).pathname).toBe(`${BASE_PATH}/about/`);
  await expect(page.getByRole('heading', { level: 1, name: '关于本站' })).toBeVisible();
});

test('visitor browses the career overview to a Java backend stage detail', async ({ page }) => {
  await page.goto('./');

  const primaryNavigation = page.getByRole('navigation', { name: '主导航' });
  await expect(
    page.getByRole('main').getByRole('link', { name: '查看 Java 后端开发学习路径', exact: true }),
  ).toBeVisible();

  await primaryNavigation.getByRole('link', { name: '职业方向' }).click();
  expect(new URL(page.url()).pathname).toBe(`${BASE_PATH}/careers/`);
  await expect(page.getByRole('heading', { level: 1, name: '职业方向' })).toBeVisible();

  await page.getByRole('link', { name: '查看 Java 后端开发学习路径', exact: true }).click();
  expect(new URL(page.url()).pathname).toBe(`${BASE_PATH}/careers/java-backend/`);
  await expect(page.getByRole('heading', { level: 1, name: 'Java 后端开发' })).toBeVisible();
  const stageCount = await page.getByRole('link', { name: /^查看阶段：/ }).count();
  const moduleCount = await page.getByRole('list', { name: /知识模块$/ }).locator(':scope > li').count();
  expect(stageCount).toBeGreaterThanOrEqual(3);
  expect(moduleCount).toBeGreaterThanOrEqual(6);
  await expect(page.getByText(`${stageCount} 个学习阶段`, { exact: true })).toBeVisible();
  await expect(page.getByText(`${moduleCount} 个知识模块`, { exact: true })).toBeVisible();
  const foundationModules = await page
    .getByRole('list', { name: 'Java 基础与面向对象的知识模块' })
    .locator(':scope > li > h4')
    .allInnerTexts();
  expect(foundationModules).toContain('Java 语法与核心类库');

  await page
    .getByRole('link', { name: '查看阶段：Java 基础与面向对象', exact: true })
    .click();
  expect(new URL(page.url()).pathname).toBe(
    `${BASE_PATH}/careers/java-backend/stages/foundations/`,
  );
  await expect(page.getByRole('heading', { level: 1, name: 'Java 基础与面向对象' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: '阶段目标' })).toBeVisible();
  const modules = page.getByRole('list', { name: '知识模块', exact: true }).locator(':scope > li > h3');
  await expect(modules).toHaveText(foundationModules);
});

test('only categories with published paths appear in navigation, homepage and routes', async ({ page }) => {
  const content = {
    ...searchCorpusContent,
    paths: [
      ...searchCorpusContent.paths,
      {
        id: 'path:empty', slug: 'empty', kind: 'fundamental' as const,
        title: '未发布的基础路径', summary: '尚未添加内容', order: 3,
      },
    ],
  };
  await withSearchFixtureSite(content, async (site) => {
    await page.goto(site.baseUrl);
    const navigation = page.getByRole('navigation', { name: '主导航' });
    const main = page.getByRole('main');
    await expect(navigation.getByRole('link', { name: '计算机基础' })).toHaveCount(0);
    await expect(main.getByRole('heading', { name: '计算机基础' })).toHaveCount(0);
    await expect(main.getByRole('link', { name: /计算机基础|未发布的基础路径/ })).toHaveCount(0);
    await expect(main.getByRole('heading', { name: '技术专题', exact: true })).toBeVisible();
    await expect(main.getByRole('link', { name: '查看全部技术专题' })).toHaveAttribute('href', `${BASE_PATH}/topics/`);
    await navigation.getByRole('link', { name: '技术专题' }).click();
    expect(page.url()).toBe(site.baseUrl + 'topics/');
    await expect(page.getByRole('link', { name: '查看 前端技术专题学习路径' })).toHaveAttribute(
      'href', `${BASE_PATH}/topics/topic-track/`,
    );
    const response = await page.goto(site.baseUrl + 'fundamentals/');
    expect(response?.status()).toBe(404);
  });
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

test('tablet visitor can collapse and reopen navigation without horizontal overflow', async ({
  page,
}) => {
  await page.setViewportSize({ width: 768, height: 900 });
  await page.goto('./');

  const overflows = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(overflows).toBe(false);

  const navigation = page.getByRole('navigation', { name: '主导航' });
  const menuButton = page.getByRole('button', { name: '关闭导航菜单' });
  await expect(menuButton).toHaveAttribute('aria-expanded', 'true');
  await expect(navigation).toBeVisible();

  await menuButton.click();
  await expect(page.getByRole('button', { name: '打开导航菜单' })).toBeFocused();
  await expect(navigation).toBeHidden();

  await page.getByRole('button', { name: '打开导航菜单' }).click();
  await expect(navigation).toBeVisible();
});

test('desktop visitor can close and reopen navigation with the keyboard', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('./');

  const navigation = page.getByRole('navigation', { name: '主导航' });
  const closeButton = page.getByRole('button', { name: '关闭导航菜单' });
  await closeButton.focus();
  await page.keyboard.press('Enter');

  const openButton = page.getByRole('button', { name: '打开导航菜单' });
  await expect(openButton).toBeFocused();
  await expect(openButton).toHaveAttribute('aria-expanded', 'false');
  await expect(navigation).toBeHidden();

  await page.keyboard.press('Space');
  await expect(page.getByRole('button', { name: '关闭导航菜单' })).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  await expect(navigation).toBeVisible();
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

  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: /^切换到.+主题$/ })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(navigation.getByRole('link', { name: '首页' })).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(navigation).toBeHidden();
  await expect(page.getByRole('button', { name: '打开导航菜单' })).toBeFocused();

  await page.getByRole('button', { name: '打开导航菜单' }).click();
  await navigation.getByRole('link', { name: '关于本站' }).click();

  expect(new URL(page.url()).pathname).toBe(`${BASE_PATH}/about/`);
  await expect(page.getByRole('heading', { level: 1, name: '关于本站' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: '主导航' })).toBeHidden();
});

test('interactive controls keep sufficient boundary contrast in both themes', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('./');

  const getControlBoundaryContrasts = () =>
    page.locator('header button').evaluateAll((buttons) => {
      const parseColor = (value: string) => {
        const channels = value.match(/[\d.]+/g)?.slice(0, 3).map(Number);
        if (!channels || channels.length !== 3) {
          throw new Error(`Could not parse color: ${value}`);
        }
        return channels;
      };
      const luminance = (color: number[]) => {
        const [red, green, blue] = color.map((channel) => {
          const normalized = channel / 255;
          return normalized <= 0.04045
            ? normalized / 12.92
            : ((normalized + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
      };
      const header = buttons[0]?.closest('header');
      if (!header) throw new Error('Expected controls inside the header');

      const headerColor = parseColor(getComputedStyle(header).backgroundColor);
      return buttons.map((button) => {
        const borderColor = parseColor(getComputedStyle(button).borderColor);
        const [lighter, darker] = [luminance(headerColor), luminance(borderColor)].sort(
          (left, right) => right - left,
        );
        return (lighter + 0.05) / (darker + 0.05);
      });
    });

  for (const contrast of await getControlBoundaryContrasts()) {
    expect(contrast).toBeGreaterThanOrEqual(3);
  }

  await page.getByRole('button', { name: /^切换到.+主题$/ }).click();
  for (const contrast of await getControlBoundaryContrasts()) {
    expect(contrast).toBeGreaterThanOrEqual(3);
  }
});

test('visitor opens a knowledge point from a stage and returns through path breadcrumbs', async ({
  page,
}) => {
  await page.goto('./careers/java-backend/');
  await expect(page.getByRole('heading', { level: 1, name: 'Java 后端开发' })).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Java 语言基础', exact: true }),
  ).toBeVisible();

  await page.getByRole('link', { name: '查看阶段：Java 基础与面向对象', exact: true }).click();
  expect(new URL(page.url()).pathname).toBe(
    `${BASE_PATH}/careers/java-backend/stages/foundations/`,
  );

  const stage = page.getByRole('main');
  const pointLink = stage.getByRole('link', { name: 'Java 语言基础', exact: true });
  await expect(pointLink).toBeVisible();
  await expect(pointLink).toHaveAttribute(
    'href',
    `${BASE_PATH}/knowledge/java-basics/?path=java-backend`,
  );
  await pointLink.click();

  expect(new URL(page.url()).pathname).toBe(`${BASE_PATH}/knowledge/java-basics/`);
  expect(new URL(page.url()).searchParams.get('path')).toBe('java-backend');
  await expect(page.getByRole('heading', { level: 1, name: 'Java 语言基础' })).toBeVisible();
  await expect(page.getByText('难度：入门')).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: '核心概念' })).toBeVisible();
  await expect(page.getByText(/Java 虚拟机/).first()).toBeVisible();

  const breadcrumbs = page.getByRole('navigation', { name: '面包屑' });
  await expect(breadcrumbs.getByRole('link', { name: 'Java 后端开发' })).toBeVisible();
  await expect(breadcrumbs.getByRole('link', { name: 'Java 基础与面向对象' })).toBeVisible();
  await expect(breadcrumbs.getByRole('link', { name: 'Java 语法与核心类库' })).toBeVisible();
  await expect(breadcrumbs.getByText('Java 语言基础')).toBeVisible();

  await expect(page.getByRole('heading', { level: 2, name: '前置知识点' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: '关联知识点' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: '学习路径上下文' })).toBeVisible();

  await breadcrumbs.getByRole('link', { name: 'Java 后端开发' }).click();
  expect(new URL(page.url()).pathname).toBe(`${BASE_PATH}/careers/java-backend/`);
  await expect(page.getByRole('heading', { level: 1, name: 'Java 后端开发' })).toBeVisible();
});

test('visitor sees prerequisite and derived related knowledge links', async ({ page }) => {
  await page.goto('./knowledge/collections-generics/');
  await expect(page.getByRole('heading', { level: 1, name: '集合与泛型' })).toBeVisible();
  await expect(page.getByText('难度：入门')).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: '核心概念' })).toBeVisible();

  const prerequisites = page.getByRole('region', { name: '前置知识点' });
  await expect(prerequisites.getByRole('link', { name: 'Java 语言基础' })).toBeVisible();
  await expect(
    prerequisites.getByRole('link', { name: 'Java 语言基础' }),
  ).toHaveAttribute('href', `${BASE_PATH}/knowledge/java-basics/`);

  const related = page.getByRole('region', { name: '关联知识点' });
  await expect(related.getByRole('link', { name: '异常处理' })).toBeVisible();
  await expect(related.getByRole('link', { name: '异常处理' })).toHaveAttribute(
    'href',
    `${BASE_PATH}/knowledge/exception-handling/`,
  );

  await related.getByRole('link', { name: '异常处理' }).click();
  expect(new URL(page.url()).pathname).toBe(`${BASE_PATH}/knowledge/exception-handling/`);
  await expect(page.getByRole('heading', { level: 1, name: '异常处理' })).toBeVisible();

  const reverseRelated = page.getByRole('region', { name: '关联知识点' });
  await expect(reverseRelated.getByRole('link', { name: '集合与泛型' })).toBeVisible();
  await expect(reverseRelated.getByRole('link', { name: '集合与泛型' })).toHaveAttribute(
    'href',
    `${BASE_PATH}/knowledge/collections-generics/`,
  );
});

test('all Java backend knowledge points are reachable from the path and render standalone pages', async ({
  page,
}) => {
  await page.goto('./careers/java-backend/');
  const knowledgeHrefs = await page
    .locator('main a[href*="/knowledge/"]')
    .evaluateAll((links) => links.map((link) => link.getAttribute('href') ?? ''));
  const knowledgePaths = [
    ...new Set(knowledgeHrefs.map((href) => new URL(href, 'http://127.0.0.1').pathname)),
  ];

  expect(knowledgePaths.length).toBeGreaterThanOrEqual(12);

  for (const knowledgePath of knowledgePaths) {
    expect(knowledgePath).toMatch(
      new RegExp(`^${BASE_PATH}/knowledge/[a-z0-9]+(?:-[a-z0-9]+)*/$`),
    );
    const response = await page.goto(knowledgePath);
    expect(response?.status()).toBe(200);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByText(/难度：(入门|进阶|高级)/)).toBeVisible();
    await expect(page.getByRole('navigation', { name: '面包屑' })).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: '前置知识点' })).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: '关联知识点' })).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: '学习路径上下文' })).toBeVisible();
    await expect(page.getByRole('region', { name: '学习资源', exact: true })).toBeVisible();
    await expect(
      page
        .getByRole('region', { name: '学习资源', exact: true })
        .locator('a[target="_blank"]')
        .first(),
    ).toBeVisible();
  }
});

test('visitor browses the MVP resource library with type, summary, tags, language, and external links', async ({
  page,
}) => {
  await page.goto('./');

  await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '学习资源' }).click();
  expect(new URL(page.url()).pathname).toBe(`${BASE_PATH}/resources/`);
  await expect(page.getByRole('heading', { level: 1, name: '学习资源' })).toBeVisible();

  const library = page.getByRole('region', { name: '学习资源列表' });
  expect(await library.getByRole('article').count()).toBeGreaterThanOrEqual(18);
  await expect(library.getByRole('textbox')).toHaveCount(0);
  await expect(library.getByRole('combobox')).toHaveCount(0);

  await expect(library.locator('#resource-liaoxuefeng-java')).toHaveCount(1);
  await expect(library.locator('#resource-oracle-java-tutorial')).toHaveCount(1);

  const oracleTutorial = library.locator('#resource-oracle-java-tutorial');
  await expect(oracleTutorial).toContainText('官方文档');
  await expect(oracleTutorial).toContainText('Oracle 官方 Java 教程');
  await expect(oracleTutorial).toContainText('Java');
  await expect(oracleTutorial).toContainText('英文');
  const externalLink = oracleTutorial.getByRole('link', {
    name: '打开外部资源：The Java Tutorials',
  });
  await expect(externalLink).toHaveAttribute('href', 'https://docs.oracle.com/javase/tutorial/');
  await expect(externalLink).toHaveAttribute('target', '_blank');
  await expect(externalLink).toHaveAttribute('rel', 'noopener noreferrer');
});

test('visitor reaches a real learning resource from a knowledge point', async ({ page }) => {
  await page.goto('./knowledge/mysql-indexes/');

  const resources = page.getByRole('region', { name: '学习资源', exact: true });
  await expect(resources.getByRole('heading', { level: 2, name: '学习资源' })).toBeVisible();
  const mysqlIndexesResource = resources.getByRole('article').filter({
    has: page.getByRole('heading', { name: 'MySQL 8.0 Reference Manual :: Indexes', exact: true }),
  });
  await expect(mysqlIndexesResource).toBeVisible();
  await expect(mysqlIndexesResource).toContainText('官方文档');
  await expect(
    mysqlIndexesResource.getByRole('link', {
      name: '打开外部资源：MySQL 8.0 Reference Manual :: Indexes',
    }),
  ).toHaveAttribute('href', 'https://dev.mysql.com/doc/refman/8.0/en/mysql-indexes.html');
});

test('path and stage pages show direct and aggregated learning resources across levels', async ({
  page,
}) => {
  await page.goto('./careers/java-backend/');

  const directPathResources = page.getByRole('region', {
    name: '学习路径直接关联资源',
    exact: true,
  });
  await expect(directPathResources).toBeVisible();
  await expect(directPathResources).toContainText('The Java Tutorials');

  const aggregatedPathResources = page.getByRole('region', {
    name: '学习路径汇总学习资源',
    exact: true,
  });
  await expect(aggregatedPathResources).toContainText('MySQL 8.0 Reference Manual :: Indexes');

  await page.getByRole('link', { name: '查看阶段：Java 基础与面向对象', exact: true }).click();

  const directStageResources = page.getByRole('region', {
    name: '阶段直接关联资源',
    exact: true,
  });
  await expect(directStageResources).toContainText('The Java Tutorials');

  const aggregatedStageResources = page.getByRole('region', {
    name: '阶段汇总学习资源',
    exact: true,
  });
  await expect(aggregatedStageResources).toContainText('廖雪峰 Java 教程');

  const moduleResources = page.locator('#module-java-programming-basics')
    .getByRole('region', { name: '模块学习资源', exact: true });
  await expect(moduleResources).toContainText('Java 集合与泛型教程');
});
