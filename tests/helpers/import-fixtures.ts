import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyImport } from '../../scripts/import-document/core/apply.ts';
import { previewImport } from '../../scripts/import-document/core/preview.ts';

export const selection = fileURLToPath(new URL('../../docs/local-ui-proof/fixtures/selection/', import.meta.url));

export function confirmAll(entries: readonly { index: number; plan: { integrity: string } }[]) {
  return entries.map(({ index, plan }) => ({ index, state: 'confirmed' as const, integrity: plan.integrity }));
}

export async function seedConflictWorkspace(workspace: string) {
  await mkdir(workspace, { recursive: true });
  const plan = await previewImport(join(selection, 'text-demo.txt'), { workspace, slug: 'conflict-demo' });
  await applyImport(plan, { workspace, confirm: plan.integrity });
  const seededContent = await readFile(join(workspace, plan.target), 'utf8');
  return { seededFile: plan.target, seededContent };
}
