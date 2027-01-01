import type { ValidatedContent } from './content-integrity.ts';
import { PATH_KIND_DETAILS, type PathKind } from './path-kinds.ts';

export type SearchEntityType = '学习路径' | '学习阶段' | '知识模块' | '知识点' | '学习资源';

export interface SearchRecord {
  id: string;
  type: SearchEntityType;
  title: string;
  summary: string;
  tags: string[];
  resourceType: string;
  pathKinds: string[];
  difficulty: string;
  body: string;
  url: string;
}

const kindLabel = (kind: PathKind | undefined): string =>
  kind ? PATH_KIND_DETAILS[kind].label : '';

function distinctKindLabels(kinds: Iterable<PathKind | undefined>): string[] {
  return [...new Set(kinds)]
    .filter((kind): kind is PathKind => Boolean(kind))
    .map(kindLabel);
}

export function buildSearchCorpus(
  content: ValidatedContent,
  pointBodies: ReadonlyMap<string, string>,
  base: string,
): SearchRecord[] {
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  const pathById = new Map(content.paths.map((path) => [path.id, path]));
  const stageById = new Map(content.stages.map((stage) => [stage.id, stage]));
  const moduleById = new Map(content.modules.map((module) => [module.id, module]));
  const pointById = new Map(content.points.map((point) => [point.id, point]));

  const pathUrl = (pathId: string): string => {
    const path = pathById.get(pathId);
    if (!path) throw new Error(`Missing learning path "${pathId}" while building search index.`);
    return `${normalizedBase}${PATH_KIND_DETAILS[path.kind].segment}/${path.slug}/`;
  };
  const stageUrl = (stageId: string): string => {
    const stage = stageById.get(stageId);
    if (!stage) throw new Error(`Missing learning stage "${stageId}" while building search index.`);
    return `${pathUrl(stage.pathId)}stages/${stage.slug}/`;
  };
  const kindOfStage = (stageId: string): PathKind | undefined => {
    const stage = stageById.get(stageId);
    return stage ? pathById.get(stage.pathId)?.kind : undefined;
  };
  const kindOfModule = (moduleId: string): PathKind | undefined => {
    const module = moduleById.get(moduleId);
    if (!module) return undefined;
    return (module.stageId ? kindOfStage(module.stageId) : undefined) ?? pathById.get(module.pathId)?.kind;
  };
  const kindOfPoint = (pointId: string): PathKind[] => {
    const kinds = new Set<PathKind>();
    for (const placement of content.placements) {
      if (placement.pointId === pointId) {
        const kind = pathById.get(placement.pathId)?.kind;
        if (kind) kinds.add(kind);
      }
    }
    return [...kinds];
  };

  const records: SearchRecord[] = [];

  for (const path of content.paths) {
    records.push({
      id: path.id,
      type: '学习路径',
      title: path.title,
      summary: path.summary,
      tags: [],
      resourceType: '',
      pathKinds: distinctKindLabels([path.kind]),
      difficulty: '',
      body: '',
      url: pathUrl(path.id),
    });
  }

  for (const stage of content.stages) {
    records.push({
      id: stage.id,
      type: '学习阶段',
      title: stage.title,
      summary: stage.goal,
      tags: [],
      resourceType: '',
      pathKinds: distinctKindLabels([pathById.get(stage.pathId)?.kind].filter(Boolean)),
      difficulty: '',
      body: '',
      url: stageUrl(stage.id),
    });
  }

  for (const module of content.modules) {
    const anchor = `#module-${module.slug}`;
    const url = module.stageId ? `${stageUrl(module.stageId)}${anchor}` : `${pathUrl(module.pathId)}${anchor}`;
    records.push({
      id: module.id,
      type: '知识模块',
      title: module.title,
      summary: module.summary,
      tags: [],
      resourceType: '',
      pathKinds: distinctKindLabels([kindOfModule(module.id)].filter(Boolean)),
      difficulty: '',
      body: '',
      url,
    });
  }

  for (const point of content.points) {
    records.push({
      id: point.id,
      type: '知识点',
      title: point.title,
      summary: point.summary,
      tags: [],
      resourceType: '',
      pathKinds: distinctKindLabels(kindOfPoint(point.id)),
      difficulty: point.difficulty,
      body: pointBodies.get(point.id) ?? '',
      url: `${normalizedBase}knowledge/${point.slug}/`,
    });
  }

  for (const resource of content.resources) {
    const kinds: PathKind[] = [];
    for (const targetId of resource.targets) {
      if (pathById.has(targetId)) {
        const kind = pathById.get(targetId)?.kind;
        if (kind) kinds.push(kind);
      } else if (stageById.has(targetId)) {
        const kind = kindOfStage(targetId);
        if (kind) kinds.push(kind);
      } else if (moduleById.has(targetId)) {
        const kind = kindOfModule(targetId);
        if (kind) kinds.push(kind);
      } else if (pointById.has(targetId)) {
        kinds.push(...kindOfPoint(targetId));
      }
    }
    records.push({
      id: resource.id,
      type: '学习资源',
      title: resource.title,
      summary: resource.summary,
      tags: [...resource.tags],
      resourceType: resource.type,
      pathKinds: distinctKindLabels(kinds),
      difficulty: '',
      body: '',
      url: `${normalizedBase}resources/#resource-${resource.id.slice('resource:'.length)}`,
    });
  }

  return records;
}
