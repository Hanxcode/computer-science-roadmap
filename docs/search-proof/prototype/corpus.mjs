// 一次性验证原型：从权威内容集合构建候选搜索方案的真实中文语料。
// 不作为生产站点代码，不进入 dist/。
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { marked } from 'marked';

import { validateContent } from '../../../src/lib/content-integrity.ts';
import { BASE_PATH } from '../../../site.config.mjs';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const CONTENT_DIR = join(ROOT, 'src/content');
const BASE = `${BASE_PATH}/`;

function parsePointFile(text) {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
  if (!match) throw new Error('Missing Markdown frontmatter');

  const data = {};
  let currentListKey = null;
  for (const line of match[1].split(/\r?\n/)) {
    const listItem = line.match(/^\s*-\s*"([^"]+)"\s*$/);
    if (listItem) {
      if (!currentListKey) throw new Error(`Unexpected list item: ${line}`);
      data[currentListKey].push(listItem[1]);
      continue;
    }
    const field = line.match(/^([a-z]+):\s*(.*)$/);
    if (field) {
      const [, key, rawValue] = field;
      const quoted = rawValue.match(/^"([^"]+)"$/);
      if (quoted) {
        data[key] = quoted[1];
        currentListKey = null;
      } else if (rawValue === '[]' || rawValue === '') {
        data[key] = [];
        currentListKey = key;
      } else {
        throw new Error(`Unsupported frontmatter value: ${line}`);
      }
    }
  }

  return { data, body: match[2].trim() };
}

function plainTextFromMarkdown(markdown) {
  return marked
    .parse(markdown, { async: false })
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

async function readEntries(collection, ext) {
  const dir = join(CONTENT_DIR, collection);
  const files = (await readdir(dir)).filter((file) => file.endsWith(ext)).sort();
  return Promise.all(
    files.map(async (file) => {
      const source = `${collection}/${file}`;
      const text = await readFile(join(dir, file), 'utf8');
      if (ext === '.json') {
        return { source, data: JSON.parse(text) };
      }
      const parsed = parsePointFile(text);
      return { source, data: parsed.data, body: parsed.body };
    }),
  );
}

export async function buildCorpus() {
  const [paths, stages, modules, points, placements, resources] = await Promise.all([
    readEntries('paths', '.json'),
    readEntries('stages', '.json'),
    readEntries('modules', '.json'),
    readEntries('points', '.md'),
    readEntries('placements', '.json'),
    readEntries('resources', '.json'),
  ]);

  const validated = validateContent({
    paths: paths.map(({ source, data }) => ({ source, data })),
    stages: stages.map(({ source, data }) => ({ source, data })),
    modules: modules.map(({ source, data }) => ({ source, data })),
    points: points.map(({ source, data }) => ({ source, data })),
    placements: placements.map(({ source, data }) => ({ source, data })),
    resources: resources.map(({ source, data }) => ({ source, data })),
  });

  if (!validated.ok) {
    throw new Error(`Content validation failed:\n${validated.diagnostics.map((d) => d.message).join('\n')}`);
  }

  const entities = validated.entities;
  const pathById = new Map(entities.paths.map((item) => [item.id, item]));
  const stageById = new Map(entities.stages.map((item) => [item.id, item]));
  const pointBodies = new Map(points.map((entry) => [entry.data.id, plainTextFromMarkdown(entry.body)]));

  const pathUrl = (path) => {
    const segment = path.kind === 'career' ? 'careers' : path.kind === 'topic' ? 'topics' : 'fundamentals';
    return `${BASE}${segment}/${path.slug}/`;
  };
  const stageUrl = (stage) => {
    const path = pathById.get(stage.pathId);
    return `${pathUrl(path)}stages/${stage.slug}/`;
  };

  const records = [];

  for (const path of entities.paths) {
    records.push({
      id: path.id,
      typeKey: 'path',
      type: '学习路径',
      title: path.title,
      summary: path.summary,
      tags: [],
      resourceType: '',
      difficulty: '',
      body: path.summary,
      url: pathUrl(path),
    });
  }

  for (const stage of entities.stages) {
    records.push({
      id: stage.id,
      typeKey: 'stage',
      type: '学习阶段',
      title: stage.title,
      summary: stage.goal,
      tags: [],
      resourceType: '',
      difficulty: '',
      body: stage.goal,
      url: stageUrl(stage),
    });
  }

  for (const module of entities.modules) {
    const stage = module.stageId ? stageById.get(module.stageId) : undefined;
    const url = stage
      ? `${stageUrl(stage)}#module-${module.slug}`
      : `${pathUrl(pathById.get(module.pathId))}#module-${module.slug}`;
    records.push({
      id: module.id,
      typeKey: 'module',
      type: '知识模块',
      title: module.title,
      summary: module.summary,
      tags: [],
      resourceType: '',
      difficulty: '',
      body: module.summary,
      url,
    });
  }

  for (const point of entities.points) {
    records.push({
      id: point.id,
      typeKey: 'point',
      type: '知识点',
      title: point.title,
      summary: point.summary,
      tags: [],
      resourceType: '',
      difficulty: point.difficulty,
      body: pointBodies.get(point.id) ?? '',
      url: `${BASE}knowledge/${point.slug}/`,
    });
  }

  for (const resource of entities.resources) {
    records.push({
      id: resource.id,
      typeKey: 'resource',
      type: '学习资源',
      title: resource.title,
      summary: resource.summary,
      tags: resource.tags,
      resourceType: resource.type,
      difficulty: '',
      body: '',
      url: `${BASE}resources/`,
    });
  }

  // 标题、简介、标签和资源类型用于匹配；内部 ID 与外部 URL 不参与全文匹配（规格决定）。
  return records.map((record) => ({
    ...record,
    searchFields: {
      title: record.title,
      summary: record.summary,
      tags: record.tags.join(' '),
      resourceType: record.resourceType,
      body: record.body,
    },
  }));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const corpus = await buildCorpus();
  process.stdout.write(`${JSON.stringify(corpus, null, 2)}\n`);
}
