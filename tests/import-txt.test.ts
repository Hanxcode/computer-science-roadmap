import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { marked } from 'marked';
import { DomUtils, parseDocument } from 'htmlparser2';
import { previewImport } from '../scripts/import-document/core/preview.ts';

async function previewText(t: TestContext, bytes: Uint8Array) {
  const workspace = await mkdtemp(join(tmpdir(), 'roadmap-txt-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  const file = join(workspace, '读书笔记.txt');
  await writeFile(file, bytes);
  const plan = await previewImport(file, { workspace });
  assert.deepEqual(await readdir(workspace), ['读书笔记.txt']);
  assert.deepEqual(await readFile(file), bytes);
  return plan;
}

test('TXT 从带 BOM 的 UTF-8 文件识别独立短标题并保留中文段落', async (t) => {
  const bytes = Buffer.from('\uFEFF事务隔离\r\n\r\n同一事务内重复读取。\r\n\r\n比较两次结果。');
  const plan = await previewText(t, bytes);
  assert.equal(plan.format, 'txt');
  assert.equal(plan.status, 'ready');
  assert.equal(plan.fidelity, 'preserved');
  assert.equal(plan.encoding, 'utf-8');
  assert.equal(plan.draft.title, '事务隔离');
  assert.equal(plan.draft.summary, '同一事务内重复读取。');
  assert.equal(plan.markdown, '# 事务隔离\n\n同一事务内重复读取。\n\n比较两次结果。');
  assert.deepEqual(plan.diagnostics, []);
});

for (const encoding of ['utf-16le', 'utf-16be']) {
  test('TXT 根据 BOM 识别 ' + encoding + ' 并保留中文及扩展汉字', async (t) => {
    const bytes = Buffer.from('\uFEFF汉字编码\n\n编码示例为𠀀。', 'utf16le');
    if (encoding === 'utf-16be') bytes.swap16();
    const plan = await previewText(t, bytes);
    assert.equal(plan.encoding, encoding);
    assert.equal(plan.fidelity, 'preserved');
    assert.equal(plan.markdown, '# 汉字编码\n\n编码示例为𠀀。');
  });
}

test('TXT 识别包含四字节汉字的 GB18030 文件', async (t) => {
  const bytes = Buffer.from('babad7d6b1e0c2eb0a0ab1e0c2ebcabec0fdceaa95328236a1a3', 'hex');
  const plan = await previewText(t, bytes);
  assert.equal(plan.encoding, 'gb18030');
  assert.equal(plan.fidelity, 'preserved');
  assert.equal(plan.markdown, '# 汉字编码\n\n编码示例为𠀀。');
});

test('TXT 的普通首段、连续行和末尾空行不会凭空生成标题', async (t) => {
  const text = '先启动事务。\n\n读取数据\n再检查结果。';
  const plan = await previewText(t, Buffer.from(text));
  assert.equal(plan.draft.title, '读书笔记');
  assert.equal(plan.draft.summary, '先启动事务。');
  assert.equal(plan.markdown, text);
  const single = await previewText(t, Buffer.from('唯一一段\n\n'));
  assert.equal(single.draft.title, '读书笔记');
  assert.equal(single.draft.summary, '唯一一段');
});

test('TXT 中的 Markdown 标记、图片及 HTML 渲染为字面文本', async (t) => {
  const text = [
    '# 仅作示例', '- **原样** [链接](文档.md) ![图](图.png)',
    '1. 示例 <b>标签</b> &amp; \\路径', '    缩进',
  ].join('\n\n');
  const plan = await previewText(t, Buffer.from(text));
  assert.equal(plan.status, 'ready');
  assert.equal(plan.draft.title, '读书笔记');
  assert.equal(plan.draft.summary, '# 仅作示例');
  assert.deepEqual(plan.references, []);
  const document = parseDocument(await marked.parse(plan.markdown));
  const tags = DomUtils.findAll(() => true, document.children);
  assert.ok(tags.every((tag) => tag.name === 'p'));
  assert.deepEqual(tags.map((tag) => DomUtils.textContent(tag)), text.split('\n\n'));
});

test('TXT 阻止包含二进制数据的文件，标出控制字符所在的原始行', async (t) => {
  const plan = await previewText(t, Buffer.from('文件头\r\n\r\n\x00\x01\x02'));
  assert.equal(plan.status, 'blocked');
  assert.equal(plan.fidelity, 'unsupported');
  assert.equal(plan.markdown, '');
  assert.equal(plan.diagnostics[0].severity, 'error');
  assert.equal(plan.diagnostics[0].code, 'BINARY_CONTENT');
  assert.equal(plan.diagnostics[0].source, '读书笔记.txt');
  assert.equal(plan.diagnostics[0].line, 3);
});

test('TXT 阻止截断的 UTF-16 文件和与 UTF-8 BOM 冲突的 GB18030 数据', async (t) => {
  for (const hex of ['fffe41', 'efbbbfbabad7d6']) {
    const plan = await previewText(t, Buffer.from(hex, 'hex'));
    assert.equal(plan.status, 'blocked');
    assert.equal(plan.fidelity, 'unsupported');
    assert.equal(plan.markdown, '');
    assert.equal(plan.diagnostics[0].code, 'ENCODING_UNSUPPORTED');
    assert.equal(plan.diagnostics[0].source, '读书笔记.txt');
  }
});
