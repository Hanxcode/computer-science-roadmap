// 一次性验证原型：把已校验的 Content Collections 实体映射为候选搜索语料。
// 不包含文件读取或 frontmatter 解析，内容访问完全由 Astro Content Collections 负责（ADR-0002）。
export function buildCorpusFromContent(entities, pointBodies, base) {
  const pathById = new Map(entities.paths.map((item) => [item.id, item]));
  const stageById = new Map(entities.stages.map((item) => [item.id, item]));
  const pointBodyById = new Map(pointBodies);

  const pathUrl = (path) => {
    const segment = path.kind === 'career' ? 'careers' : path.kind === 'topic' ? 'topics' : 'fundamentals';
    return `${base}${segment}/${path.slug}/`;
  };
  const stageUrl = (stage) => `${pathUrl(pathById.get(stage.pathId))}stages/${stage.slug}/`;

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
      body: '',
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
      body: '',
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
      body: '',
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
      body: pointBodyById.get(point.id) ?? '',
      url: `${base}knowledge/${point.slug}/`,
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
      url: `${base}resources/`,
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
