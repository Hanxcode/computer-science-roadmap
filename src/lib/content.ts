import { existsSync } from 'node:fs';
import { checkAttachmentFiles } from './attachments.ts';
import { getCollection } from 'astro:content';

import { collectionSources } from '../content/sources.ts';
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
  const [paths, stages, modules, points, placements, resources, attachments] = await Promise.all([
    getCollection('paths'),
    getCollection('stages'),
    getCollection('modules'),
    getCollection('points'),
    getCollection('placements'),
    getCollection('resources'),
    existsSync(collectionSources.attachments.base) ? getCollection('attachments') : [],
  ]);

  const result = validateContent({
    paths: paths.map((entry) => ({ source: entry.filePath ?? entry.id, data: entry.data })),
    stages: stages.map((entry) => ({ source: entry.filePath ?? entry.id, data: entry.data })),
    modules: modules.map((entry) => ({ source: entry.filePath ?? entry.id, data: entry.data })),
    points: points.map((entry) => ({ source: entry.filePath ?? entry.id, data: entry.data, body: entry.body })),
    placements: placements.map((entry) => ({
      source: entry.filePath ?? entry.id,
      data: entry.data,
    })),
    resources: resources.map((entry) => ({ source: entry.filePath ?? entry.id, data: entry.data })),
    attachments: attachments.map((entry) => ({ source: entry.filePath ?? entry.id, data: entry.data })),
  });

  if (!result.ok) {
    throw new ContentValidationError(result.diagnostics);
  }

  const issues = await checkAttachmentFiles(process.cwd(), result.entities.attachments ?? []);
  if (issues.length) throw new ContentValidationError(issues);
  return result.entities;
}
