import type { LearningResourceData } from '../content/schemas.ts';
import type { ValidatedContent } from './content-integrity.ts';
import { getPublishedPaths } from './content-queries.ts';
import type { ResourceFilterMetadata } from './resource-filters.ts';

const UNLISTED_RESOURCE_LANGUAGE = '未标注';

export interface ResourceListing {
  direct: LearningResourceData[];
  aggregated: LearningResourceData[];
}

export interface ResourceIndex {
  directByTarget: Map<string, LearningResourceData[]>;
}

export function sortResources(resources: readonly LearningResourceData[]): LearningResourceData[] {
  return [...resources].sort(
    (left, right) =>
      left.title.localeCompare(right.title, 'zh-CN') || left.id.localeCompare(right.id),
  );
}

function mergeResources(
  ...groups: (readonly LearningResourceData[] | undefined)[]
): LearningResourceData[] {
  const byId = new Map<string, LearningResourceData>();
  for (const group of groups) {
    for (const resource of group ?? []) {
      byId.set(resource.id, resource);
    }
  }
  return sortResources([...byId.values()]);
}

export function buildResourceIndex(content: ValidatedContent): ResourceIndex {
  const directByTarget = new Map<string, LearningResourceData[]>();

  for (const resource of content.resources) {
    for (const targetId of resource.targets) {
      const existing = directByTarget.get(targetId) ?? [];
      existing.push(resource);
      directByTarget.set(targetId, existing);
    }
  }

  for (const [targetId, resources] of directByTarget) {
    directByTarget.set(targetId, sortResources(resources));
  }

  return { directByTarget };
}

export function getAllResources(content: ValidatedContent): LearningResourceData[] {
  return sortResources(content.resources);
}

export function getResourcePathIds(content: ValidatedContent): Map<string, string[]> {
  const index = buildResourceIndex(content);
  const pathIdsByResource = new Map<string, string[]>();
  for (const path of content.paths) {
    const { aggregated } = getPathResources(content, index, path.id);
    for (const resource of aggregated) {
      const pathIds = pathIdsByResource.get(resource.id) ?? [];
      pathIds.push(path.id);
      pathIdsByResource.set(resource.id, pathIds);
    }
  }
  return pathIdsByResource;
}

export function getResourceFilterMetadata(
  content: ValidatedContent,
): Map<string, ResourceFilterMetadata> {
  const pathIdsByResource = getResourcePathIds(content);
  return new Map(
    content.resources.map((resource) => [
      resource.id,
      {
        type: resource.type,
        pathIds: pathIdsByResource.get(resource.id) ?? [],
        language: resource.language ?? UNLISTED_RESOURCE_LANGUAGE,
        tags: resource.tags,
      },
    ]),
  );
}

export function getRecommendedResources(
  content: ValidatedContent,
  index: ResourceIndex,
): LearningResourceData[] {
  const limit = 4;
  const publishedPaths = getPublishedPaths(content);
  const publishedPathIds = new Set(publishedPaths.map((path) => path.id));
  const publishedTargets = new Set([
    ...publishedPathIds,
    ...content.stages
      .filter((stage) => publishedPathIds.has(stage.pathId))
      .map((stage) => stage.id),
    ...content.modules
      .filter((module) => publishedPathIds.has(module.pathId))
      .map((module) => module.id),
    ...content.placements
      .filter((placement) => publishedPathIds.has(placement.pathId))
      .map((placement) => placement.pointId),
  ]);
  const pathLevelResourceIds = new Set(
    publishedPaths.flatMap((path) =>
      (index.directByTarget.get(path.id) ?? []).map((resource) => resource.id),
    ),
  );
  const candidates = content.resources.filter((resource) =>
    resource.targets.some((targetId) => publishedTargets.has(targetId)),
  );
  const pathLevel = sortResources(
    candidates.filter((resource) => pathLevelResourceIds.has(resource.id)),
  );
  const derived = sortResources(
    candidates.filter((resource) => !pathLevelResourceIds.has(resource.id)),
  );

  return [...pathLevel, ...derived].slice(0, limit);
}

function collectListing(
  index: ResourceIndex,
  directId: string,
  childIds: readonly string[],
): ResourceListing {
  const direct = index.directByTarget.get(directId) ?? [];
  const aggregated = mergeResources(
    direct,
    ...childIds.map((id) => index.directByTarget.get(id)),
  );

  return { direct, aggregated };
}

export function getPathResources(
  content: ValidatedContent,
  index: ResourceIndex,
  pathId: string,
): ResourceListing {
  const stageIds = content.stages
    .filter((stage) => stage.pathId === pathId)
    .map((stage) => stage.id);
  const moduleIds = content.modules
    .filter((module) => module.pathId === pathId)
    .map((module) => module.id);
  const pointIds = content.placements
    .filter((placement) => placement.pathId === pathId)
    .map((placement) => placement.pointId);

  return collectListing(index, pathId, [...stageIds, ...moduleIds, ...pointIds]);
}

export function getStageResources(
  content: ValidatedContent,
  index: ResourceIndex,
  pathId: string,
  stageId: string,
): ResourceListing {
  const modulesById = new Map(content.modules.map((module) => [module.id, module]));
  const stageModuleIds = content.modules
    .filter((module) => module.pathId === pathId && module.stageId === stageId)
    .map((module) => module.id);
  const pointIds = content.placements
    .filter((placement) => {
      if (placement.pathId !== pathId) return false;
      if (placement.stageId === stageId) return true;
      const module = placement.moduleId ? modulesById.get(placement.moduleId) : undefined;
      return module?.stageId === stageId && !placement.stageId;
    })
    .map((placement) => placement.pointId);

  return collectListing(index, stageId, [...stageModuleIds, ...pointIds]);
}

export function getModuleResources(
  content: ValidatedContent,
  index: ResourceIndex,
  pathId: string,
  moduleId: string,
): ResourceListing {
  const pointIds = content.placements
    .filter((placement) => placement.pathId === pathId && placement.moduleId === moduleId)
    .map((placement) => placement.pointId);

  return collectListing(index, moduleId, pointIds);
}

export function getPointResources(index: ResourceIndex, pointId: string): ResourceListing {
  const direct = index.directByTarget.get(pointId) ?? [];
  return { direct, aggregated: direct };
}

export function getDerivedResources(listing: ResourceListing): LearningResourceData[] {
  const directIds = new Set(listing.direct.map((resource) => resource.id));
  return listing.aggregated.filter((resource) => !directIds.has(resource.id));
}
