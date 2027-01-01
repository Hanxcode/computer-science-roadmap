import { z } from 'astro/zod';

import { PATH_KINDS } from '../lib/path-kinds.ts';
import { DIFFICULTIES, LEARNING_PRIORITIES } from '../lib/point-taxonomy.ts';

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

export const knowledgePointSchema = z
  .object({
    id: entityName,
    slug: entityName,
    title: entityName,
    summary: entityName,
    difficulty: z.enum(DIFFICULTIES),
    prerequisites: z.array(entityName).default([]),
    related: z.array(entityName).default([]),
  })
  .strict();

export const pathPlacementSchema = z
  .object({
    pathId: entityName,
    stageId: entityName.optional(),
    moduleId: entityName.optional(),
    pointId: entityName,
    order: z.number().int().positive(),
    priority: z.enum(LEARNING_PRIORITIES),
  })
  .strict();

export const RESOURCE_TYPES = [
  '官方文档',
  '视频课程',
  '技术书籍',
  '开源项目',
  '技术博客',
  '在线教程',
] as const;

export type ResourceType = (typeof RESOURCE_TYPES)[number];

const externalUrl = z.string().trim().refine((value) => {
  try {
    const url = new URL(value);
    return (url.protocol === 'https:' || url.protocol === 'http:') && Boolean(url.hostname);
  } catch {
    return false;
  }
}, 'must be an external http(s) URL');

export const learningResourceSchema = z
  .object({
    id: entityName,
    title: entityName,
    type: z.enum(RESOURCE_TYPES),
    url: externalUrl,
    summary: entityName,
    tags: z.array(entityName).min(1),
    language: entityName.optional(),
    targets: z.array(entityName).min(1),
  })
  .strict();

export type LearningPathData = z.infer<typeof learningPathSchema>;
export type LearningStageData = z.infer<typeof learningStageSchema>;
export type LearningModuleData = z.infer<typeof learningModuleSchema>;
export type KnowledgePointData = z.infer<typeof knowledgePointSchema>;
export type PathPlacementData = z.infer<typeof pathPlacementSchema>;
export type LearningResourceData = z.infer<typeof learningResourceSchema>;
