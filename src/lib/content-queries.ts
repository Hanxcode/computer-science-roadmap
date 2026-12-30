import type {
  KnowledgePointData,
  LearningModuleData,
  LearningPathData,
  LearningStageData,
  PathPlacementData,
} from '../content/schemas.ts';
import type { ValidatedContent } from './content-integrity.ts';
import { PATH_KINDS, type PathKind } from './path-kinds.ts';

interface OrderedEntity {
  order: number;
  title: string;
}

export interface LearningPathSummary {
  path: LearningPathData;
  stageCount: number;
  moduleCount: number;
}

export interface LearningStageEntry {
  stage: LearningStageData;
  modules: LearningModuleData[];
}

export interface LearningPathDetails {
  path: LearningPathData;
  stages: LearningStageEntry[];
  directModules: LearningModuleData[];
  allModules: LearningModuleData[];
}

export interface PointPlacementEntry {
  point: KnowledgePointData;
  placement: PathPlacementData;
}

export interface PointPathContext {
  placement: PathPlacementData;
  path: LearningPathData;
  stage?: LearningStageData;
  module?: LearningModuleData;
}

export interface KnowledgePointDetails {
  point: KnowledgePointData;
  prerequisites: KnowledgePointData[];
  related: KnowledgePointData[];
  contexts: PointPathContext[];
}

function sortByOrder<T extends OrderedEntity>(items: readonly T[]): T[] {
  return [...items].sort(
    (left, right) =>
      left.order - right.order || left.title.localeCompare(right.title, 'zh-CN'),
  );
}

export function hasPublishedContent(content: ValidatedContent, pathId: string): boolean {
  return (
    content.stages.some((stage) => stage.pathId === pathId) ||
    content.modules.some((module) => module.pathId === pathId) ||
    content.placements.some((placement) => placement.pathId === pathId) ||
    content.resources.some((resource) => resource.targets.includes(pathId))
  );
}

export function getPublishedPaths(content: ValidatedContent): LearningPathData[] {
  return content.paths.filter((path) => hasPublishedContent(content, path.id));
}

export function getAvailablePathKinds(content: ValidatedContent): PathKind[] {
  const publishedPaths = getPublishedPaths(content);
  return PATH_KINDS.filter((kind) =>
    publishedPaths.some((learningPath) => learningPath.kind === kind),
  );
}

export function getLearningPathSummaries(
  content: ValidatedContent,
  kind?: PathKind,
): LearningPathSummary[] {
  return sortByOrder(
    getPublishedPaths(content).filter((learningPath) => !kind || learningPath.kind === kind),
  ).map((path) => ({
    path,
    stageCount: content.stages.filter((stage) => stage.pathId === path.id).length,
    moduleCount: content.modules.filter((module) => module.pathId === path.id).length,
  }));
}

function getPointEntries(
  content: ValidatedContent,
  placements: readonly PathPlacementData[],
): PointPlacementEntry[] {
  const pointById = new Map(content.points.map((point) => [point.id, point]));
  const entries: PointPlacementEntry[] = [];

  for (const placement of placements) {
    const point = pointById.get(placement.pointId);
    if (point) entries.push({ point, placement });
  }

  return entries.sort(
    (left, right) =>
      left.placement.order - right.placement.order ||
      left.point.title.localeCompare(right.point.title, 'zh-CN'),
  );
}

export function getPathPointCount(content: ValidatedContent, pathId: string): number {
  return content.placements.filter((placement) => placement.pathId === pathId).length;
}

export function getPointsForModule(
  content: ValidatedContent,
  pathId: string,
  moduleId: string,
): PointPlacementEntry[] {
  return getPointEntries(
    content,
    content.placements.filter(
      (placement) => placement.pathId === pathId && placement.moduleId === moduleId,
    ),
  );
}

export function getPointsPlacedDirectlyOnStage(
  content: ValidatedContent,
  pathId: string,
  stageId: string,
): PointPlacementEntry[] {
  return getPointEntries(
    content,
    content.placements.filter(
      (placement) =>
        placement.pathId === pathId &&
        placement.stageId === stageId &&
        !placement.moduleId,
    ),
  );
}

export function getPointsPlacedDirectlyOnPath(
  content: ValidatedContent,
  pathId: string,
): PointPlacementEntry[] {
  return getPointEntries(
    content,
    content.placements.filter(
      (placement) =>
        placement.pathId === pathId && !placement.stageId && !placement.moduleId,
    ),
  );
}

export function getPointPathContexts(
  content: ValidatedContent,
  pointId: string,
): PointPathContext[] {
  const pathsById = new Map(content.paths.map((path) => [path.id, path]));
  const stagesById = new Map(content.stages.map((stage) => [stage.id, stage]));
  const modulesById = new Map(content.modules.map((module) => [module.id, module]));
  const contexts: PointPathContext[] = [];

  for (const placement of content.placements) {
    if (placement.pointId !== pointId) continue;
    const path = pathsById.get(placement.pathId);
    if (!path) continue;

    const module = placement.moduleId ? modulesById.get(placement.moduleId) : undefined;
    const stageId = placement.stageId ?? module?.stageId;
    const stage = stageId ? stagesById.get(stageId) : undefined;
    contexts.push({ placement, path, stage, module });
  }

  return contexts.sort(
    (left, right) =>
      left.path.order - right.path.order ||
      (left.stage?.order ?? 0) - (right.stage?.order ?? 0) ||
      (left.module?.order ?? 0) - (right.module?.order ?? 0) ||
      left.placement.order - right.placement.order ||
      left.placement.pathId.localeCompare(right.placement.pathId),
  );
}

export function getKnowledgePointBySlug(
  content: ValidatedContent,
  slug: string,
): KnowledgePointData | undefined {
  return content.points.find((point) => point.slug === slug);
}

export function getKnowledgePointDetails(
  content: ValidatedContent,
  pointId: string,
): KnowledgePointDetails | undefined {
  const point = content.points.find((candidate) => candidate.id === pointId);
  if (!point) return undefined;

  const pointById = new Map(content.points.map((candidate) => [candidate.id, candidate]));
  const prerequisites = point.prerequisites
    .map((prerequisiteId) => pointById.get(prerequisiteId))
    .filter((candidate): candidate is KnowledgePointData => Boolean(candidate));

  const relatedIds = new Set(point.related);
  for (const other of content.points) {
    if (other.id !== point.id && other.related.includes(point.id)) {
      relatedIds.add(other.id);
    }
  }
  const related = [...relatedIds]
    .map((relatedId) => pointById.get(relatedId))
    .filter((candidate): candidate is KnowledgePointData => Boolean(candidate))
    .sort(
      (left, right) =>
        left.title.localeCompare(right.title, 'zh-CN') || left.id.localeCompare(right.id),
    );

  return {
    point,
    prerequisites,
    related,
    contexts: getPointPathContexts(content, pointId),
  };
}

export function getLearningPathDetails(
  content: ValidatedContent,
  pathId: string,
): LearningPathDetails | undefined {
  const path = content.paths.find((candidate) => candidate.id === pathId);
  if (!path) return undefined;

  const stages = sortByOrder(
    content.stages.filter((stage) => stage.pathId === path.id),
  ).map((stage) => ({
    stage,
    modules: sortByOrder(
      content.modules.filter(
        (module) => module.pathId === path.id && module.stageId === stage.id,
      ),
    ),
  }));
  const allModules = sortByOrder(
    content.modules.filter((module) => module.pathId === path.id),
  );

  return {
    path,
    stages,
    directModules: allModules.filter((module) => !module.stageId),
    allModules,
  };
}
