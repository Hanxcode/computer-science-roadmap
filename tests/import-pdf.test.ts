import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { applyImport } from '../scripts/import-document/core/apply.ts';
import { applyImportBatch, previewImportBatch } from '../scripts/import-document/core/batch.ts';
import { digest, type ImportPlan } from '../scripts/import-document/core/plan.ts';
import { previewImport } from '../scripts/import-document/core/preview.ts';
import { duringWrites } from '../scripts/import-document/core/transaction.ts';
import { readWorkspace } from '../scripts/import-document/core/workspace.ts';
import { BASE_PATH } from '../site.config.mjs';
import { validateContent } from '../src/lib/content-integrity.ts';
import {
  filledTableHeaderPdf, formPdf, linkAnnotationPdf, richAnnotationPdf, vectorIllustrationPdf, xfaPdf,
} from './helpers/pdf-fixtures.ts';

const PDF_FIXTURES = fileURLToPath(new URL('../docs/pdf-proof/fixtures/', import.meta.url));
const ENCRYPTED_PDF = fileURLToPath(new URL('./fixtures/pdf/encrypted.pdf', import.meta.url));

async function example(t: TestContext, fixture = 'preserved-basic.pdf') {
  const directory = await mkdtemp(join(tmpdir(), 'roadmap-pdf-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const workspace = join(directory, 'site');
  await mkdir(workspace);
  const file = join(directory, fixture);
  await copyFile(join(PDF_FIXTURES, fixture), file);
  return { directory, workspace, file };
}

async function writeSource(t: TestContext, name: string, bytes: Uint8Array) {
  const directory = await mkdtemp(join(tmpdir(), 'roadmap-pdf-source-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, name);
  await writeFile(file, bytes);
  return file;
}

function diagnosticCodes(plan: ImportPlan): string[] {
  return plan.diagnostics.map(({ code }) => code);
}

test('text PDF previews a preserved plan, defaults extracted attachments private, and applies only after approval', async (t) => {
  const { directory, workspace, file } = await example(t);
  const sourceBytes = await readFile(file);
  const draft = await previewImport(file, { workspace, slug: 'pdf-algorithms' });

  assert.equal(draft.format, 'pdf');
  assert.equal(draft.status, 'warning');
  assert.equal(draft.fidelity, 'degraded');
  assert.equal(draft.draft.title, '数据结构与算法导论');
  assert.equal(draft.draft.summary, '算法是解决问题的明确步骤。分析时间复杂度时，需要同时考虑输入规模和增长趋势。');
  assert.equal(draft.target, 'src/content/points/pdf-algorithms.md');
  assert.equal(draft.original.visibility, 'local');
  assert.deepEqual(diagnosticCodes(draft), ['ATTACHMENT_PRIVATE', 'ATTACHMENT_PRIVATE']);
  assert.equal(draft.attachments.length, 2);
  const image = draft.attachments.find(({ filename }) => filename === 'page-1-image-1.png');
  const embedded = draft.attachments.find(({ filename }) => filename === 'algorithm-checklist.txt');
  assert.ok(image && embedded);
  assert.equal(image.mimeType, 'image/png');
  assert.equal(embedded.mimeType, 'text/plain');
  assert.equal(embedded.size, 66);
  assert.ok(draft.attachments.every((item) => !item.approved && item.base64 === undefined));
  assert.equal('extracted' in draft, false);
  assert.deepEqual(draft.references.map(({ reference, kind }) => ({ reference, kind })), [
    { reference: 'page-1-image-1.png', kind: 'image' },
    { reference: 'algorithm-checklist.txt', kind: 'link' },
  ]);
  assert.ok(draft.references.every((reference) => {
    assert.deepEqual(Object.keys(reference).sort(), ['kind', 'line', 'reference']);
    return reference.line > 0;
  }));
  assert.ok(!JSON.stringify(draft).includes(directory));
  assert.deepEqual(await readdir(workspace), []);
  assert.deepEqual(await readFile(file), sourceBytes);
  assert.ok(Object.isFrozen(draft) && Object.isFrozen(draft.attachments[0]));
  assert.deepEqual(JSON.parse(JSON.stringify(draft)), draft);

  const markdown = draft.markdown;
  assert.match(markdown, /^# 数据结构与算法导论/);
  assert.match(markdown, /## 常见数据结构/);
  assert.match(markdown, /- 数组：连续内存，支持随机访问。\n- 链表：节点通过指针连接，适合频繁插入。\n- 哈希表：通过键值映射实现平均常数时间查询。/);
  assert.match(markdown, /1\. 明确问题与输入规模。\n2\. 写出递推关系或操作计数。\n3\. 比较增长阶并解释结论。/);
  assert.match(markdown, /\| 数据结构 \| 查找 \| 插入 \|\n\| --- \| --- \| --- \|\n\| 数组 \| O\(1\) \| O\(n\) \|\n\| 链表 \| O\(n\) \| O\(1\) \|/);
  assert.match(markdown, /\[访问算法参考示例\]\(https:\/\/example\.com\/algorithms\)/);
  assert.match(markdown, /第 1 页插图 1\s+图一：数组与链表的存储方式/);
  assert.match(markdown, /algorithm\\?-checklist\\?\.txt/);
  assert.doesNotMatch(markdown, /__pdf__|page-1-image-1\.png|attachments\/file-/);
  assert.equal(draft.attachments.every((item) => !item.base64), true);

  const oneApproved = await previewImport(file, {
    workspace, slug: 'pdf-algorithms', publishAttachments: [embedded.id],
  });
  assert.equal(oneApproved.status, 'warning');
  assert.deepEqual(oneApproved.draft.attachmentIds, [embedded.id]);
  assert.equal(oneApproved.attachments.find(({ id }) => id === image.id)?.approved, false);
  assert.equal(oneApproved.attachments.find(({ id }) => id === embedded.id)?.approved, true);
  assert.ok(oneApproved.attachments.find(({ id }) => id === embedded.id)?.base64);
  assert.match(oneApproved.markdown, new RegExp(`\\[algorithm-checklist\\.txt\\]\\(${BASE_PATH}/${embedded.path.slice('public/'.length)}\\)`));
  assert.doesNotMatch(oneApproved.markdown, /attachments\/file-[a-f0-9]+\.png/);
  assert.match(oneApproved.markdown, /第 1 页插图 1\s+图一：数组与链表的存储方式/);

  const approved = await previewImport(file, {
    workspace, slug: 'pdf-algorithms', publishAttachments: [image.id, embedded.id],
  });
  assert.equal(approved.status, 'ready', JSON.stringify(approved.diagnostics));
  assert.equal(approved.fidelity, 'preserved');
  assert.deepEqual(approved.draft.attachmentIds, [image.id, embedded.id]);
  assert.ok(approved.attachments.every((item) => item.approved && item.base64));
  assert.deepEqual(approved.baseline.map(({ path }) => path), [
    approved.target, image.path, 'src/content/attachments/' + image.id.slice('attachment:'.length) + '.json',
    embedded.path, 'src/content/attachments/' + embedded.id.slice('attachment:'.length) + '.json',
  ]);
  await rm(file);
  const applied = await applyImport(JSON.parse(JSON.stringify(approved)), {
    workspace, confirm: approved.integrity,
  });
  assert.equal(applied.status, 'applied');
  assert.equal(applied.written.length, 5);
  assert.equal(validateContent(await readWorkspace(workspace)).ok, true);

  const imageBytes = await readFile(join(workspace, image.path));
  const metadata = await sharp(imageBytes).metadata();
  assert.equal(metadata.format, 'png');
  assert.equal(metadata.width, 720);
  assert.equal(metadata.height, 220);
  const raw = await sharp(imageBytes).raw().toBuffer();
  assert.equal(raw.length, 633_600);
  assert.equal(digest(raw), '333f0a270640451c4f7ee56d335d3f3365f46093568cc82eb56979b4cfab1ce1');
  assert.equal(
    await readFile(join(workspace, embedded.path), 'utf8'),
    '复习清单\n1. 分析输入规模。\n2. 比较时间复杂度。\n',
  );
  const saved = await readFile(join(workspace, approved.target), 'utf8');
  assert.match(saved, /attachmentIds: \["attachment:[a-z0-9-]+","attachment:[a-z0-9-]+"\]/);
  assert.match(saved, new RegExp(`!\\[第 1 页插图 1\\]\\(${BASE_PATH.replaceAll('/', '\\/')}/attachments/file-[a-f0-9]+\\.png\\)`));
  assert.doesNotMatch(saved, /__pdf__|attachments\/originals/);
});

test('extracted PDF attachments are approved individually and source retention stays independent', async (t) => {
  const { workspace, file } = await example(t);
  const sourceBytes = await readFile(file);
  const draft = await previewImport(file, { workspace, slug: 'pdf-retained' });
  const image = draft.attachments.find(({ filename }) => filename === 'page-1-image-1.png')!;
  const embedded = draft.attachments.find(({ filename }) => filename === 'algorithm-checklist.txt')!;

  const repository = await previewImport(file, {
    workspace, slug: 'pdf-repository', original: 'repository', publishAttachments: [embedded.id],
  });
  assert.equal(repository.original.visibility, 'repository');
  assert.equal(repository.original.path, 'originals/pdf-repository.pdf');
  assert.equal(repository.original.base64, sourceBytes.toString('base64'));

  const retained = await previewImport(file, {
    workspace, slug: 'pdf-retained', original: 'public', publishAttachments: [image.id],
  });
  assert.equal(retained.original.visibility, 'public');
  assert.equal(retained.original.path, 'public/attachments/originals/pdf-retained.pdf');
  assert.equal(retained.original.base64, sourceBytes.toString('base64'));
  assert.deepEqual(retained.draft.attachmentIds, [image.id]);
  assert.equal(retained.attachments.find(({ id }) => id === image.id)?.approved, true);
  assert.equal(retained.attachments.find(({ id }) => id === embedded.id)?.approved, false);
  assert.deepEqual(retained.baseline.map(({ path }) => path), [
    retained.target,
    'public/attachments/originals/pdf-retained.pdf',
    image.path,
    'src/content/attachments/' + image.id.slice('attachment:'.length) + '.json',
  ]);

  const applied = await applyImport(retained, { workspace, confirm: retained.integrity });
  assert.equal(applied.status, 'applied');
  assert.deepEqual(await readFile(join(workspace, retained.original.path)), sourceBytes);
  assert.ok((await readdir(join(workspace, 'public/attachments'))).includes('originals'));
  assert.equal(
    await readFile(join(workspace, 'src/content/attachments/' + embedded.id.slice('attachment:'.length) + '.json'))
      .catch(() => null),
    null,
  );
  assert.equal(validateContent(await readWorkspace(workspace)).ok, true);
});

test('multi-column PDFs report layout and uncertain headings while preserving reading order', async (t) => {
  const { workspace, file } = await example(t, 'degraded-columns.pdf');
  const plan = await previewImport(file, { workspace, slug: 'pdf-columns' });
  assert.equal(plan.status, 'warning');
  assert.equal(plan.fidelity, 'degraded');
  assert.deepEqual(diagnosticCodes(plan), ['MULTI_COLUMN_LAYOUT', 'HEADING_UNCERTAIN', 'HEADING_UNCERTAIN']);
  assert.ok(plan.diagnostics.every(({ page, source }) => page === 1 && source === 'degraded-columns.pdf'));
  assert.match(plan.diagnostics[0].message, /多栏/);
  assert.match(plan.diagnostics[1].message, /请求阶段/);
  assert.match(plan.diagnostics[2].message, /处理阶段/);
  assert.equal(plan.draft.title, '并发请求处理说明');
  assert.equal(plan.attachments.length, 0);

  const markdown = plan.markdown;
  const phrases = [
    '请求进入网关，网关完成鉴权、限流与路由。',
    '路由结果决定请求交给哪个服务实例。',
    '网关同时记录请求编号与超时时间。',
    '工作线程领取任务并读取共享状态。',
    '慢任务需要设置超时与背压保护。',
    '结果写回缓存后通知等待中的调用方。',
    '两栏内容必须按左栏后右栏的顺序阅读，不能逐行交错拼接。',
  ];
  let cursor = 0;
  for (const phrase of phrases) {
    const index = markdown.indexOf(phrase, cursor);
    assert.ok(index >= cursor, phrase);
    cursor = index + phrase.length;
  }
  assert.match(markdown, /^# 并发请求处理说明/);
  assert.match(markdown, /## 请求阶段/);
  assert.match(markdown, /## 处理阶段/);

  const applied = await applyImport(plan, { workspace, confirm: plan.integrity });
  assert.equal(applied.status, 'applied');
  assert.equal(validateContent(await readWorkspace(workspace)).ok, true);
});

test('complex merged-header tables degrade to row lists with every cell and a page diagnostic', async (t) => {
  const { workspace, file } = await example(t, 'degraded-complex-table.pdf');
  const plan = await previewImport(file, { workspace, slug: 'pdf-complex-table' });
  assert.equal(plan.status, 'warning');
  assert.equal(plan.fidelity, 'degraded');
  assert.deepEqual(diagnosticCodes(plan), ['COMPLEX_TABLE']);
  assert.equal(plan.diagnostics[0].page, 1);
  assert.equal(plan.diagnostics[0].source, 'degraded-complex-table.pdf');
  assert.match(plan.diagnostics[0].message, /合并|嵌套|列数/);
  assert.match(plan.markdown, /\*\*复杂表格（已降级）\*\*/);
  assert.match(plan.markdown, /- 阶段 \| 延迟指标 \| 吞吐指标/);
  assert.match(plan.markdown, /- 阶段 \| P50 \| P99 \| QPS/);
  assert.match(plan.markdown, /- 读取 \| 12毫秒 \| 45毫秒 \| 1200次\/秒/);
  assert.match(plan.markdown, /- 写入 \| 20毫秒 \| 80毫秒 \| 600次\/秒/);
  assert.doesNotMatch(plan.markdown, /\| --- \|/);
});

test('three-column PDFs reorder text, preserve grid tables and distinguish same-label links', async (t) => {
  const { workspace, file } = await example(t, 'layout-and-links.pdf');
  const plan = await previewImport(file, { workspace, slug: 'pdf-layout' });
  assert.equal(plan.status, 'warning');
  assert.equal(plan.fidelity, 'degraded');
  assert.deepEqual(diagnosticCodes(plan), ['MULTI_COLUMN_LAYOUT']);
  assert.equal(plan.diagnostics[0].page, 1);
  const order = ['请求进入网关', '完成鉴权', '请求到达服务', '执行业务逻辑', '服务返回响应', '记录耗时'];
  let cursor = 0;
  for (const phrase of order) {
    const index = plan.markdown.indexOf(phrase, cursor);
    assert.ok(index >= cursor, phrase);
    cursor = index + phrase.length;
  }
  assert.match(plan.markdown, /\| 指标 \| 数值 \|\n\| --- \| --- \|\n\| 请求量 \| 100次 \|\n\| 耗时 \| 15毫秒 \|/);
  assert.deepEqual(plan.markdown.match(/\[查看指标说明\]\([^)]+\)/g), [
    '[查看指标说明](https://example.com/requests)',
    '[查看指标说明](https://example.com/latency)',
  ]);
  assert.ok(!plan.diagnostics.some(({ code }) => code === 'LINK_UNCERTAIN'));
});

test('scanned and mixed-scan PDFs are explicitly unsupported without OCR and cannot be applied', async (t) => {
  const { workspace, file } = await example(t, 'scan-only.pdf');
  const scan = await previewImport(file, { workspace, slug: 'pdf-scan' });
  assert.equal(scan.status, 'blocked');
  assert.equal(scan.fidelity, 'unsupported');
  assert.equal(scan.markdown, '');
  assert.deepEqual(scan.attachments, []);
  assert.deepEqual(scan.references, []);
  assert.deepEqual(diagnosticCodes(scan), ['SCANNED_PDF_UNSUPPORTED']);
  assert.equal(scan.diagnostics[0].severity, 'error');
  assert.equal(scan.diagnostics[0].page, 1);
  assert.equal(scan.diagnostics[0].source, 'scan-only.pdf');
  assert.match(scan.diagnostics[0].message, /OCR/);
  await assert.rejects(applyImport(scan, { workspace, confirm: scan.integrity }), /阻断/);
  assert.deepEqual(await readdir(workspace), []);

  const mixed = await example(t, 'mixed-scan.pdf');
  const plan = await previewImport(mixed.file, { workspace: mixed.workspace, slug: 'pdf-mixed' });
  assert.equal(plan.status, 'blocked');
  assert.equal(plan.fidelity, 'unsupported');
  assert.match(plan.markdown, /# 混合文档样例/);
  assert.match(plan.markdown, /第一页含有文字，下一页是只有位图的扫描页。/);
  assert.deepEqual(diagnosticCodes(plan), ['SCANNED_PDF_UNSUPPORTED']);
  assert.equal(plan.diagnostics[0].page, 2);
  assert.equal(plan.diagnostics[0].source, 'mixed-scan.pdf');
  assert.ok(!plan.markdown.includes('扫描型 PDF'));
  await assert.rejects(applyImport(plan, { workspace: mixed.workspace, confirm: plan.integrity }), /阻断/);
  assert.deepEqual(await readdir(mixed.workspace), []);
});

test('corrupt and encrypted PDFs are blocked before writing', async (t) => {
  const workspace = await mkdtemp(join(tmpdir(), 'roadmap-pdf-broken-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  const corrupt = await writeSource(
    t, '损坏样例.pdf', Buffer.from('%PDF-1.7\n1 0 obj\n<< /Type /Catalog', 'ascii'),
  );
  const invalid = await previewImport(corrupt, { workspace });
  assert.equal(invalid.status, 'blocked');
  assert.equal(invalid.fidelity, 'unsupported');
  assert.equal(invalid.markdown, '');
  assert.deepEqual(diagnosticCodes(invalid), ['PDF_INVALID']);
  assert.equal(invalid.diagnostics[0].source, '损坏样例.pdf');

  const encrypted = await previewImport(ENCRYPTED_PDF, { workspace });
  assert.equal(encrypted.status, 'blocked');
  assert.equal(encrypted.fidelity, 'unsupported');
  assert.equal(encrypted.markdown, '');
  assert.deepEqual(diagnosticCodes(encrypted), ['PDF_ENCRYPTED']);
  assert.equal(encrypted.diagnostics[0].source, 'encrypted.pdf');
  assert.deepEqual(await readdir(workspace), []);
});

test('forms and XFA block import while rich annotations and vector-only illustrations warn with pages', async (t) => {
  const workspace = await mkdtemp(join(tmpdir(), 'roadmap-pdf-boundaries-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));

  const formFile = await writeSource(t, '表单.pdf', formPdf());
  const form = await previewImport(formFile, { workspace, slug: 'pdf-form' });
  assert.equal(form.status, 'blocked');
  assert.ok(diagnosticCodes(form).includes('PDF_FORM_UNSUPPORTED'));
  assert.match(form.markdown, /# Form sample/);
  await assert.rejects(applyImport(form, { workspace, confirm: form.integrity }), /阻断/);

  const xfaFile = await writeSource(t, '动态表单.pdf', xfaPdf());
  const xfa = await previewImport(xfaFile, { workspace, slug: 'pdf-xfa' });
  assert.equal(xfa.status, 'blocked');
  assert.ok(diagnosticCodes(xfa).includes('PDF_XFA_UNSUPPORTED'));
  assert.match(xfa.markdown, /# XFA sample/);
  await assert.rejects(applyImport(xfa, { workspace, confirm: xfa.integrity }), /阻断/);

  const annotationFile = await writeSource(t, '批注.pdf', richAnnotationPdf());
  const annotation = await previewImport(annotationFile, { workspace, slug: 'pdf-annotation' });
  assert.equal(annotation.status, 'warning');
  assert.equal(annotation.fidelity, 'degraded');
  const annotationDiagnostic = annotation.diagnostics.find(({ code }) => code === 'PDF_ANNOTATION_UNSUPPORTED');
  assert.ok(annotationDiagnostic);
  assert.equal(annotationDiagnostic.page, 1);
  assert.match(annotationDiagnostic.message, /Text/);
  assert.match(annotation.markdown, /# Rich annotation sample/);

  const vectorFile = await writeSource(t, '矢量图.pdf', vectorIllustrationPdf());
  const vector = await previewImport(vectorFile, { workspace, slug: 'pdf-vector' });
  assert.equal(vector.status, 'warning');
  assert.equal(vector.fidelity, 'degraded');
  const vectorDiagnostic = vector.diagnostics.find(({ code }) => code === 'PDF_VECTOR_ILLUSTRATION');
  assert.ok(vectorDiagnostic);
  assert.equal(vectorDiagnostic.page, 1);
  assert.match(vector.markdown, /# Vector illustration sample/);

  const filledTableFile = await writeSource(t, '填充表头.pdf', filledTableHeaderPdf());
  const filledTable = await previewImport(filledTableFile, { workspace, slug: 'pdf-filled-table' });
  assert.equal(filledTable.status, 'ready', JSON.stringify(filledTable.diagnostics));
  assert.equal(filledTable.fidelity, 'preserved');
  assert.deepEqual(filledTable.diagnostics, []);
  assert.match(filledTable.markdown, /\| Name \| Value \|/);

  const linkFile = await writeSource(t, '特殊链接.pdf', linkAnnotationPdf(
    'Details [v1]', 'https://example.com/a(b)?q=hello%20world',
  ));
  const link = await previewImport(linkFile, { workspace, slug: 'pdf-special-link' });
  assert.equal(link.status, 'ready', JSON.stringify(link.diagnostics));
  assert.ok(link.markdown.includes('[Details \\[v1\\]](<https://example.com/a(b)?q=hello%20world>)'));
  assert.deepEqual(await readdir(workspace), []);
});

test('PDF plans participate in batch preview and confirmed apply after skipping a blocked scan', async (t) => {
  const { directory, workspace, file } = await example(t);
  const scan = join(directory, 'scan-only.pdf');
  await copyFile(join(PDF_FIXTURES, 'scan-only.pdf'), scan);
  const batch = await previewImportBatch([file, scan], { workspace });
  assert.equal(batch.status, 'blocked');
  assert.deepEqual(batch.entries.map(({ state, plan }) => ({ state, status: plan.status, codes: diagnosticCodes(plan) })), [
    { state: 'confirmable', status: 'warning', codes: ['ATTACHMENT_PRIVATE', 'ATTACHMENT_PRIVATE'] },
    { state: 'blocked', status: 'blocked', codes: ['SCANNED_PDF_UNSUPPORTED'] },
  ]);
  assert.equal(batch.entries[0].plan.format, 'pdf');
  assert.equal(batch.entries[1].plan.format, 'pdf');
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
  assert.equal(result.entries[0].state, 'applied');
  assert.deepEqual(result.entries[1], { index: 1, source: 'scan-only.pdf', state: 'skipped', written: [] });
  assert.equal(validateContent(await readWorkspace(workspace)).ok, true);
  assert.deepEqual(await readdir(join(workspace, 'src/content/points')), ['preserved-basic.md']);
  await assert.rejects(readdir(join(workspace, 'public')), { code: 'ENOENT' });
});

test('failed PDF attachment writes roll back the point and every approved attachment', async (t) => {
  const { workspace, file } = await example(t);
  const draft = await previewImport(file, { workspace, slug: 'pdf-rollback' });
  const plan = await previewImport(file, {
    workspace, slug: 'pdf-rollback', publishAttachments: draft.attachments.map(({ id }) => id),
  });
  assert.equal(plan.status, 'ready');
  let reached = false;
  await assert.rejects(duringWrites.run((_path, index) => {
    if (index === 3) {
      reached = true;
      throw new Error('模拟 PDF 附件写入失败');
    }
  }, () => applyImport(plan, { workspace, confirm: plan.integrity })), /模拟 PDF 附件写入失败/);
  assert.equal(reached, true);
  assert.deepEqual(await readdir(workspace), []);
});
