import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export const SEEDED_CONFLICT_TARGET = 'src/content/points/conflict-demo.md';

const SEEDED_CONFLICT = [
  '---',
  'id: "point:conflict-demo"',
  'slug: "conflict-demo"',
  'title: "已有冲突示例"',
  'summary: "合成冲突样例，用于验证目标已存在时默认阻止写入。"',
  'difficulty: "入门"',
  'prerequisites: []',
  'related: []',
  '---',
  '',
  '已有正文。仅用于隔离临时工作区的冲突验证。',
  '',
].join('\n');

export async function seedConflictWorkspace(workspace) {
  const target = join(workspace, SEEDED_CONFLICT_TARGET);
  await mkdir(join(workspace, 'src/content/points'), { recursive: true });
  await writeFile(target, SEEDED_CONFLICT);
  return { workspace, seededFile: SEEDED_CONFLICT_TARGET, seededContent: SEEDED_CONFLICT };
}
