import { AsyncLocalStorage } from 'node:async_hooks';
import { link, mkdir, mkdtemp, readFile, realpath, rename, rm, rmdir, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { digest, type Baseline } from './plan.ts';
import { baselineFor, resolveTarget } from './workspace.ts';

export interface FileChange extends Baseline {
  content: Uint8Array;
}

// Scope injected disk failures to the transaction under test, including concurrent callers.
export const duringWrites = new AsyncLocalStorage<(path: string, index: number) => void | Promise<void>>();

async function removeIfEmpty(root: string, path: string): Promise<void> {
  const directory = await resolveTarget(root, path);
  try {
    await rmdir(directory);
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code !== 'ENOTEMPTY' && code !== 'ENOENT') throw error;
  }
}

export async function withWorkspaceLock<T>(
  workspace: string, operation: () => Promise<T>, warnings: string[],
): Promise<T> {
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
    await rmdir(lock).catch(() => warnings.push('无法清理 .import-document.lock，请在下次导入前检查锁目录。'));
  }
}

export async function writeTransaction(
  workspace: string,
  changes: readonly FileChange[],
  warnings: string[],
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
      const parts = path.split('/');
      for (let depth = 1; depth < parts.length; depth++) {
        const directory = parts.slice(0, depth).join('/');
        const created = await mkdir(join(root, directory), { recursive: true });
        if (created) undo.push(() => removeIfEmpty(root, directory));
      }
      await duringWrites.getStore()?.(path, index);
      const current = await baselineFor(root, path);
      const conflict = `目标 ${path} 已变化，请重新预览。`;
      if (current.digest !== change.digest) throw new Error(conflict);
      try {
        if (change.digest !== null) {
          // Validate the version we actually moved, including edits since the baseline check.
          await rename(target, backup);
          undo.push(async () => link(backup, await resolveTarget(root, path)));
          if (digest(await readFile(backup)) !== change.digest) throw new Error(conflict);
        }
        // Exclusive publication also protects a file created while its predecessor was moved.
        await link(staged, target);
      } catch (error) {
        const { code } = error as NodeJS.ErrnoException;
        if (code === 'EEXIST' || code === 'ENOENT') throw new Error(conflict, { cause: error });
        throw error;
      }
      undo.push(async () => {
        if ((await baselineFor(root, path)).digest !== digest(content)) {
          throw new Error(`目标 ${path} 已再次变化，无法回滚。`);
        }
        await unlink(target);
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
  await rm(staging, { recursive: true, force: true, maxRetries: 2 }).catch(() => {
    warnings.push(`已完成写入，无法清理临时目录 ${staging}。`);
  });
}
