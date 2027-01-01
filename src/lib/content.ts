import { existsSync } from 'node:fs';
import { lstat } from 'node:fs/promises';
import { resolve } from 'node:path';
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
    points: points.map((entry) => ({ source: entry.filePath ?? entry.id, data: entry.data })),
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

  if (attachments.length > 0) {
    const root = process.cwd();
    for (const directory of ['public', 'public/attachments']) {
      const status = await lstat(resolve(root, directory)).catch(() => null);
      if (!status?.isDirectory()) {
        throw new ContentValidationError([{
          code: 'ATTACHMENT_FILE_INVALID',
          source: directory,
          message: 'Expected a public attachment directory without symbolic links',
        }]);
      }
    }
    for (const { data, filePath } of attachments) {
      const file = await lstat(resolve(root, data.path)).catch(() => null);
      if (!file?.isFile() || file.size !== data.size) {
        result.diagnostics.push({
          code: 'ATTACHMENT_FILE_INVALID',
          source: filePath ?? data.path,
          entityId: data.id,
          field: file?.isFile() ? 'size' : 'path',
          message: `Expected a regular file at ${data.path} with ${data.size} bytes`,
        });
      }
    }
    if (result.diagnostics.length) throw new ContentValidationError(result.diagnostics);
  }

  return result.entities;
}
