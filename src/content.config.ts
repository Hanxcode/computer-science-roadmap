import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';

import {
  knowledgePointSchema,
  learningModuleSchema,
  learningPathSchema,
  learningResourceSchema,
  learningStageSchema,
  pathPlacementSchema,
} from './content/schemas.ts';

const paths = defineCollection({
  loader: glob({ pattern: '*.json', base: './src/content/paths' }),
  schema: learningPathSchema,
});

const stages = defineCollection({
  loader: glob({ pattern: '*.json', base: './src/content/stages' }),
  schema: learningStageSchema,
});

const modules = defineCollection({
  loader: glob({ pattern: '*.json', base: './src/content/modules' }),
  schema: learningModuleSchema,
});

const points = defineCollection({
  loader: glob({ pattern: '*.md', base: './src/content/points' }),
  schema: knowledgePointSchema,
});

const placements = defineCollection({
  loader: glob({ pattern: '*.json', base: './src/content/placements' }),
  schema: pathPlacementSchema,
});

const resources = defineCollection({
  loader: glob({ pattern: '*.json', base: './src/content/resources' }),
  schema: learningResourceSchema,
});

export const collections = { paths, stages, modules, points, placements, resources };
