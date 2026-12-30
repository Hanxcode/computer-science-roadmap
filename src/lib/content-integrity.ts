import { z } from 'astro/zod';

import {
  learningModuleSchema,
  learningPathSchema,
  learningStageSchema,
  type LearningModuleData,
  type LearningPathData,
  type LearningStageData,
} from '../content/schemas.ts';

export interface RawContentEntry {
  source: string;
  data: unknown;
}

export interface ContentSnapshot {
  paths: readonly RawContentEntry[];
  stages: readonly RawContentEntry[];
  modules: readonly RawContentEntry[];
}

export type ContentDiagnosticCode =
  | 'SCHEMA_INVALID'
  | 'ID_INVALID'
  | 'ID_DUPLICATE'
  | 'SLUG_INVALID'
  | 'SLUG_DUPLICATE'
  | 'OWNER_DANGLING'
  | 'OWNERSHIP_CONFLICT';

export interface ContentDiagnostic {
  code: ContentDiagnosticCode;
  message: string;
  source: string;
  entityId?: string;
  field?: string;
  relatedId?: string;
}

export interface ValidatedContent {
  paths: LearningPathData[];
  stages: LearningStageData[];
  modules: LearningModuleData[];
}

export interface ContentValidationResult {
  ok: boolean;
  diagnostics: ContentDiagnostic[];
  entities: ValidatedContent;
}

interface ParsedEntry<T> {
  source: string;
  data: T;
}

const ENTITY_ID_PATTERN = /^(path|stage|module):[a-z0-9]+(?:-[a-z0-9]+)*$/;
const URL_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function parseEntries<T>(
  collection: string,
  entries: readonly RawContentEntry[],
  schema: z.ZodType<T>,
  diagnostics: ContentDiagnostic[],
): ParsedEntry<T>[] {
  const parsedEntries: ParsedEntry<T>[] = [];

  for (const entry of entries) {
    const parsed = schema.safeParse(entry.data);

    if (parsed.success) {
      parsedEntries.push({ source: entry.source, data: parsed.data });
      continue;
    }

    for (const issue of parsed.error.issues) {
      const field = issue.path.length > 0 ? issue.path.join('.') : undefined;
      diagnostics.push({
        code: 'SCHEMA_INVALID',
        message: `${collection} content is invalid${field ? ` at ${field}` : ''}: ${issue.message}`,
        source: entry.source,
        field,
      });
    }
  }

  return parsedEntries;
}

function validateEntityIds(
  collection: string,
  expectedPrefix: string,
  entries: readonly ParsedEntry<{ id: string }>[],
  seenIds: Map<string, string>,
  diagnostics: ContentDiagnostic[],
) {
  for (const entry of entries) {
    const { id } = entry.data;
    const firstSource = seenIds.get(id);

    if (!ENTITY_ID_PATTERN.test(id) || !id.startsWith(`${expectedPrefix}:`)) {
      diagnostics.push({
        code: 'ID_INVALID',
        message: `${collection} ID "${id}" must use the "${expectedPrefix}:" prefix and kebab-case slug`,
        source: entry.source,
        entityId: id,
        field: 'id',
      });
    }

    if (firstSource) {
      diagnostics.push({
        code: 'ID_DUPLICATE',
        message: `${collection} ID "${id}" is also declared in ${firstSource}`,
        source: entry.source,
        entityId: id,
        field: 'id',
        relatedId: firstSource,
      });
    } else {
      seenIds.set(id, entry.source);
    }
  }
}

function validateEntitySlugs<T extends { id: string; slug: string }>(
  collection: string,
  entries: readonly ParsedEntry<T>[],
  getScope: (entry: T) => string,
  diagnostics: ContentDiagnostic[],
) {
  const seenSlugs = new Map<string, string>();

  for (const entry of entries) {
    const { id, slug } = entry.data;
    const scope = getScope(entry.data);
    const scopedSlug = `${scope}:${slug}`;
    const firstSource = seenSlugs.get(scopedSlug);

    if (!URL_SLUG_PATTERN.test(slug)) {
      diagnostics.push({
        code: 'SLUG_INVALID',
        message: `${collection} slug "${slug}" must be lowercase kebab-case`,
        source: entry.source,
        entityId: id,
        field: 'slug',
      });
    }

    if (firstSource) {
      diagnostics.push({
        code: 'SLUG_DUPLICATE',
        message: `${collection} slug "${slug}" is also used in ${firstSource} within the same route scope`,
        source: entry.source,
        entityId: id,
        field: 'slug',
        relatedId: firstSource,
      });
    } else {
      seenSlugs.set(scopedSlug, entry.source);
    }
  }
}

function validateOwnership(
  paths: readonly ParsedEntry<LearningPathData>[],
  stages: readonly ParsedEntry<LearningStageData>[],
  modules: readonly ParsedEntry<LearningModuleData>[],
  diagnostics: ContentDiagnostic[],
) {
  const pathIds = new Set(paths.map((entry) => entry.data.id));
  const stagesById = new Map(stages.map((entry) => [entry.data.id, entry]));

  for (const entry of stages) {
    const { id, pathId } = entry.data;

    if (!pathIds.has(pathId)) {
      diagnostics.push({
        code: 'OWNER_DANGLING',
        message: `stage "${id}" references missing learning path "${pathId}"`,
        source: entry.source,
        entityId: id,
        field: 'pathId',
        relatedId: pathId,
      });
    }
  }

  for (const entry of modules) {
    const { id, pathId, stageId } = entry.data;

    if (!pathIds.has(pathId)) {
      diagnostics.push({
        code: 'OWNER_DANGLING',
        message: `module "${id}" references missing learning path "${pathId}"`,
        source: entry.source,
        entityId: id,
        field: 'pathId',
        relatedId: pathId,
      });
    }

    if (!stageId) continue;

    const stage = stagesById.get(stageId);
    if (!stage) {
      diagnostics.push({
        code: 'OWNER_DANGLING',
        message: `module "${id}" references missing learning stage "${stageId}"`,
        source: entry.source,
        entityId: id,
        field: 'stageId',
        relatedId: stageId,
      });
      continue;
    }

    if (stage.data.pathId !== pathId) {
      diagnostics.push({
        code: 'OWNERSHIP_CONFLICT',
        message: `module "${id}" belongs to "${pathId}", but stage "${stageId}" belongs to "${stage.data.pathId}"`,
        source: entry.source,
        entityId: id,
        field: 'stageId',
        relatedId: stageId,
      });
    }
  }
}

export function validateContent(snapshot: ContentSnapshot): ContentValidationResult {
  const diagnostics: ContentDiagnostic[] = [];
  const paths = parseEntries('path', snapshot.paths, learningPathSchema, diagnostics);
  const stages = parseEntries('stage', snapshot.stages, learningStageSchema, diagnostics);
  const modules = parseEntries('module', snapshot.modules, learningModuleSchema, diagnostics);
  const seenIds = new Map<string, string>();

  validateEntityIds('path', 'path', paths, seenIds, diagnostics);
  validateEntityIds('stage', 'stage', stages, seenIds, diagnostics);
  validateEntityIds('module', 'module', modules, seenIds, diagnostics);
  validateEntitySlugs('path', paths, (path) => path.kind, diagnostics);
  validateEntitySlugs('stage', stages, (stage) => stage.pathId, diagnostics);
  validateEntitySlugs(
    'module',
    modules,
    (module) => `${module.pathId}:${module.stageId ?? 'direct'}`,
    diagnostics,
  );
  validateOwnership(paths, stages, modules, diagnostics);

  const entities: ValidatedContent = {
    paths: paths.map((entry) => entry.data),
    stages: stages.map((entry) => entry.data),
    modules: modules.map((entry) => entry.data),
  };

  return {
    ok: diagnostics.length === 0,
    diagnostics,
    entities,
  };
}
