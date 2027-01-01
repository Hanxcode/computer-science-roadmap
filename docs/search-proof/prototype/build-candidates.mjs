// 一次性验证原型：在构建期为四个候选方案生成静态索引。
// 语料来自 Astro Content Collections 构建的 .cache/corpus.json；
// 生成物只写入 .cache/site/__search-proof/，绝不进入生产 dist/。
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as pagefind from 'pagefind';
import MiniSearch from 'minisearch';

import { createMiniSearchOptions } from './minisearch-options.mjs';

const PROTOTYPE_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const CACHE = join(PROTOTYPE_DIR, '.cache');
const SITE = join(CACHE, 'site');
const PROOF = join(SITE, '__search-proof');

function escapeHtml(value) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function recordHtml(record) {
  const parts = [
    `<html lang="zh-CN"><head><title>${escapeHtml(record.title)}</title></head><body>`,
    `<main data-pagefind-body data-pagefind-filter="type:${escapeHtml(record.type)}">`,
    `<h1 data-pagefind-weight="10" data-pagefind-meta="title, id:${escapeHtml(record.id)}">${escapeHtml(record.title)}</h1>`,
    `<p data-pagefind-weight="4">${escapeHtml(record.summary)}</p>`,
  ];
  if (record.pathKind) {
    parts.push(`<p data-pagefind-weight="3">${escapeHtml(record.pathKind)}</p>`);
    parts.push(`<span data-pagefind-filter="path_kind:${escapeHtml(record.pathKind)}"></span>`);
  }
  if (record.difficulty) {
    // 每个元素只能有一个 data-pagefind-filter，难度过滤必须放在独立元素上。
    parts.push(`<span data-pagefind-filter="difficulty:${escapeHtml(record.difficulty)}"></span>`);
  }
  if (record.tags.length > 0) {
    parts.push(`<p data-pagefind-weight="3">${escapeHtml(record.tags.join(' '))}</p>`);
  }
  if (record.resourceType) {
    parts.push(`<p data-pagefind-weight="3">${escapeHtml(record.resourceType)}</p>`);
  }
  if (record.body && record.body !== record.summary) {
    parts.push(`<p data-pagefind-weight="1">${escapeHtml(record.body)}</p>`);
  }
  parts.push('</main></body></html>');
  return parts.join('');
}

async function writeBundle(index, outputPath) {
  await index.writeFiles({ outputPath });
  await pagefind.close();
}

export async function buildCandidates(basePath) {
  const base = `${basePath}/`;
  const corpus = JSON.parse(await readFile(join(CACHE, 'corpus-generated.json'), 'utf8'));
  const relativeUrl = (url) => url.replace(base, '');

  await rm(SITE, { recursive: true, force: true });
  await mkdir(PROOF, { recursive: true });
  await cp(join(ROOT, 'dist'), SITE, { recursive: true });

  // 方案 A：Pagefind 直接索引未改动的生产 HTML（构建后索引基线）。
  const plainIndex = await pagefind.createIndex({ forceLanguage: 'zh', rootSelector: 'main' });
  const plainResult = await plainIndex.index.addDirectory({ path: SITE, glob: '**/*.{html}' });
  if (plainResult.errors.length > 0) throw new Error(plainResult.errors.join('\n'));
  await writeBundle(plainIndex.index, join(PROOF, 'pagefind-plain'));

  // 方案 B：Pagefind 通过构建期实体记录生成索引（标题加权 + 类型/难度筛选元数据）。
  const entityIndex = await pagefind.createIndex({
    forceLanguage: 'zh',
    includeCharacters: '+._',
  });
  for (const record of corpus) {
    const url =
      record.typeKey === 'resource'
        ? `resources/#resource-${record.id.slice('resource:'.length)}`
        : relativeUrl(record.url);
    const { errors } = await entityIndex.index.addHTMLFile({
      url,
      content: recordHtml(record),
    });
    if (errors.length > 0) throw new Error(`${record.id}: ${errors.join('\n')}`);
  }
  await writeBundle(entityIndex.index, join(PROOF, 'pagefind-entities'));

  // 方案 C：MiniSearch + Intl.Segmenter 中文分词，构建期序列化索引。
  const miniSearch = new MiniSearch(createMiniSearchOptions());
  miniSearch.addAll(
    corpus.map((record) => ({
      id: record.id,
      ...record.searchFields,
      typeKey: record.typeKey,
      type: record.type,
      pathKind: record.pathKind,
      difficulty: record.difficulty,
      url: record.url,
    })),
  );
  await mkdir(join(PROOF, 'minisearch'), { recursive: true });
  await writeFile(
    join(PROOF, 'minisearch', 'index.json'),
    JSON.stringify(miniSearch.toJSON()),
    'utf8',
  );
  await cp(
    join(PROTOTYPE_DIR, 'node_modules/minisearch/dist/es/index.js'),
    join(PROOF, 'minisearch', 'minisearch.js'),
  );

  // 方案 D：Fuse.js，构建期导出文档清单，浏览器内模糊匹配。
  await mkdir(join(PROOF, 'fuse'), { recursive: true });
  await writeFile(
    join(PROOF, 'fuse', 'documents.json'),
    JSON.stringify(
      corpus.map((record) => ({
        id: record.id,
        typeKey: record.typeKey,
        type: record.type,
        title: record.title,
        summary: record.summary,
        tags: record.tags.join(' '),
        resourceType: record.resourceType,
        pathKind: record.pathKind,
        difficulty: record.difficulty,
        body: record.body,
        url: record.url,
      })),
    ),
    'utf8',
  );
  await cp(
    join(PROTOTYPE_DIR, 'node_modules/fuse.js/dist/fuse.mjs'),
    join(PROOF, 'fuse', 'fuse.mjs'),
  );

  // 一次性交互原型页面、配置与共享脚本，随站点副本只在本地验证时提供。
  await writeFile(
    join(PROOF, 'config.js'),
    `export const BASE = ${JSON.stringify(base)};\nexport const PROOF = BASE + '__search-proof/';\n`,
    'utf8',
  );
  for (const file of [
    'harness.html',
    'harness.mjs',
    'minisearch-options.mjs',
    'strip-markup.mjs',
    'link-check.mjs',
  ]) {
    await cp(join(PROTOTYPE_DIR, file), join(PROOF, file === 'harness.html' ? 'index.html' : file));
  }
  await writeFile(join(PROOF, 'corpus.json'), JSON.stringify(corpus), 'utf8');

  return { corpus, site: SITE, proof: PROOF };
}
