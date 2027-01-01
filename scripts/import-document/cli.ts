import { parseArgs } from 'node:util';
import { DIFFICULTIES } from '../../src/lib/point-taxonomy.ts';
import { previewImport, type PreviewOptions } from './core/preview.ts';

const help = `用法：node scripts/import-document/cli.ts preview <文件> [选项]
只读预览单个 Markdown 或 TXT 文件，将导入计划以 JSON 输出到标准输出。
选项：--workspace <目录> --id <point:slug> --slug <slug> --title <标题>
      --summary <简介> --difficulty <${DIFFICULTIES.join('|')}> --help
退出码：0 就绪，1 有警告，2 已阻断或参数错误。`;

try {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: 'boolean' },
      workspace: { type: 'string' },
      id: { type: 'string' },
      slug: { type: 'string' },
      title: { type: 'string' },
      summary: { type: 'string' },
      difficulty: { type: 'string' },
    },
  });
  const [command, file] = positionals;
  const { help: showHelp, difficulty, ...options } = values;
  if (showHelp) {
    console.log(help);
  } else if (command !== 'preview' || !file || positionals.length !== 2) {
    throw new Error(help);
  } else {
    const level = DIFFICULTIES.find((value) => value === difficulty);
    if (difficulty !== undefined && !level) {
      throw new Error(`--difficulty 请选择${DIFFICULTIES.join('、')}。`);
    }
    const previewOptions: PreviewOptions = { ...options, difficulty: level };
    const plan = await previewImport(file, previewOptions);
    console.log(JSON.stringify(plan, null, 2));
    process.exitCode = { ready: 0, warning: 1, blocked: 2 }[plan.status];
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 2;
}
