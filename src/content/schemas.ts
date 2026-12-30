import { z } from 'astro/zod';

import { PATH_KINDS } from '../lib/path-kinds.ts';

const entityName = z.string().trim().min(1);

export const learningPathSchema = z
  .object({
    id: entityName,
    slug: entityName,
    kind: z.enum(PATH_KINDS),
    title: entityName,
    summary: entityName,
    order: z.number().int().positive(),
  })
  .strict();

export const learningStageSchema = z
  .object({
    id: entityName,
    slug: entityName,
    pathId: entityName,
    title: entityName,
    goal: entityName,
    order: z.number().int().positive(),
  })
  .strict();

export const learningModuleSchema = z
  .object({
    id: entityName,
    slug: entityName,
    pathId: entityName,
    stageId: entityName.optional(),
    title: entityName,
    summary: entityName,
    order: z.number().int().positive(),
  })
  .strict();

export type LearningPathData = z.infer<typeof learningPathSchema>;
export type LearningStageData = z.infer<typeof learningStageSchema>;
export type LearningModuleData = z.infer<typeof learningModuleSchema>;
