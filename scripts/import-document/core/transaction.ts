import { link, mkdir, mkdtemp, realpath, rename, rm, rmdir, unlink, writeFile } from 'node:fs/promises';
import { join, posix } from 'node:path';
import { digest, type Baseline } from './plan.ts';
import { baselineFor, resolveTarget } from './workspace.ts';

export interface FileChange extends Baseline {
  content: Uint8Array;
}

async function removeIfEmpty(root: string, path: string): Promise<void> {
  const directory = await resolveTarget(root, path);
  try {
    await rmdir(directory);
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code !== 'ENOTEMPTY' && code !== 'ENOENT') throw error;
  }
}

export async function withWorkspaceLock<T>(workspace: string, operation: () => Promise<T>): Promise<T> {
  const lock = join(workspace, '.import-document.lock');
  try {
    await mkdir(lock);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      throw new Error('工作区正在导入，请稍后重新预览。', { cause: error });
    }
    throw error;
  }
  try {
    return await operation();
  } finally {
    await rmdir(lock);
  }
}

export async function writeTransaction(
  workspace: string,
  changes: readonly FileChange[],
  beforeWrite?: (path: string, index: number) => void | Promise<void>,
): Promise<void> {
  const root = await realpath(workspace);
  const staging = await mkdtemp(join(root, '.import-'));
  const undo: Array<() => Promise<void>> = [];
  try {
    for (const [index, change] of changes.entries()) {
      const { path, content } = change;
      const staged = join(staging, String(index));
      const backup = join(staging, `${index}.bak`);
      await writeFile(staged, content, { flag: 'wx' });
      const target = await resolveTarget(root, path);
      let parent = '';
      for (const part of path.split('/').slice(0, -1)) {
        parent = posix.join(parent, part);
        const directory = parent;
        const created = await mkdir(join(root, directory), { recursive: true });
        if (created) undo.push(() => removeIfEmpty(root, directory));
      }
      await beforeWrite?.(path, index);
      const current = await baselineFor(root, path);
      if (current.digest !== change.digest) throw new Error(`目标 ${path} 已变化，请重新预览。`);
      if (change.digest === null) {
        // link 发布完整文件，目标已存在时由文件系统拒绝覆盖。
        await link(staged, target);
      } else {
        await link(target, backup);
        await rename(staged, target);
      }
      undo.push(async () => {
        if ((await baselineFor(root, path)).digest !== digest(content)) {
          throw new Error(`目标 ${path} 已再次变化，无法回滚。`);
        }
        if (change.digest === null) await unlink(target);
        else await rename(backup, target);
      });
    }
  } catch (error) {
    const errors: unknown[] = [];
    for (const rollback of undo.reverse()) {
      await rollback().catch((failure) => errors.push(failure));
    }
    if (errors.length) {
      throw new AggregateError([error, ...errors], `导入回滚失败，请检查备份目录 ${staging}。`);
    }
    await rm(staging, { recursive: true, force: true });
    throw error;
  }
  await rm(staging, { recursive: true, force: true });
}
