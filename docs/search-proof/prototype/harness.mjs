// 一次性验证原型的浏览器端查询适配层（非生产代码）。
// 四个候选方案共用同一结果形状，便于并排比较。
export const BASE = '/computer-science-roadmap/';
export const PROOF = `${BASE}__search-proof/`;

export const QUERIES = [
  'MySQL 索引',
  'Java 并发',
  '缓存',
  '事务隔离级别',
  '廖雪峰',
  '面向对象',
  '持续交付',
  '异常处理',
  '联合索引',
  '接口设计',
  'Spring Boot',
  'Java 后端开发',
];

function stripMarkup(html) {
  return String(html ?? '')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeLink(rawUrl) {
  let url = String(rawUrl ?? '').replace(/\/+/g, '/');
  if (!url.startsWith('/')) url = `/${url}`;
  while (url.startsWith(`${BASE}${BASE.slice(1)}`)) {
    url = url.slice(BASE.length);
  }
  if (!url.startsWith(BASE)) url = `${BASE.slice(0, -1)}${url}`;
  return url;
}

function termsOf(query) {
  const segmenter = new Intl.Segmenter('zh-CN', { granularity: 'word' });
  return [...segmenter.segment(query)]
    .filter((part) => part.isWordLike)
    .map((part) => part.segment.toLowerCase())
    .filter((term) => term.length > 0);
}

export function makeSnippet(text, query, fallback = '') {
  const source = String(text ?? '').trim();
  const terms = termsOf(query);
  if (!source) return fallback;

  let position = -1;
  for (const term of terms) {
    const found = source.toLowerCase().indexOf(term);
    if (found >= 0 && (position < 0 || found < position)) position = found;
  }
  if (position < 0) return source.length > 100 ? `${source.slice(0, 100)}…` : source;

  const start = Math.max(0, position - 32);
  const end = Math.min(source.length, position + 96);
  return `${start > 0 ? '…' : ''}${source.slice(start, end)}${end < source.length ? '…' : ''}`;
}

function inferTypeFromUrl(url) {
  const path = url.slice(BASE.length);
  if (path.startsWith('knowledge/')) return '知识点';
  if (path.startsWith('resources/')) return '学习资源';
  if (path.includes('/stages/')) {
    return path.includes('#module-') ? '知识模块' : '学习阶段';
  }
  if (/^[^/]+\/[^/]+\/?$/.test(path)) return '学习路径';
  return '其他页面';
}

async function createPagefindAdapter(bundleDir, annotated) {
  const Pagefind = await import(`${PROOF}${bundleDir}/pagefind.js`);
  // 原型 bundle 位于 __search-proof/ 下，必须显式指定站点基路径；
  // 生产接入时若把 bundle 放在站点根 /pagefind/，Pagefind 可自动推断。
  Pagefind.options({ baseUrl: BASE });
  await Pagefind.init();

  return {
    async search(query) {
      const { results } = await Pagefind.search(query);
      const pageResults = await Promise.all(results.slice(0, 12).map((result) => result.data()));
      return pageResults.map((data, index) => {
        const url = normalizeLink(data.url);
        return {
          id: data.meta?.id ?? '',
          type: annotated ? data.meta?.type ?? inferTypeFromUrl(url) : inferTypeFromUrl(url),
          title: data.meta?.title ?? stripMarkup(data.excerpt).slice(0, 40),
          url,
          snippet: stripMarkup(data.excerpt),
          score: Number(results[index].score ?? 0).toFixed(3),
          metaFilters: Object.keys(data.filters ?? {}),
        };
      });
    },
  };
}

async function createMiniSearchAdapter() {
  const [{ default: MiniSearch }, response] = await Promise.all([
    import(`${PROOF}minisearch/minisearch.js`),
    fetch(`${PROOF}minisearch/index.json`).then((res) => res.json()),
  ]);
  const segmenter = new Intl.Segmenter('zh-CN', { granularity: 'word' });
  const options = {
    fields: ['title', 'summary', 'tags', 'resourceType', 'body'],
    storeFields: [
      'id',
      'typeKey',
      'type',
      'title',
      'summary',
      'tags',
      'resourceType',
      'difficulty',
      'body',
      'url',
    ],
    tokenize: (text) =>
      [...segmenter.segment(String(text ?? ''))]
        .filter((part) => part.isWordLike)
        .map((part) => part.segment.toLowerCase()),
    processTerm: (term) => term.toLowerCase(),
    boost: { title: 8, summary: 4, tags: 3, resourceType: 3, body: 1 },
    combineWith: 'AND',
  };
  const index = MiniSearch.loadJSON(JSON.stringify(response), options);

  return {
    async search(query) {
      return index.search(query, { combineWith: 'AND' }).slice(0, 12).map((hit) => ({
        id: hit.id,
        type: hit.type,
        title: hit.title,
        url: normalizeLink(hit.url),
        snippet: makeSnippet(
          hit.body && hit.body !== hit.summary ? hit.body : `${hit.summary} ${hit.tags} ${hit.resourceType}`,
          query,
        ),
        score: Number(hit.score).toFixed(3),
      }));
    },
  };
}

async function createFuseAdapter() {
  const [{ default: Fuse }, response] = await Promise.all([
    import(`${PROOF}fuse/fuse.mjs`),
    fetch(`${PROOF}fuse/documents.json`).then((res) => res.json()),
  ]);
  const fuse = new Fuse(response, {
    keys: [
      { name: 'title', weight: 0.6 },
      { name: 'summary', weight: 0.2 },
      { name: 'tags', weight: 0.1 },
      { name: 'resourceType', weight: 0.05 },
      { name: 'body', weight: 0.05 },
    ],
    threshold: 0.3,
    ignoreLocation: true,
    includeMatches: true,
    includeScore: true,
  });

  return {
    async search(query) {
      return fuse.search(query, { limit: 12 }).map((hit) => {
        const item = hit.item;
        const bodyMatch = hit.matches?.find((match) => match.key === 'body');
        const snippet = bodyMatch
          ? makeSnippet(bodyMatch.value, query)
          : makeSnippet(
              item.body && item.body !== item.summary
                ? item.body
                : `${item.summary} ${item.tags} ${item.resourceType}`,
              query,
            );
        return {
          id: item.id,
          type: item.type,
          title: item.title,
          url: normalizeLink(item.url),
          snippet,
          score: Number(1 - hit.score).toFixed(3),
        };
      });
    },
  };
}

export async function createAdapters() {
  const manifest = await fetch(`${PROOF}manifest.json`).then((res) => res.json());
  const adapters = {
    'pagefind-plain': await createPagefindAdapter('pagefind-plain', false),
    'pagefind-entities': await createPagefindAdapter('pagefind-entities', true),
    minisearch: await createMiniSearchAdapter(),
    fuse: await createFuseAdapter(),
  };
  return { adapters, manifest };
}
