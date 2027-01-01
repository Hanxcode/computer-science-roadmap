// 一次性验证原型：把已校验的 Content Collections 实体映射为候选搜索语料。
// 不包含文件读取或 frontmatter 解析，内容访问完全由 Astro Content Collections 负责（ADR-0002）。
export function buildCorpusFromContent(entities, pointBodies, base) {
  const pathById = new Map(entities.paths.map((item) => [item.id, item]));
  const stageById = new Map(entities.stages.map((item) => [item.id, item]));
  const pointIds = new Set(entities.points.map((item) => item.id));
  const pathKindByStage = new Map(
    entities.stages.map((stage) => [stage.id, pathById.get(stage.pathId)?.kind ?? '']),
  );
  const pathKindLabels = { career: '职业方向', topic: '技术专题', fundamental: '计算机基础' };
  const pathKindOfModule = (module) =>
    pathKindByStage.get(module.stageId ?? '') || pathById.get(module.pathId)?.kind || '';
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
      pathKind: pathKindLabels[path.kind] ?? '',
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
      pathKind: pathKindLabels[pathKindByStage.get(stage.id) ?? ''] ?? '',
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
      pathKind: pathKindLabels[pathKindOfModule(module)] ?? '',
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
      pathKind: '',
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
      pathKind: '',
      difficulty: '',
      body: '',
      url: `${base}resources/`,
    });
  }

  const pathKindByPoint = new Map();
  for (const placement of entities.placements) {
    const label = pathKindLabels[pathById.get(placement.pathId)?.kind ?? ''];
    if (!label) continue;
    const labels = pathKindByPoint.get(placement.pointId) ?? new Set();
    labels.add(label);
    pathKindByPoint.set(placement.pointId, labels);
  }

  const pathKindByResource = new Map();
  for (const resource of entities.resources) {
    const labels = new Set();
    for (const targetId of resource.targets) {
      const path = pathById.get(targetId);
      const stage = stageById.get(targetId);
      const module = entities.modules.find((item) => item.id === targetId);
      if (pointIds.has(targetId)) {
        for (const label of pathKindByPoint.get(targetId) ?? []) labels.add(label);
        continue;
      }
      const kind = path?.kind ?? (stage ? pathKindByStage.get(stage.id) : module ? pathKindOfModule(module) : '');
      const label = pathKindLabels[kind ?? ''];
      if (label) labels.add(label);
    }
    if (labels.size > 0) pathKindByResource.set(resource.id, [...labels].join(' '));
  }

  return records.map((record) => ({
    ...record,
    pathKind:
      record.typeKey === 'point'
        ? [...(pathKindByPoint.get(record.id) ?? [])].join(' ')
        : record.typeKey === 'resource'
          ? pathKindByResource.get(record.id) ?? ''
          : record.pathKind,
    searchFields: {
      title: record.title,
      summary: record.summary,
      tags: record.tags.join(' '),
      resourceType: record.resourceType,
      body: record.body,
    },
  }));
}
