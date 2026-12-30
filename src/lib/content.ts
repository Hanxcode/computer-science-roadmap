import { getCollection } from 'astro:content';

import {
  validateContent,
  type ContentDiagnostic,
  type ValidatedContent,
} from './content-integrity.ts';

export class ContentValidationError extends Error {
  readonly diagnostics: ContentDiagnostic[];

  constructor(diagnostics: ContentDiagnostic[]) {
    const details = diagnostics
      .map((diagnostic) => `[${diagnostic.code}] ${diagnostic.source}: ${diagnostic.message}`)
      .join('\n');
    super(`Content integrity validation failed:\n${details}`);
    this.name = 'ContentValidationError';
    this.diagnostics = diagnostics;
  }
}

export async function loadValidatedContent(): Promise<ValidatedContent> {
  const [paths, stages, modules, points, placements, resources] = await Promise.all([
    getCollection('paths'),
    getCollection('stages'),
    getCollection('modules'),
    getCollection('points'),
    getCollection('placements'),
    getCollection('resources'),
  ]);

  const result = validateContent({
    paths: paths.map((entry) => ({ source: entry.filePath ?? entry.id, data: entry.data })),
    stages: stages.map((entry) => ({ source: entry.filePath ?? entry.id, data: entry.data })),
    modules: modules.map((entry) => ({ source: entry.filePath ?? entry.id, data: entry.data })),
    points: points.map((entry) => ({ source: entry.filePath ?? entry.id, data: entry.data })),
    placements: placements.map((entry) => ({
      source: entry.filePath ?? entry.id,
      data: entry.data,
    })),
    resources: resources.map((entry) => ({ source: entry.filePath ?? entry.id, data: entry.data })),
  });

  if (!result.ok) {
    throw new ContentValidationError(result.diagnostics);
  }

  return result.entities;
}
