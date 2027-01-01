import { z } from 'astro/zod';
import { attachmentPaths } from './attachments.ts';

import {
  attachmentSchema,
  knowledgePointSchema,
  learningModuleSchema,
  learningPathSchema,
  learningResourceSchema,
  learningStageSchema,
  pathPlacementSchema,
  type AttachmentData,
  type KnowledgePointData,
  type LearningModuleData,
  type LearningPathData,
  type LearningResourceData,
  type LearningStageData,
  type PathPlacementData,
} from '../content/schemas.ts';

export interface RawContentEntry {
  source: string;
  data: unknown;
  body?: string;
}

export interface ContentSnapshot {
  paths: readonly RawContentEntry[];
  stages: readonly RawContentEntry[];
  modules: readonly RawContentEntry[];
  points: readonly RawContentEntry[];
  placements: readonly RawContentEntry[];
  resources?: readonly RawContentEntry[];
  attachments?: readonly RawContentEntry[];
}

export type ContentDiagnosticCode =
  | 'SCHEMA_INVALID'
  | 'ID_INVALID'
  | 'ID_DUPLICATE'
  | 'SLUG_INVALID'
  | 'SLUG_DUPLICATE'
  | 'OWNER_DANGLING'
  | 'OWNERSHIP_CONFLICT'
  | 'REFERENCE_DANGLING'
  | 'REFERENCE_INVALID'
  | 'REFERENCE_DUPLICATE'
  | 'ATTACHMENT_FILE_INVALID'
  | 'PLACEMENT_DUPLICATE'
  | 'PREREQUISITE_SELF'
  | 'PREREQUISITE_DUPLICATE'
  | 'PREREQUISITE_CYCLE'
  | 'RELATED_SELF'
  | 'RELATED_DUPLICATE'
  | 'RELATED_DIRECTION';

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
  points: KnowledgePointData[];
  placements: PathPlacementData[];
  resources: LearningResourceData[];
  attachments?: AttachmentData[];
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

const ENTITY_ID_PATTERN = /^(path|stage|module|point|resource|attachment):[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const URL_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const RESOURCE_TARGET_PREFIXES = ['path', 'stage', 'module', 'point'] as const;
type ResourceTargetKind = (typeof RESOURCE_TARGET_PREFIXES)[number];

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
  entries: readonly RawContentEntry[],
  seenIds: Map<string, string>,
  diagnostics: ContentDiagnostic[],
) {
  for (const entry of entries) {
    if (
      !entry.data || typeof entry.data !== 'object' ||
      !('id' in entry.data) || typeof entry.data.id !== 'string'
    ) continue;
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

function validatePlacements(
  paths: readonly ParsedEntry<LearningPathData>[],
  stages: readonly ParsedEntry<LearningStageData>[],
  modules: readonly ParsedEntry<LearningModuleData>[],
  points: readonly ParsedEntry<KnowledgePointData>[],
  placements: readonly ParsedEntry<PathPlacementData>[],
  diagnostics: ContentDiagnostic[],
) {
  const pathsById = new Map(paths.map((entry) => [entry.data.id, entry]));
  const stagesById = new Map(stages.map((entry) => [entry.data.id, entry]));
  const modulesById = new Map(modules.map((entry) => [entry.data.id, entry]));
  const pointIds = new Set(points.map((entry) => entry.data.id));
  const seenOccurrences = new Map<string, string>();

  for (const entry of placements) {
    const placement = entry.data;
    const path = pathsById.get(placement.pathId);

    if (!path) {
      diagnostics.push({
        code: 'OWNER_DANGLING',
        message: `placement for point "${placement.pointId}" references missing learning path "${placement.pathId}"`,
        source: entry.source,
        entityId: placement.pointId,
        field: 'pathId',
        relatedId: placement.pathId,
      });
    }

    const stage = placement.stageId ? stagesById.get(placement.stageId) : undefined;
    if (placement.stageId && !stage) {
      diagnostics.push({
        code: 'OWNER_DANGLING',
        message: `placement for point "${placement.pointId}" references missing learning stage "${placement.stageId}"`,
        source: entry.source,
        entityId: placement.pointId,
        field: 'stageId',
        relatedId: placement.stageId,
      });
    } else if (stage && path && stage.data.pathId !== placement.pathId) {
      diagnostics.push({
        code: 'OWNERSHIP_CONFLICT',
        message: `placement for point "${placement.pointId}" belongs to "${placement.pathId}", but stage "${stage.data.id}" belongs to "${stage.data.pathId}"`,
        source: entry.source,
        entityId: placement.pointId,
        field: 'stageId',
        relatedId: stage.data.id,
      });
    }

    const module = placement.moduleId ? modulesById.get(placement.moduleId) : undefined;
    if (placement.moduleId && !module) {
      diagnostics.push({
        code: 'OWNER_DANGLING',
        message: `placement for point "${placement.pointId}" references missing learning module "${placement.moduleId}"`,
        source: entry.source,
        entityId: placement.pointId,
        field: 'moduleId',
        relatedId: placement.moduleId,
      });
    } else if (module) {
      if (path && module.data.pathId !== placement.pathId) {
        diagnostics.push({
          code: 'OWNERSHIP_CONFLICT',
          message: `placement for point "${placement.pointId}" belongs to "${placement.pathId}", but module "${module.data.id}" belongs to "${module.data.pathId}"`,
          source: entry.source,
          entityId: placement.pointId,
          field: 'moduleId',
          relatedId: module.data.id,
        });
      } else if (
        path &&
        placement.stageId &&
        module.data.pathId === placement.pathId &&
        module.data.stageId !== placement.stageId
      ) {
        diagnostics.push({
          code: 'OWNERSHIP_CONFLICT',
          message: `placement for point "${placement.pointId}" declares stage "${placement.stageId}", but module "${module.data.id}" belongs to stage "${module.data.stageId ?? 'none'}"`,
          source: entry.source,
          entityId: placement.pointId,
          field: 'moduleId',
          relatedId: module.data.id,
        });
      }
    }

    if (!pointIds.has(placement.pointId)) {
      diagnostics.push({
        code: 'REFERENCE_DANGLING',
        message: `placement references missing knowledge point "${placement.pointId}"`,
        source: entry.source,
        entityId: placement.pointId,
        field: 'pointId',
        relatedId: placement.pointId,
      });
    }

    const occurrenceKey = `${placement.pathId}:${placement.pointId}`;
    const firstSource = seenOccurrences.get(occurrenceKey);
    if (firstSource) {
      diagnostics.push({
        code: 'PLACEMENT_DUPLICATE',
        message: `knowledge point "${placement.pointId}" appears more than once in path "${placement.pathId}" (also in ${firstSource})`,
        source: entry.source,
        entityId: placement.pointId,
        field: 'pointId',
        relatedId: firstSource,
      });
    } else {
      seenOccurrences.set(occurrenceKey, entry.source);
    }
  }
}

function validatePrerequisiteCycles(
  pointsById: Map<string, ParsedEntry<KnowledgePointData>>,
  diagnostics: ContentDiagnostic[],
) {
  const visited = new Set<string>();
  const stack: string[] = [];
  const onStack = new Set<string>();

  const visit = (pointId: string) => {
    visited.add(pointId);
    stack.push(pointId);
    onStack.add(pointId);

    const prerequisites = [...(pointsById.get(pointId)?.data.prerequisites ?? [])].sort();
    for (const prerequisiteId of prerequisites) {
      if (prerequisiteId === pointId || !pointsById.has(prerequisiteId)) continue;

      if (onStack.has(prerequisiteId)) {
        const cycleStart = stack.indexOf(prerequisiteId);
        const cycle = [...stack.slice(cycleStart), prerequisiteId];
        diagnostics.push({
          code: 'PREREQUISITE_CYCLE',
          message: `prerequisite cycle detected: ${cycle.join(' -> ')}`,
          source: pointsById.get(cycle[0])?.source ?? 'unknown',
          entityId: cycle[0],
          field: 'prerequisites',
          relatedId: prerequisiteId,
        });
      } else if (!visited.has(prerequisiteId)) {
        visit(prerequisiteId);
      }
    }

    stack.pop();
    onStack.delete(pointId);
  };

  for (const pointId of [...pointsById.keys()].sort()) {
    if (!visited.has(pointId)) visit(pointId);
  }
}

function validateRelations(
  points: readonly ParsedEntry<KnowledgePointData>[],
  diagnostics: ContentDiagnostic[],
) {
  const pointsById = new Map<string, ParsedEntry<KnowledgePointData>>();
  for (const entry of points) {
    if (!pointsById.has(entry.data.id)) pointsById.set(entry.data.id, entry);
  }

  for (const entry of points) {
    const point = entry.data;

    const seenPrerequisites = new Set<string>();
    for (const prerequisiteId of point.prerequisites) {
      if (prerequisiteId === point.id) {
        diagnostics.push({
          code: 'PREREQUISITE_SELF',
          message: `knowledge point "${point.id}" cannot be its own prerequisite`,
          source: entry.source,
          entityId: point.id,
          field: 'prerequisites',
          relatedId: prerequisiteId,
        });
        continue;
      }
      if (seenPrerequisites.has(prerequisiteId)) {
        diagnostics.push({
          code: 'PREREQUISITE_DUPLICATE',
          message: `knowledge point "${point.id}" declares prerequisite "${prerequisiteId}" more than once`,
          source: entry.source,
          entityId: point.id,
          field: 'prerequisites',
          relatedId: prerequisiteId,
        });
        continue;
      }
      seenPrerequisites.add(prerequisiteId);

      if (!pointsById.has(prerequisiteId)) {
        diagnostics.push({
          code: 'REFERENCE_DANGLING',
          message: `knowledge point "${point.id}" references missing prerequisite "${prerequisiteId}"`,
          source: entry.source,
          entityId: point.id,
          field: 'prerequisites',
          relatedId: prerequisiteId,
        });
      }
    }

    const seenRelated = new Set<string>();
    for (const relatedId of point.related) {
      if (relatedId === point.id) {
        diagnostics.push({
          code: 'RELATED_SELF',
          message: `knowledge point "${point.id}" cannot be related to itself`,
          source: entry.source,
          entityId: point.id,
          field: 'related',
          relatedId,
        });
        continue;
      }
      if (seenRelated.has(relatedId)) {
        diagnostics.push({
          code: 'RELATED_DUPLICATE',
          message: `knowledge point "${point.id}" declares related point "${relatedId}" more than once`,
          source: entry.source,
          entityId: point.id,
          field: 'related',
          relatedId,
        });
        continue;
      }
      seenRelated.add(relatedId);

      const other = pointsById.get(relatedId);
      if (!other) {
        diagnostics.push({
          code: 'REFERENCE_DANGLING',
          message: `knowledge point "${point.id}" references missing related point "${relatedId}"`,
          source: entry.source,
          entityId: point.id,
          field: 'related',
          relatedId,
        });
        continue;
      }

      if (point.id > relatedId) {
        diagnostics.push({
          code: 'RELATED_DIRECTION',
          message: `related relation between "${point.id}" and "${relatedId}" must be declared on "${relatedId}" (the smaller stable entity ID)`,
          source: entry.source,
          entityId: point.id,
          field: 'related',
          relatedId,
        });
        if (other.data.related.includes(point.id)) {
          diagnostics.push({
            code: 'RELATED_DUPLICATE',
            message: `related relation between "${point.id}" and "${relatedId}" is already declared on "${relatedId}"`,
            source: entry.source,
            entityId: point.id,
            field: 'related',
            relatedId,
          });
        }
      }
    }
  }

  validatePrerequisiteCycles(pointsById, diagnostics);
}

function validateAttachmentReferences(
  points: readonly ParsedEntry<KnowledgePointData>[],
  attachments: readonly ParsedEntry<AttachmentData>[],
  diagnostics: ContentDiagnostic[],
) {
  const available = new Set(attachments.map((entry) => entry.data.id));
  for (const { source, data } of points) {
    const seen = new Set<string>();
    for (const relatedId of data.attachmentIds ?? []) {
      const reference = { source, entityId: data.id, field: 'attachmentIds', relatedId };
      if (!relatedId.startsWith('attachment:') || !ENTITY_ID_PATTERN.test(relatedId)) {
        diagnostics.push({
          ...reference,
          code: 'REFERENCE_INVALID',
          message: `knowledge point "${data.id}" declares invalid attachment ID "${relatedId}"`,
        });
      } else if (seen.has(relatedId)) {
        diagnostics.push({
          ...reference,
          code: 'REFERENCE_DUPLICATE',
          message: `knowledge point "${data.id}" declares attachment "${relatedId}" more than once`,
        });
      } else if (!available.has(relatedId)) {
        diagnostics.push({
          ...reference,
          code: 'REFERENCE_DANGLING',
          message: `knowledge point "${data.id}" references missing attachment "${relatedId}"`,
        });
      }
      seen.add(relatedId);
    }
  }
}

function validateResourceTargets(
  resources: readonly ParsedEntry<LearningResourceData>[],
  targetIdsByKind: Record<ResourceTargetKind, ReadonlySet<string>>,
  diagnostics: ContentDiagnostic[],
) {
  for (const entry of resources) {
    const resource = entry.data;
    const seenTargets = new Set<string>();

    for (const targetId of resource.targets) {
      const [prefix] = targetId.split(':');
      const kind = RESOURCE_TARGET_PREFIXES.find((candidate) => candidate === prefix);

      if (!kind || !ENTITY_ID_PATTERN.test(targetId)) {
        diagnostics.push({
          code: 'REFERENCE_INVALID',
          message: `learning resource "${resource.id}" declares invalid target "${targetId}"; expected a path:, stage:, module:, or point: ID`,
          source: entry.source,
          entityId: resource.id,
          field: 'targets',
          relatedId: targetId,
        });
        continue;
      }

      if (seenTargets.has(targetId)) {
        diagnostics.push({
          code: 'REFERENCE_DUPLICATE',
          message: `learning resource "${resource.id}" declares target "${targetId}" more than once`,
          source: entry.source,
          entityId: resource.id,
          field: 'targets',
          relatedId: targetId,
        });
        continue;
      }
      seenTargets.add(targetId);

      if (!targetIdsByKind[kind].has(targetId)) {
        diagnostics.push({
          code: 'REFERENCE_DANGLING',
          message: `learning resource "${resource.id}" references missing ${kind} "${targetId}"`,
          source: entry.source,
          entityId: resource.id,
          field: 'targets',
          relatedId: targetId,
        });
      }
    }
  }
}

export function validateContent(snapshot: ContentSnapshot): ContentValidationResult {
  const diagnostics: ContentDiagnostic[] = [];
  const paths = parseEntries('path', snapshot.paths, learningPathSchema, diagnostics);
  const stages = parseEntries('stage', snapshot.stages, learningStageSchema, diagnostics);
  const modules = parseEntries('module', snapshot.modules, learningModuleSchema, diagnostics);
  const points = parseEntries('point', snapshot.points, knowledgePointSchema, diagnostics);
  const placements = parseEntries(
    'placement',
    snapshot.placements,
    pathPlacementSchema,
    diagnostics,
  );
  const resources = parseEntries(
    'resource',
    snapshot.resources ?? [],
    learningResourceSchema,
    diagnostics,
  );
  const attachments = parseEntries(
    'attachment',
    snapshot.attachments ?? [],
    attachmentSchema,
    diagnostics,
  );
  const seenIds = new Map<string, string>();

  validateEntityIds('path', 'path', paths, seenIds, diagnostics);
  validateEntityIds('stage', 'stage', stages, seenIds, diagnostics);
  validateEntityIds('module', 'module', modules, seenIds, diagnostics);
  validateEntityIds('point', 'point', points, seenIds, diagnostics);
  validateEntityIds('resource', 'resource', resources, seenIds, diagnostics);
  validateEntityIds('attachment', 'attachment', snapshot.attachments ?? [], seenIds, diagnostics);
  validateEntitySlugs('path', paths, (path) => path.kind, diagnostics);
  validateEntitySlugs('stage', stages, (stage) => stage.pathId, diagnostics);
  validateEntitySlugs(
    'module',
    modules,
    (module) => `${module.pathId}:${module.stageId ?? 'direct'}`,
    diagnostics,
  );
  validateEntitySlugs('point', points, () => 'knowledge', diagnostics);
  validateOwnership(paths, stages, modules, diagnostics);
  validatePlacements(paths, stages, modules, points, placements, diagnostics);
  validateRelations(points, diagnostics);
  validateAttachmentReferences(points, attachments, diagnostics);
  const knownPaths = new Set(attachments.map(({ data }) => data.path));
  for (const entry of snapshot.points) {
    for (const path of attachmentPaths(entry.body ?? '')) {
      if (!knownPaths.has(path)) {
        diagnostics.push({ code: 'REFERENCE_DANGLING', source: entry.source, field: 'body',
          message: `知识点正文引用了未登记的附件 ${path}。` });
      }
    }
  }
  validateResourceTargets(
    resources,
    {
      path: new Set(paths.map((entry) => entry.data.id)),
      stage: new Set(stages.map((entry) => entry.data.id)),
      module: new Set(modules.map((entry) => entry.data.id)),
      point: new Set(points.map((entry) => entry.data.id)),
    },
    diagnostics,
  );

  const entities: ValidatedContent = {
    paths: paths.map((entry) => entry.data),
    stages: stages.map((entry) => entry.data),
    modules: modules.map((entry) => entry.data),
    points: points.map((entry) => entry.data),
    placements: placements.map((entry) => entry.data),
    resources: resources.map((entry) => entry.data),
    attachments: attachments.map((entry) => entry.data),
  };

  return {
    ok: diagnostics.length === 0,
    diagnostics,
    entities,
  };
}
