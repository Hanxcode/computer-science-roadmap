// 生成工单 20 本地界面原型使用的合成中文样例。所有内容均为合成值，不包含真实用户文档。
import { createHash } from 'node:crypto';
import { mkdir, copyFile, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PROTOTYPE_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const FIXTURES = join(PROTOTYPE_DIR, '..', 'fixtures');
const SELECTION = join(FIXTURES, 'selection');
const PDF_FIXTURES = join(ROOT, 'docs/pdf-proof/fixtures');
const DOCX_FIXTURES = join(ROOT, 'docs/docx-proof/fixtures');

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

const markdown = [
  '# 合成事务笔记',
  '',
  '这是一份仅用于工单 20 本地界面原型验证的合成 Markdown 文档。',
  '',
  '## 相对附件',
  '',
  '![合成示意图](./diagram.png)',
  '',
  '- 数据只在隔离临时工作区中验证。',
  '- 原始文件默认仅留在本机。',
  '',
  '| 状态 | 含义 |',
  '| --- | --- |',
  '| 草稿 | 尚未确认 |',
  '',
].join('\n');

const text = [
  '合成文本笔记',
  '',
  '这是用于本地界面原型的纯文本样例。',
  '',
  '确认写入前不应修改工作区。',
  '',
].join('\n');

const conflict = [
  '# 冲突示例',
  '',
  '该文件与隔离工作区中已有知识点使用相同的规范地址，预览应默认阻断。',
  '',
].join('\n');

const plainFiles = [
  {
    file: 'markdown-demo.md',
    role: 'source',
    format: 'markdown',
    features: ['chinese-heading', 'paragraph', 'list', 'simple-table', 'relative-image'],
    content: markdown,
  },
  {
    file: 'text-demo.txt',
    role: 'source',
    format: 'txt',
    features: ['chinese-heading', 'paragraph'],
    content: text,
  },
  {
    file: 'conflict-demo.md',
    role: 'source',
    format: 'markdown',
    features: ['target-conflict'],
    content: conflict,
  },
  {
    file: 'diagram.png',
    role: 'companion',
    format: 'png',
    features: ['relative-markdown-attachment'],
    content: PNG_1X1,
  },
];

const copiedFiles = [
  {
    file: 'pdf-demo.pdf',
    role: 'source',
    format: 'pdf',
    features: ['preserved-basic-text-pdf', 'embedded-image', 'embedded-text-attachment'],
    source: join(PDF_FIXTURES, 'preserved-basic.pdf'),
  },
  {
    file: 'docx-demo.docx',
    role: 'source',
    format: 'docx',
    features: ['preserved-basic-docx', 'inline-image'],
    source: join(DOCX_FIXTURES, 'preserved-basic.docx'),
  },
  {
    file: 'blocked-docx.docx',
    role: 'source',
    format: 'docx',
    features: ['unsupported-revision', 'unsupported-equation', 'unsupported-footnote'],
    source: join(DOCX_FIXTURES, 'unsupported-content.docx'),
  },
];

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

await mkdir(SELECTION, { recursive: true });

const entries = [];
for (const item of plainFiles) {
  const bytes = typeof item.content === 'string' ? Buffer.from(item.content, 'utf8') : item.content;
  await writeFile(join(SELECTION, item.file), bytes);
  entries.push({
    file: item.file,
    path: `selection/${item.file}`,
    role: item.role,
    format: item.format,
    features: item.features,
    origin: 'synthetic',
    bytes: bytes.length,
    sha256: sha256(bytes),
  });
}
for (const item of copiedFiles) {
  const bytes = await readFile(item.source);
  await copyFile(item.source, join(SELECTION, item.file));
  entries.push({
    file: item.file,
    path: `selection/${item.file}`,
    role: item.role,
    format: item.format,
    features: item.features,
    origin: item.source.slice(ROOT.length).replace(/\\/g, '/'),
    bytes: bytes.length,
    sha256: sha256(bytes),
  });
}

entries.sort((a, b) => a.file.localeCompare(b.file, 'en'));
const manifest = {
  version: 1,
  synthetic: true,
  generatedBy: 'docs/local-ui-proof/prototype/generate-fixtures.mjs',
  description: '工单 20 本地界面原型合成样例：Markdown、TXT、PDF、DOCX 与相对附件，唯一冲突与阻断样例。',
  files: entries,
};
await writeFile(join(FIXTURES, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(`Wrote ${entries.length} fixtures to ${SELECTION}`);
