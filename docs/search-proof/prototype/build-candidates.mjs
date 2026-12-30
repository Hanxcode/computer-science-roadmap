// 一次性验证原型：在构建期为四个候选方案生成静态索引。
// 生成物只写入 .cache/site/__search-proof/，绝不进入生产 dist/。
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as pagefind from 'pagefind';
import MiniSearch from 'minisearch';

import { buildCorpus } from './corpus.mjs';

const PROTOTYPE_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const CACHE = join(PROTOTYPE_DIR, '.cache');
const SITE = join(CACHE, 'site');
const PROOF = join(SITE, '__search-proof');

// 原型中演示生产接入所需的资源稳定锚点：资源库当前没有逐条锚点，
// 多个资源共用 /resources/ URL 会让按 URL 去重的静态索引无法分别命中。
async function annotateResourceAnchors(corpus) {
  const page = join(SITE, 'resources', 'index.html');
  const original = await readFile(page, 'utf8');
  const titles = new Map(corpus.filter((r) => r.typeKey === 'resource').map((r) => [escapeHtml(r.title), r.id]));
  const annotated = original.replace(/<article\b[^>]*>[\s\S]*?<\/article>/g, (block) => {
    for (const [title, id] of titles) {
      if (block.includes(`>${title}</a>`)) {
        return block.replace(/^<article\b/, (tag) => `${tag} id="resource-${id.slice('resource:'.length)}"`);
      }
    }
    return block;
  });
  await writeFile(page, annotated, 'utf8');
}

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
    `<main data-pagefind-body data-pagefind-filter="type:${escapeHtml(record.type)}"`,
    record.difficulty ? ` data-pagefind-filter="difficulty:${escapeHtml(record.difficulty)}"` : '',
    '>',
    `<h1 data-pagefind-weight="8" data-pagefind-meta="title, id:${escapeHtml(record.id)}">${escapeHtml(record.title)}</h1>`,
    `<p data-pagefind-weight="4">${escapeHtml(record.summary)}</p>`,
  ];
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

function relativeUrl(url) {
  return url.replace(/^\/computer-science-roadmap\//, '');
}

async function writeBundle(index, outputPath) {
  await index.writeFiles({ outputPath });
  await pagefind.close();
}

export async function buildCandidates() {
  const corpus = await buildCorpus();

  await rm(SITE, { recursive: true, force: true });
  await mkdir(PROOF, { recursive: true });
  await cp(join(ROOT, 'dist'), SITE, { recursive: true });
  await annotateResourceAnchors(corpus);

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
    const url = record.typeKey === 'resource'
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
  const segmenter = new Intl.Segmenter('zh-CN', { granularity: 'word' });
  const tokenize = (text) =>
    [...segmenter.segment(String(text ?? ''))]
      .filter((part) => part.isWordLike)
      .map((part) => part.segment.toLowerCase());

  const miniSearch = new MiniSearch({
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
    tokenize,
    processTerm: (term) => term.toLowerCase(),
    boost: { title: 8, summary: 4, tags: 3, resourceType: 3, body: 1 },
    combineWith: 'AND',
  });
  miniSearch.addAll(
    corpus.map((record) => ({
      id: record.id,
      ...record.searchFields,
      typeKey: record.typeKey,
      type: record.type,
      difficulty: record.difficulty,
      tagsArray: record.tags,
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

  // 一次性交互原型页面与脚本，随站点副本只在本地验证时提供。
  await cp(join(PROTOTYPE_DIR, 'harness.html'), join(PROOF, 'index.html'));
  await cp(join(PROTOTYPE_DIR, 'harness.mjs'), join(PROOF, 'harness.mjs'));
  await writeFile(join(PROOF, 'corpus.json'), JSON.stringify(corpus), 'utf8');

  return { corpus, site: SITE, proof: PROOF };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { corpus, proof } = await buildCandidates();
  process.stdout.write(`Built prototype indexes for ${corpus.length} entities in ${proof}\n`);
}
