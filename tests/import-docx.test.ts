import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { applyImport } from '../scripts/import-document/core/apply.ts';
import { applyImportBatch, previewImportBatch } from '../scripts/import-document/core/batch.ts';
import { digest, type ImportPlan } from '../scripts/import-document/core/plan.ts';
import { previewImport } from '../scripts/import-document/core/preview.ts';
import { duringWrites } from '../scripts/import-document/core/transaction.ts';
import { readWorkspace } from '../scripts/import-document/core/workspace.ts';
import { BASE_PATH } from '../site.config.mjs';
import { validateContent } from '../src/lib/content-integrity.ts';
import {
  inlineDrawingRun, makeDocx, paragraph, pictureGraphic, relationship, textRun,
} from './helpers/docx-fixtures.ts';

const DOCX_FIXTURES = fileURLToPath(new URL('../docs/docx-proof/fixtures/', import.meta.url));
const CLI = fileURLToPath(new URL('../scripts/import-document/cli.ts', import.meta.url));
const ONE_PIXEL_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);
const BASIC_IMAGE_SHA = '5031c2db35cd8e47ebaf5cd1c37e6b4bc04a2280a2152fce3f552e1f6f200445';
const LAYOUT_IMAGE_SHA = '6a732209956c73c425a24aeaf1e8ac59226429383814678020b10798eab4c3e3';
const TEXT_BOX_TEXT = '文本框提示：注意区分稳定排序与非稳定排序。';

async function example(t: TestContext, fixture = 'preserved-basic.docx') {
  const directory = await mkdtemp(join(tmpdir(), 'roadmap-docx-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const workspace = join(directory, 'site');
  await mkdir(workspace);
  const file = join(directory, fixture);
  await copyFile(join(DOCX_FIXTURES, fixture), file);
  return { directory, workspace, file };
}

async function writeSource(t: TestContext, name: string, bytes: Uint8Array) {
  const directory = await mkdtemp(join(tmpdir(), 'roadmap-docx-source-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, name);
  await writeFile(file, bytes);
  return file;
}

async function writeDocx(
  t: TestContext,
  name: string,
  body: string,
  relationships = '',
  extraFiles: Record<string, string | Uint8Array> = {},
) {
  return writeSource(t, name, makeDocx(body, relationships, extraFiles));
}

function diagnosticSummary(plan: ImportPlan) {
  return plan.diagnostics.map(({ code, severity, paragraph, table, source }) => ({
    code, severity, paragraph, table, source,
  }));
}

test('preserved DOCX previews headings, lists, tables, links and formatting, keeps its image private by default', async (t) => {
  const { workspace, file } = await example(t);
  const sourceBytes = await readFile(file);
  const draft = await previewImport(file, { workspace, slug: 'docx-basic' });

  assert.equal(draft.format, 'docx');
  assert.equal(draft.encoding, 'docx');
  assert.equal(draft.status, 'warning');
  assert.equal(draft.fidelity, 'degraded');
  assert.equal(draft.draft.title, '数据结构与算法导论');
  assert.equal(draft.draft.summary, '算法是解决问题的明确步骤。分析时间复杂度时，需要同时考虑输入规模和增长趋势。');
  assert.equal(draft.target, 'src/content/points/docx-basic.md');
  assert.equal(draft.original.visibility, 'local');
  assert.deepEqual(diagnosticSummary(draft), [{
    code: 'ATTACHMENT_PRIVATE', severity: 'warning', paragraph: undefined, table: undefined,
    source: 'preserved-basic.docx',
  }]);
  assert.equal(draft.diagnostics[0].line, draft.markdown.split('\n').findIndex((line) => line === '数组与链表的存储方式') + 1);
  assert.equal(draft.attachments.length, 1);
  const image = draft.attachments[0];
  assert.equal(image.filename, 'image1.png');
  assert.equal(image.mimeType, 'image/png');
  assert.equal(image.size, 598);
  assert.equal(image.approved, false);
  assert.equal(image.base64, undefined);
  assert.match(image.id, /^attachment:[a-z0-9]+(?:-[a-z0-9]+)*$/);
  assert.equal(draft.draft.attachmentIds, undefined);
  assert.deepEqual(draft.references.map(({ reference, kind }) => ({ reference, kind })), [
    { reference: 'image1.png', kind: 'image' },
  ]);
  assert.ok(draft.references.every(({ line }) => line > 0));
  assert.ok(!JSON.stringify(draft).includes(workspace));
  assert.deepEqual(await readdir(workspace), []);
  assert.deepEqual(await readFile(file), sourceBytes);

  const markdown = draft.markdown;
  assert.match(markdown, /^# 数据结构与算法导论\n/);
  assert.match(markdown, /## 常见数据结构\n/);
  assert.match(markdown, /## 复杂度示例\n/);
  assert.match(markdown, /分析算法时，需要关注\*\*输入规模\*\*、\*增长趋势\*、<u>最坏情况<\/u>和~~平均情况~~。/);
  assert.match(markdown, /- 数组：连续内存，支持随机访问。\n  - 扩容时通常按倍数申请新空间。\n- 链表：节点通过指针连接，适合频繁插入。\n- 哈希表：通过键值映射实现平均常数时间查询。/);
  assert.match(markdown, /1\. 明确问题与输入规模。\n2\. 写出递推关系或操作计数。\n3\. 比较增长阶并解释结论。/);
  assert.match(markdown, /\| 数据结构 \| 查找 \| 插入 \|\n\| --- \| --- \| --- \|\n\| 数组 \| O\(1\) \| O\(n\) \|\n\| 链表 \| O\(n\) \| O\(1\) \|/);
  assert.match(markdown, /\[访问算法参考示例\]\(https:\/\/example\.com\/algorithms\)/);
  assert.match(markdown, /\[复杂度说明\]\(https:\/\/example\.com\/complexity\)/);
  assert.match(markdown, /图一：数组与链表的存储方式/);
  assert.match(markdown, /合成样例，仅用于解析验证。$/);
  assert.doesNotMatch(markdown, /__docx__|attachments\/file-/);
  assert.equal(markdown.split('数组与链表的存储方式').length - 1, 3);

  const approved = await previewImport(file, {
    workspace, slug: 'docx-basic', publishAttachments: [image.id],
  });
  assert.equal(approved.status, 'ready', JSON.stringify(approved.diagnostics));
  assert.equal(approved.fidelity, 'preserved');
  assert.deepEqual(approved.diagnostics, []);
  assert.deepEqual(approved.draft.attachmentIds, [image.id]);
  assert.equal(approved.attachments[0].approved, true);
  assert.ok(approved.attachments[0].base64);
  assert.match(
    approved.markdown,
    new RegExp(`!\\[数组与链表的存储方式\\]\\(${BASE_PATH.replaceAll('/', '\\/')}\\/attachments\\/file-[a-f0-9]+\\.png\\)`),
  );
  assert.doesNotMatch(approved.markdown, /__docx__/);
  assert.equal(approved.baseline.length, 3);
  assert.deepEqual(approved.baseline.map(({ path }) => path), [
    approved.target,
    image.path,
    'src/content/attachments/' + image.id.slice('attachment:'.length) + '.json',
  ]);

  await rm(file);
  const applied = await applyImport(JSON.parse(JSON.stringify(approved)), {
    workspace, confirm: approved.integrity,
  });
  assert.equal(applied.status, 'applied');
  assert.equal(applied.written.length, 3);
  assert.equal(validateContent(await readWorkspace(workspace)).ok, true);
  assert.equal(digest(await readFile(join(workspace, image.path))), BASIC_IMAGE_SHA);
  const saved = await readFile(join(workspace, approved.target), 'utf8');
  assert.match(saved, new RegExp(`attachmentIds: \\["${image.id.replaceAll(':', '\\:')}"\\]`));
  assert.match(saved, new RegExp(`!\\[数组与链表的存储方式\\]\\(${BASE_PATH.replaceAll('/', '\\/')}\\/attachments\\/file-[a-f0-9]+\\.png\\)`));
  assert.doesNotMatch(saved, /__docx__/);
});

test('DOCX image approval is individual and original retention is independent', async (t) => {
  const repositoryCase = await example(t);
  const repositoryBytes = await readFile(repositoryCase.file);
  const repositoryDraft = await previewImport(repositoryCase.file, {
    workspace: repositoryCase.workspace, slug: 'docx-repository',
  });
  const repositoryImage = repositoryDraft.attachments[0];
  const repository = await previewImport(repositoryCase.file, {
    workspace: repositoryCase.workspace, slug: 'docx-repository',
    original: 'repository', publishAttachments: [repositoryImage.id],
  });
  assert.equal(repository.original.visibility, 'repository');
  assert.equal(repository.original.path, 'originals/docx-repository.docx');
  assert.equal(repository.original.base64, repositoryBytes.toString('base64'));
  assert.deepEqual(repository.baseline.map(({ path }) => path), [
    repository.target,
    'originals/docx-repository.docx',
    repositoryImage.path,
    'src/content/attachments/' + repositoryImage.id.slice('attachment:'.length) + '.json',
  ]);
  const applied = await applyImport(repository, { workspace: repositoryCase.workspace, confirm: repository.integrity });
  assert.equal(applied.status, 'applied');
  assert.equal(applied.written.length, 4);
  assert.deepEqual(await readFile(join(repositoryCase.workspace, repository.original.path)), repositoryBytes);
  assert.equal(validateContent(await readWorkspace(repositoryCase.workspace)).ok, true);

  const publicCase = await example(t);
  const publicBytes = await readFile(publicCase.file);
  const publicDraft = await previewImport(publicCase.file, {
    workspace: publicCase.workspace, slug: 'docx-public',
  });
  const publicImage = publicDraft.attachments[0];
  const retained = await previewImport(publicCase.file, {
    workspace: publicCase.workspace, slug: 'docx-public',
    original: 'public', publishAttachments: [publicImage.id],
  });
  assert.equal(retained.original.visibility, 'public');
  assert.equal(retained.original.path, 'public/attachments/originals/docx-public.docx');
  assert.equal(retained.original.base64, publicBytes.toString('base64'));
  const publicApplied = await applyImport(retained, { workspace: publicCase.workspace, confirm: retained.integrity });
  assert.equal(publicApplied.status, 'applied');
  assert.deepEqual(await readFile(join(publicCase.workspace, retained.original.path)), publicBytes);
});

test('degraded DOCX layout reports positioned floating image and text box diagnostics without duplicating fallback text', async (t) => {
  const { workspace, file } = await example(t, 'degraded-layout.docx');
  const draft = await previewImport(file, { workspace, slug: 'docx-layout' });
  assert.equal(draft.status, 'warning');
  assert.equal(draft.fidelity, 'degraded');
  assert.deepEqual(diagnosticSummary(draft), [
    { code: 'FLOATING_IMAGE', severity: 'warning', paragraph: 3, table: undefined, source: 'degraded-layout.docx' },
    { code: 'TEXT_BOX', severity: 'warning', paragraph: 6, table: undefined, source: 'degraded-layout.docx' },
    { code: 'ATTACHMENT_PRIVATE', severity: 'warning', paragraph: undefined, table: undefined, source: 'degraded-layout.docx' },
  ]);
  assert.equal(draft.attachments.length, 1);
  const image = draft.attachments[0];
  assert.equal(image.filename, 'image1.png');
  assert.equal(image.size, 562);
  assert.equal(image.approved, false);
  assert.equal(image.base64, undefined);
  assert.equal(draft.markdown.split(TEXT_BOX_TEXT).length - 1, 1);
  assert.match(draft.markdown, /^> 文本框提示：注意区分稳定排序与非稳定排序。$/m);
  assert.match(draft.markdown, /图二：浮动的排序示意图/);
  assert.ok(draft.markdown.indexOf('图二：') < draft.markdown.indexOf('文本框内外文字'));
  assert.ok(draft.markdown.indexOf('文本框内外文字') < draft.markdown.indexOf('> 文本框提示'));
  assert.ok(draft.markdown.indexOf('> 文本框提示') < draft.markdown.indexOf('文本框外正文'));

  const approved = await previewImport(file, {
    workspace, slug: 'docx-layout', publishAttachments: [image.id],
  });
  assert.equal(approved.status, 'warning');
  assert.equal(approved.fidelity, 'degraded');
  assert.deepEqual(approved.diagnostics.map(({ code }) => code), ['FLOATING_IMAGE', 'TEXT_BOX']);
  assert.equal(approved.markdown.split(TEXT_BOX_TEXT).length - 1, 1);
  assert.match(approved.markdown, new RegExp(`!\\[浮动的排序示意图\\]\\(${BASE_PATH.replaceAll('/', '\\/')}\\/attachments\\/file-[a-f0-9]+\\.png\\)`));
  const applied = await applyImport(approved, { workspace, confirm: approved.integrity });
  assert.equal(applied.status, 'applied');
  assert.equal(validateContent(await readWorkspace(workspace)).ok, true);
  assert.equal(digest(await readFile(join(workspace, image.path))), LAYOUT_IMAGE_SHA);
});

test('complex DOCX tables degrade to row lists with a located warning and remain confirmable', async (t) => {
  const { workspace, file } = await example(t, 'degraded-complex-table.docx');
  const plan = await previewImport(file, { workspace, slug: 'docx-complex-table' });
  assert.equal(plan.status, 'warning');
  assert.equal(plan.fidelity, 'degraded');
  assert.deepEqual(diagnosticSummary(plan), [{
    code: 'COMPLEX_TABLE', severity: 'warning', paragraph: undefined, table: 1,
    source: 'degraded-complex-table.docx',
  }]);
  assert.equal(plan.draft.title, '复杂表格样例');
  assert.match(plan.markdown, /- 延迟指标 \/ 备注\n- 服务 \/ P99 \/ 200毫秒\n- 服务 \/ QPS \/ 1200次\/秒/);
  assert.doesNotMatch(plan.markdown, /\| --- \||<table\b/);
  assert.match(plan.markdown, /说明：合并单元格无法用普通 Markdown 表格无损表达。$/);
  const applied = await applyImport(plan, { workspace, confirm: plan.integrity });
  assert.equal(applied.status, 'applied');
  assert.equal(validateContent(await readWorkspace(workspace)).ok, true);
});

test('unsupported DOCX content blocks application while keeping preview text and excluding equations and footnotes', async (t) => {
  const { workspace, file } = await example(t, 'unsupported-content.docx');
  const plan = await previewImport(file, { workspace, slug: 'docx-unsupported' });
  assert.equal(plan.status, 'blocked');
  assert.equal(plan.fidelity, 'unsupported');
  assert.deepEqual(diagnosticSummary(plan), [
    { code: 'UNSUPPORTED_REVISION', severity: 'error', paragraph: 3, table: undefined, source: 'unsupported-content.docx' },
    { code: 'UNSUPPORTED_REVISION', severity: 'error', paragraph: 3, table: undefined, source: 'unsupported-content.docx' },
    { code: 'UNSUPPORTED_EQUATION', severity: 'error', paragraph: 4, table: undefined, source: 'unsupported-content.docx' },
    { code: 'UNSUPPORTED_FOOTNOTE', severity: 'error', paragraph: 5, table: undefined, source: 'unsupported-content.docx' },
  ]);
  assert.equal(plan.draft.title, '导入不支持内容示例');
  assert.deepEqual(plan.attachments, []);
  assert.match(plan.markdown, /^# 导入不支持内容示例/);
  assert.match(plan.markdown, /修订记录：新增的说明。/);
  assert.match(plan.markdown, /脚注示例，脚注内容不在首版转换范围内。/);
  assert.match(plan.markdown, /合成样例，仅用于解析验证。$/);
  assert.doesNotMatch(plan.markdown, /E=mc²|合成脚注|删除的说明。/);
  await assert.rejects(applyImport(plan, { workspace, confirm: plan.integrity }), /阻断/);
  assert.deepEqual(await readdir(workspace), []);
});

test('corrupt DOCX files are blocked with a located CORRUPT_DOCX diagnostic before writing', async (t) => {
  const { workspace, file } = await example(t, 'corrupt-not-docx.docx');
  const plan = await previewImport(file, { workspace });
  assert.equal(plan.format, 'docx');
  assert.equal(plan.status, 'blocked');
  assert.equal(plan.fidelity, 'unsupported');
  assert.equal(plan.markdown, '');
  assert.deepEqual(plan.references, []);
  assert.deepEqual(plan.attachments, []);
  assert.deepEqual(plan.diagnostics.map(({ code, severity, source }) => ({ code, severity, source })), [
    { code: 'CORRUPT_DOCX', severity: 'error', source: 'corrupt-not-docx.docx' },
  ]);
  await assert.rejects(applyImport(plan, { workspace, confirm: plan.integrity }), /阻断/);
  assert.deepEqual(await readdir(workspace), []);
});

test('DOCX guards block OLE objects, comments and non-image or VML graphics with paragraph positions', async (t) => {
  const workspace = await mkdtemp(join(tmpdir(), 'roadmap-docx-guards-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  const cases = [
    {
      name: 'ole.docx',
      body: paragraph(textRun('前文') + '<w:r><w:object/></w:r>'),
      code: 'UNSUPPORTED_OBJECT',
      markdown: '前文',
    },
    {
      name: 'comment.docx',
      body: paragraph(textRun('批注正文') + '<w:r><w:commentReference w:id="0"/></w:r>'),
      code: 'UNSUPPORTED_COMMENT',
      markdown: '批注正文',
    },
    {
      name: 'graphic.docx',
      body: paragraph(textRun('形状说明') + inlineDrawingRun(
        '<a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"/>',
      )),
      code: 'UNSUPPORTED_GRAPHIC',
      markdown: '形状说明',
    },
    {
      name: 'vml-image.docx',
      body: paragraph(textRun('旧版图片') + '<w:r><w:pict><v:shape><v:imagedata r:id="rId1"/></v:shape></w:pict></w:r>'),
      code: 'UNSUPPORTED_GRAPHIC',
      markdown: '旧版图片',
    },
  ];
  for (const item of cases) {
    const file = await writeDocx(t, item.name, item.body);
    const plan = await previewImport(file, { workspace, slug: item.name.replace('.docx', '') });
    assert.equal(plan.status, 'blocked', item.name);
    assert.equal(plan.fidelity, 'unsupported', item.name);
    assert.deepEqual(diagnosticSummary(plan), [{
      code: item.code, severity: 'error', paragraph: 1, table: undefined, source: item.name,
    }], item.name);
    assert.equal(plan.markdown, item.markdown, item.name);
    await assert.rejects(applyImport(plan, { workspace, confirm: plan.integrity }), /阻断/, item.name);
  }
  assert.deepEqual(await readdir(workspace), []);
});

test('missing DOCX image and hyperlink relationships warn at their paragraphs and stay confirmable', async (t) => {
  const workspace = await mkdtemp(join(tmpdir(), 'roadmap-docx-relationships-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));

  const imageFile = await writeDocx(t, 'missing-images.docx',
    paragraph(textRun('第一段') + inlineDrawingRun(pictureGraphic('rIdMissing'), '缺关系图')) +
    paragraph(textRun('第二段') + inlineDrawingRun(pictureGraphic('rId1'), '缺文件图')),
    relationship('rId1', 'image', 'media/missing.png'),
  );
  const imagePlan = await previewImport(imageFile, { workspace, slug: 'docx-missing-images' });
  assert.equal(imagePlan.status, 'warning');
  assert.equal(imagePlan.fidelity, 'degraded');
  assert.deepEqual(diagnosticSummary(imagePlan), [
    { code: 'IMAGE_MISSING', severity: 'warning', paragraph: 1, table: undefined, source: 'missing-images.docx' },
    { code: 'IMAGE_MISSING', severity: 'warning', paragraph: 2, table: undefined, source: 'missing-images.docx' },
  ]);
  assert.equal(imagePlan.markdown, '第一段\n\n第二段');
  assert.deepEqual(imagePlan.attachments, []);
  const imageApplied = await applyImport(imagePlan, { workspace, confirm: imagePlan.integrity });
  assert.equal(imageApplied.status, 'applied');
  assert.equal(validateContent(await readWorkspace(workspace)).ok, true);

  const linkFile = await writeDocx(t, 'uncertain-link.docx',
    paragraph(textRun('参见') + '<w:hyperlink r:id="rIdMissing"><w:r><w:t>缺失链接</w:t></w:r></w:hyperlink>'),
  );
  const linkPlan = await previewImport(linkFile, { workspace, slug: 'docx-uncertain-link' });
  assert.equal(linkPlan.status, 'warning');
  assert.equal(linkPlan.fidelity, 'degraded');
  assert.deepEqual(diagnosticSummary(linkPlan), [
    { code: 'LINK_UNCERTAIN', severity: 'warning', paragraph: 1, table: undefined, source: 'uncertain-link.docx' },
  ]);
  assert.equal(linkPlan.markdown, '参见缺失链接');
  const linkApplied = await applyImport(linkPlan, { workspace, confirm: linkPlan.integrity });
  assert.equal(linkApplied.status, 'applied');
  assert.equal(validateContent(await readWorkspace(workspace)).ok, true);
});

test('DOCX plans participate in batch skip and roll back approved attachments on write failure', async (t) => {
  const { directory, workspace, file } = await example(t);
  const unsupported = join(directory, 'unsupported-content.docx');
  await copyFile(join(DOCX_FIXTURES, 'unsupported-content.docx'), unsupported);
  const batch = await previewImportBatch([file, unsupported], { workspace });
  assert.equal(batch.status, 'blocked');
  assert.deepEqual(batch.entries.map(({ state, plan }) => ({
    state, status: plan.status, format: plan.format,
    codes: plan.diagnostics.map(({ code }) => code),
  })), [
    { state: 'confirmable', status: 'warning', format: 'docx', codes: ['ATTACHMENT_PRIVATE'] },
    { state: 'blocked', status: 'blocked', format: 'docx', codes: ['UNSUPPORTED_REVISION', 'UNSUPPORTED_REVISION', 'UNSUPPORTED_EQUATION', 'UNSUPPORTED_FOOTNOTE'] },
  ]);
  assert.deepEqual(await readdir(workspace), []);
  await assert.rejects(applyImportBatch(batch, [
    { index: 0, state: 'confirmed', integrity: batch.entries[0].plan.integrity },
    { index: 1, state: 'confirmed', integrity: batch.entries[1].plan.integrity },
  ], { workspace }), /阻断/);
  const result = await applyImportBatch(batch, [
    { index: 0, state: 'confirmed', integrity: batch.entries[0].plan.integrity },
    { index: 1, state: 'skipped' },
  ], { workspace });
  assert.equal(result.status, 'applied');
  assert.deepEqual(result.entries[1], { index: 1, source: 'unsupported-content.docx', state: 'skipped', written: [] });
  assert.equal(validateContent(await readWorkspace(workspace)).ok, true);
  await assert.rejects(readdir(join(workspace, 'public')), { code: 'ENOENT' });

  const rollbackCase = await example(t);
  const draft = await previewImport(rollbackCase.file, { workspace: rollbackCase.workspace, slug: 'docx-rollback' });
  const plan = await previewImport(rollbackCase.file, {
    workspace: rollbackCase.workspace, slug: 'docx-rollback',
    publishAttachments: draft.attachments.map(({ id }) => id),
  });
  assert.equal(plan.status, 'ready');
  let reached = false;
  await assert.rejects(duringWrites.run((_path, index) => {
    if (index === 2) {
      reached = true;
      throw new Error('模拟 DOCX 附件元数据写入失败');
    }
  }, () => applyImport(plan, { workspace: rollbackCase.workspace, confirm: plan.integrity })),
  /模拟 DOCX 附件元数据写入失败/);
  assert.equal(reached, true);
  assert.deepEqual(await readdir(rollbackCase.workspace), []);
});

test('DOCX revisions in paragraph marks, table rows and block wrappers are blocked with applicable locations', async (t) => {
  const workspace = await mkdtemp(join(tmpdir(), 'roadmap-docx-revisions-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));

  const markFile = await writeDocx(t, 'paragraph-mark.docx',
    `<w:p><w:pPr><w:rPr><w:ins w:id="1" w:author="合成"/></w:rPr></w:pPr>${textRun('正文')}</w:p>`,
  );
  const mark = await previewImport(markFile, { workspace, slug: 'docx-paragraph-mark' });
  assert.equal(mark.status, 'blocked');
  assert.deepEqual(mark.diagnostics.map(({ code, severity, paragraph }) => ({ code, severity, paragraph })), [
    { code: 'UNSUPPORTED_REVISION', severity: 'error', paragraph: 1 },
  ]);
  assert.equal(mark.markdown, '正文');
  await assert.rejects(applyImport(mark, { workspace, confirm: mark.integrity }), /阻断/);

  const rowFile = await writeDocx(t, 'row-revision.docx',
    '<w:tbl><w:tr><w:trPr><w:del w:id="2" w:author="合成"/></w:trPr>' +
    `<w:tc><w:p>${textRun('行内容')}</w:p></w:tc></w:tr></w:tbl>`,
  );
  const row = await previewImport(rowFile, { workspace, slug: 'docx-row-revision' });
  assert.equal(row.status, 'blocked');
  assert.deepEqual(diagnosticSummary(row), [{
    code: 'UNSUPPORTED_REVISION', severity: 'error', paragraph: undefined, table: 1, source: 'row-revision.docx',
  }]);
  await assert.rejects(applyImport(row, { workspace, confirm: row.integrity }), /阻断/);

  const blockFile = await writeDocx(t, 'block-revision.docx',
    `<w:ins w:id="3" w:author="合成">${paragraph(textRun('块插入内容'))}</w:ins>`,
  );
  const block = await previewImport(blockFile, { workspace, slug: 'docx-block-revision' });
  assert.equal(block.status, 'blocked');
  assert.ok(diagnosticSummary(block).some(({ code, severity }) =>
    code === 'UNSUPPORTED_REVISION' && severity === 'error'));
  assert.equal(block.markdown, '块插入内容');
  await assert.rejects(applyImport(block, { workspace, confirm: block.integrity }), /阻断/);
  assert.deepEqual(await readdir(workspace), []);
});

test('DOCX headings keep Markdown escaping, formatting and links while link destinations are safe', async (t) => {
  const workspace = await mkdtemp(join(tmpdir(), 'roadmap-docx-heading-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  const file = await writeDocx(t, 'formatted-heading.docx',
    '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr>' +
    `${textRun('C++ *指针* 与 _数组_')}<w:hyperlink r:id="rIdLink"><w:r><w:t>参考</w:t></w:r></w:hyperlink></w:p>` +
    paragraph(textRun('正文段落。')),
    relationship('rIdLink', 'hyperlink', 'https://example.com/a(b)', true),
    {
      'word/styles.xml':
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
        '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style>' +
        '</w:styles>',
    },
  );
  const plan = await previewImport(file, { workspace, slug: 'docx-formatted-heading' });
  assert.equal(plan.status, 'ready', JSON.stringify(plan.diagnostics));
  assert.equal(plan.fidelity, 'preserved');
  assert.equal(plan.draft.title, 'C++ *指针* 与 _数组_参考');
  assert.match(plan.markdown, /^# C\+\+ \\\*指针\\\* 与 \\_数组\\_\[参考\]\(<https:\/\/example\.com\/a\(b\)>\)\n/);
  assert.match(plan.markdown, /正文段落。$/);
  const applied = await applyImport(plan, { workspace, confirm: plan.integrity });
  assert.equal(applied.status, 'applied');
  assert.equal(validateContent(await readWorkspace(workspace)).ok, true);
});

test('DOCX text boxes preserve non-paragraph content and do not duplicate or mislabel nested images', async (t) => {
  const workspace = await mkdtemp(join(tmpdir(), 'roadmap-docx-textbox-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));

  const tableBoxFile = await writeDocx(t, 'textbox-table.docx',
    paragraph(
      '<w:r><w:drawing><wp:inline><wp:docPr id="1" name="文本框"/><a:graphic>' +
      '<a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape">' +
      '<wps:wsp><wps:txbx><w:txbxContent><w:tbl><w:tr><w:tc><w:p>' +
      `${textRun('框内表格文字')}</w:p></w:tc></w:tr></w:tbl></w:txbxContent></wps:txbx></wps:wsp>` +
      '</a:graphicData></a:graphic></wp:inline></w:drawing></w:r>',
    ),
  );
  const tableBox = await previewImport(tableBoxFile, { workspace, slug: 'docx-textbox-table' });
  assert.equal(tableBox.status, 'warning');
  assert.equal(tableBox.fidelity, 'degraded');
  assert.deepEqual(diagnosticSummary(tableBox), [{
    code: 'TEXT_BOX', severity: 'warning', paragraph: 1, table: undefined, source: 'textbox-table.docx',
  }]);
  assert.equal(tableBox.markdown, '> 框内表格文字');

  const imageBoxFile = await writeDocx(t, 'textbox-image.docx',
    paragraph(
      '<w:r><w:drawing><wp:anchor><wp:docPr id="1" name="文本框"/><a:graphic>' +
      '<a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape">' +
      '<wps:wsp><wps:txbx><w:txbxContent>' +
      `<w:p>${textRun('框内文字')}</w:p>` +
      `<w:p><w:r><w:drawing><wp:inline><wp:docPr id="2" name="框内图" descr="框内示意"/>` +
      `<a:graphic>${pictureGraphic('rIdImg')}</a:graphic></wp:inline></w:drawing></w:r></w:p>` +
      '</w:txbxContent></wps:txbx></wps:wsp></a:graphicData></a:graphic></wp:anchor></w:drawing></w:r>',
    ),
    relationship('rIdImg', 'image', 'media/image1.png'),
    { 'word/media/image1.png': ONE_PIXEL_PNG },
  );
  const draft = await previewImport(imageBoxFile, { workspace, slug: 'docx-textbox-image' });
  assert.equal(draft.status, 'warning');
  assert.equal(draft.fidelity, 'degraded');
  assert.deepEqual(draft.diagnostics.map(({ code, severity, paragraph }) => ({ code, severity, paragraph })), [
    { code: 'TEXT_BOX', severity: 'warning', paragraph: 1 },
    { code: 'ATTACHMENT_PRIVATE', severity: 'warning', paragraph: undefined },
  ]);
  assert.equal(draft.attachments.length, 1);
  assert.equal(draft.references.length, 1);
  assert.ok(draft.references[0].line > 0);
  assert.equal(draft.markdown.split('框内示意').length - 1, 1);
  assert.doesNotMatch(draft.markdown, /__docx__/);

  const image = draft.attachments[0];
  const approved = await previewImport(imageBoxFile, {
    workspace, slug: 'docx-textbox-image', publishAttachments: [image.id],
  });
  assert.equal(approved.status, 'warning');
  assert.deepEqual(approved.diagnostics.map(({ code }) => code), ['TEXT_BOX']);
  assert.match(approved.markdown, /^> 框内文字\n> !\[框内示意\]\(/);
  assert.equal(approved.markdown.split('attachments/file-').length - 1, 1);
  assert.equal(approved.markdown.split('框内示意').length - 1, 1);
});

test('DOCX complex tables keep image references in downgraded rows so approved attachments are published and linked', async (t) => {
  const workspace = await mkdtemp(join(tmpdir(), 'roadmap-docx-table-image-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  const file = await writeDocx(t, 'table-image.docx',
    paragraph(textRun('表格说明')) +
    '<w:tbl><w:tr><w:tc><w:tcPr><w:gridSpan w:val="2"/></w:tcPr>' +
    `<w:p>${textRun('合并标题')}</w:p>` +
    `<w:p><w:r><w:drawing><wp:inline><wp:docPr id="1" name="表内图" descr="表内示意"/>` +
    `<a:graphic>${pictureGraphic('rIdImg')}</a:graphic></wp:inline></w:drawing></w:r></w:p>` +
    '</w:tc></w:tr></w:tbl>',
    relationship('rIdImg', 'image', 'media/image1.png'),
    { 'word/media/image1.png': ONE_PIXEL_PNG },
  );
  const draft = await previewImport(file, { workspace, slug: 'docx-table-image' });
  assert.equal(draft.status, 'warning');
  assert.equal(draft.fidelity, 'degraded');
  assert.deepEqual(draft.diagnostics.map(({ code, severity, table }) => ({ code, severity, table })), [
    { code: 'COMPLEX_TABLE', severity: 'warning', table: 1 },
    { code: 'ATTACHMENT_PRIVATE', severity: 'warning', table: undefined },
  ]);
  assert.equal(draft.references.length, 1);
  assert.equal(draft.references[0].line, 3);
  assert.equal(draft.attachments.length, 1);
  assert.match(draft.markdown, /^- 合并标题<br>表内示意$/m);

  const image = draft.attachments[0];
  const approved = await previewImport(file, {
    workspace, slug: 'docx-table-image', publishAttachments: [image.id],
  });
  assert.equal(approved.status, 'warning');
  assert.deepEqual(approved.diagnostics.map(({ code }) => code), ['COMPLEX_TABLE']);
  assert.match(approved.markdown, new RegExp(`^- 合并标题<br>!\\[表内示意\\]\\(${BASE_PATH.replaceAll('/', '\\/')}/attachments/file-[a-f0-9]+\\.png\\)$`, 'm'));
  const applied = await applyImport(approved, { workspace, confirm: approved.integrity });
  assert.equal(applied.status, 'applied');
  assert.equal(validateContent(await readWorkspace(workspace)).ok, true);
  assert.deepEqual(await readFile(join(workspace, image.path)), ONE_PIXEL_PNG);
});

test('CLI previews a DOCX, approves its image individually, and applies after the source is removed', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'roadmap-cli-docx-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const workspace = join(directory, 'site');
  await mkdir(workspace);
  const file = join(directory, 'preserved-basic.docx');
  await copyFile(join(DOCX_FIXTURES, 'preserved-basic.docx'), file);

  const baseArgs = ['preview', file, '--workspace', workspace, '--slug', 'docx-cli'];
  const draftResult = spawnSync(process.execPath, [CLI, ...baseArgs], { encoding: 'utf8' });
  assert.equal(draftResult.status, 1, draftResult.stderr);
  assert.equal(draftResult.stderr, '');
  const draft: ImportPlan = JSON.parse(draftResult.stdout);
  assert.equal(draft.format, 'docx');
  assert.equal(draft.status, 'warning');
  assert.equal(draft.attachments.length, 1);
  assert.deepEqual(await readdir(workspace), []);

  const flags = draft.attachments.flatMap(({ id }) => ['--publish-attachment', id]);
  const approvedResult = spawnSync(process.execPath, [CLI, ...baseArgs, ...flags], { encoding: 'utf8' });
  assert.equal(approvedResult.status, 0, approvedResult.stderr);
  assert.equal(approvedResult.stderr, '');
  const approved: ImportPlan = JSON.parse(approvedResult.stdout);
  assert.equal(approved.status, 'ready');
  assert.equal(approved.fidelity, 'preserved');
  assert.deepEqual(approved.diagnostics, []);
  assert.equal(approved.draft.attachmentIds?.length, 1);
  assert.equal(approved.baseline.length, 3);
  assert.deepEqual(await readdir(workspace), []);

  await rm(file);
  const applied = spawnSync(process.execPath, [CLI, 'apply', '-', '--workspace', workspace, '--confirm', approved.integrity], {
    input: JSON.stringify(approved), encoding: 'utf8',
  });
  assert.equal(applied.status, 0, applied.stderr);
  assert.equal(applied.stderr, '');
  const result = JSON.parse(applied.stdout);
  assert.equal(result.status, 'applied');
  assert.equal(result.written.length, 3);
  assert.deepEqual((await readdir(workspace)).sort(), ['public', 'src']);
  assert.match(await readFile(join(workspace, approved.target), 'utf8'), /attachments\/file-[a-f0-9]+\.png/);
});
