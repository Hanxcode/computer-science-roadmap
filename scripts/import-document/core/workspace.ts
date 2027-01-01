import { readFile, stat } from 'node:fs/promises';
import { glob } from 'tinyglobby';
import { join, posix } from 'node:path';
import { parseFrontmatter } from 'astro/markdown';
import { collectionSources } from '../../../src/content/sources.ts';
import type { ContentSnapshot, RawContentEntry } from '../../../src/lib/content-integrity.ts';
import { digest, type Baseline } from './plan.ts';

export async function baselineFor(workspace: string, path: string): Promise<Baseline> {
  try {
    return { path, digest: digest(await readFile(join(workspace, path))) };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { path, digest: null };
    throw new Error(`无法读取目标文件 ${path}`, { cause: error });
  }
}

export async function readWorkspace(workspace: string): Promise<ContentSnapshot> {
  const root = await stat(workspace).catch(() => null);
  if (!root?.isDirectory()) throw new Error('请指定可读取的工作区目录。');

  async function readCollection(key: keyof typeof collectionSources): Promise<RawContentEntry[]> {
    const { base, pattern } = collectionSources[key];
    const files = await glob(pattern, { cwd: join(workspace, base), expandDirectories: false });
    return Promise.all(files.sort().map(async (file) => {
      const source = posix.join(base, file);
      try {
        const text = await readFile(join(workspace, source), 'utf8');
        const data = key === 'points' ? parseFrontmatter(text).frontmatter : JSON.parse(text);
        return { source, data };
      } catch (error) {
        throw new Error(`无法读取内容集合文件 ${source}`, { cause: error });
      }
    }));
  }
  const [paths, stages, modules, points, placements, resources] = await Promise.all([
    readCollection('paths'), readCollection('stages'), readCollection('modules'),
    readCollection('points'), readCollection('placements'), readCollection('resources'),
  ]);
  return { paths, stages, modules, points, placements, resources };
}
