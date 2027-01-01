import { existsSync } from 'node:fs';
import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';

import {
  attachmentSchema,
  knowledgePointSchema,
  learningModuleSchema,
  learningPathSchema,
  learningResourceSchema,
  learningStageSchema,
  pathPlacementSchema,
} from './content/schemas.ts';

import { collectionSources } from './content/sources.ts';

const paths = defineCollection({
  loader: glob(collectionSources.paths),
  schema: learningPathSchema,
});

const stages = defineCollection({
  loader: glob(collectionSources.stages),
  schema: learningStageSchema,
});

const modules = defineCollection({
  loader: glob(collectionSources.modules),
  schema: learningModuleSchema,
});

const points = defineCollection({
  loader: glob(collectionSources.points),
  schema: knowledgePointSchema,
});

const placements = defineCollection({
  loader: glob(collectionSources.placements),
  schema: pathPlacementSchema,
});

const resources = defineCollection({
  loader: glob(collectionSources.resources),
  schema: learningResourceSchema,
});

const attachments = defineCollection({
  loader: existsSync(collectionSources.attachments.base)
    ? glob(collectionSources.attachments)
    : async () => [],
  schema: attachmentSchema,
});

export const collections = { paths, stages, modules, points, placements, resources, attachments };
