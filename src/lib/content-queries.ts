import type {
  LearningModuleData,
  LearningPathData,
  LearningStageData,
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

function sortByOrder<T extends OrderedEntity>(items: readonly T[]): T[] {
  return [...items].sort(
    (left, right) =>
      left.order - right.order || left.title.localeCompare(right.title, 'zh-CN'),
  );
}

export function getAvailablePathKinds(content: ValidatedContent): PathKind[] {
  return PATH_KINDS.filter((kind) =>
    content.paths.some((learningPath) => learningPath.kind === kind),
  );
}

export function getLearningPathSummaries(
  content: ValidatedContent,
  kind?: PathKind,
): LearningPathSummary[] {
  return sortByOrder(
    content.paths.filter((learningPath) => !kind || learningPath.kind === kind),
  ).map((path) => ({
    path,
    stageCount: content.stages.filter((stage) => stage.pathId === path.id).length,
    moduleCount: content.modules.filter((module) => module.pathId === path.id).length,
  }));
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
