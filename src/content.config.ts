import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';

import {
  learningModuleSchema,
  learningPathSchema,
  learningStageSchema,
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

export const collections = { paths, stages, modules };
