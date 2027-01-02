import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { cpus, release, totalmem } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { strFromU8, unzipSync } from 'fflate';
import { CANDIDATES } from './candidate-registry.mjs';
import { emptyStructure, median, sha256 } from './lib/shared.mjs';

const PROTOTYPE_DIR = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(PROTOTYPE_DIR, '..', 'fixtures');
const EVIDENCE = join(PROTOTYPE_DIR, 'evidence', 'results.json');
const executeFile = promisify(execFile);

const BASIC_IMAGE_SHA = '5031c2db35cd8e47ebaf5cd1c37e6b4bc04a2280a2152fce3f552e1f6f200445';
const LAYOUT_IMAGE_SHA = '6a732209956c73c425a24aeaf1e8ac59226429383814678020b10798eab4c3e3';
const TEXT_BOX_TEXT = '文本框提示：注意区分稳定排序与非稳定排序。';

const fixtureFiles = {
  basic: join(FIXTURES, 'preserved-basic.docx'),
  layout: join(FIXTURES, 'degraded-layout.docx'),
  complexTable: join(FIXTURES, 'degraded-complex-table.docx'),
  unsupported: join(FIXTURES, 'unsupported-content.docx'),
  corrupt: join(FIXTURES, 'corrupt-not-docx.docx'),
};

const manifest = JSON.parse(await readFile(join(FIXTURES, 'manifest.json'), 'utf8'));
assert.equal(manifest.synthetic, true);
assert.equal(manifest.generatedBy, 'docs/docx-proof/prototype/generate-fixtures.mjs');
assert.deepEqual(
  manifest.fixtures.map((fixture) => fixture.id),
  Object.keys(fixtureFiles),
);
assert.deepEqual(
  manifest.fixtures.map((fixture) => fixture.openable),
  [true, true, true, true, false],
);
for (const fixture of manifest.fixtures) {
  const bytes = await readFile(fixtureFiles[fixture.id]);
  assert.equal(bytes.byteLength, fixture.bytes, fixture.file + ' byte length changed');
  assert.equal(sha256(bytes), fixture.sha256, fixture.file + ' hash changed');
}
assert.ok(
  [
    'chinese-heading',
    'paragraph',
    'unordered-list',
    'ordered-list',
    'nested-list',
    'simple-table',
    'inline-image',
    'image-caption',
    'hyperlink',
    'basic-formatting',
  ].every((feature) => manifest.fixtures[0].features.includes(feature)),
);
assert.ok(
  ['floating-image', 'text-box', 'alternate-content-fallback'].every((feature) =>
    manifest.fixtures[1].features.includes(feature),
  ),
);
assert.ok(manifest.fixtures[2].features.includes('complex-table'));
assert.ok(manifest.fixtures[3].features.includes('tracked-changes'));
assert.ok(manifest.fixtures[3].features.includes('equation'));
assert.ok(manifest.fixtures[3].features.includes('footnote'));
assert.ok(manifest.fixtures[4].features.includes('corrupt-file'));

async function zipEntries(id) {
  return unzipSync(new Uint8Array(await readFile(fixtureFiles[id])));
}

// ---------------------------------------------------------------- raw OOXML

const basicZip = await zipEntries('basic');
const basicDocument = strFromU8(basicZip['word/document.xml']);
const basicRelationships = strFromU8(basicZip['word/_rels/document.xml.rels']);
assert.equal((basicDocument.match(/<wp:inline\b/g) ?? []).length, 1);
assert.equal((basicDocument.match(/<wp:anchor\b/g) ?? []).length, 0);
assert.equal((basicDocument.match(/<mc:AlternateContent\b/g) ?? []).length, 0);
assert.equal((basicDocument.match(/<w:hyperlink\b/g) ?? []).length, 2);
assert.equal((basicDocument.match(/<w:numPr>/g) ?? []).length, 7);
assert.equal((basicDocument.match(/<w:gridSpan\b|<w:vMerge\b/g) ?? []).length, 0);
assert.match(basicRelationships, /Id="rId4"[^>]*Target="media\/image1\.png"/);
assert.match(basicRelationships, /Id="rId5"[^>]*Target="https:\/\/example\.com\/algorithms"[^>]*TargetMode="External"/);
assert.match(basicRelationships, /Id="rId6"[^>]*Target="https:\/\/example\.com\/complexity"[^>]*TargetMode="External"/);
assert.equal(sha256(basicZip['word/media/image1.png']), BASIC_IMAGE_SHA);

const layoutZip = await zipEntries('layout');
const layoutDocument = strFromU8(layoutZip['word/document.xml']);
assert.equal((layoutDocument.match(/<wp:inline\b/g) ?? []).length, 0);
assert.equal((layoutDocument.match(/<wp:anchor\b/g) ?? []).length, 2);
assert.equal((layoutDocument.match(/<mc:AlternateContent\b/g) ?? []).length, 1);
assert.match(layoutDocument, /<mc:Choice Requires="wps">/);
assert.match(layoutDocument, /<mc:Fallback>/);
assert.equal((layoutDocument.match(/<w:txbxContent\b/g) ?? []).length, 2);
assert.equal(layoutDocument.split(TEXT_BOX_TEXT).length - 1, 2);
assert.equal(sha256(layoutZip['word/media/image1.png']), LAYOUT_IMAGE_SHA);
assert.match(strFromU8(layoutZip['word/_rels/document.xml.rels']), /Target="media\/image1\.png"/);

const complexTableZip = await zipEntries('complexTable');
const complexTableDocument = strFromU8(complexTableZip['word/document.xml']);
assert.match(complexTableDocument, /<w:gridSpan w:val="2"\/>/);
assert.match(complexTableDocument, /<w:vMerge w:val="restart"\/>/);
assert.match(complexTableDocument, /<w:vMerge w:val="continue"\/>/);

const unsupportedZip = await zipEntries('unsupported');
const unsupportedDocument = strFromU8(unsupportedZip['word/document.xml']);
assert.match(unsupportedDocument, /<w:ins\b/);
assert.match(unsupportedDocument, /<w:del\b/);
assert.match(unsupportedDocument, /<m:oMath\b/);
assert.match(unsupportedDocument, /<w:footnoteReference w:id="1"\/>/);
assert.match(strFromU8(unsupportedZip['word/footnotes.xml']), /合成脚注：脚注不在首版转换范围内。/);
assert.match(
  strFromU8(unsupportedZip['word/_rels/document.xml.rels']),
  /Type="[^"]*\/footnotes"[^>]*Target="footnotes.xml"/,
);

await assert.rejects(async () => unzipSync(new Uint8Array(await readFile(fixtureFiles.corrupt))));

// ---------------------------------------------------------------- selected results

function deepFreeze(value) {
  if (value && typeof value === 'object') {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

function summarize(samples) {
  return {
    samples,
    min: Math.min(...samples),
    median: Number(median(samples).toFixed(2)),
    max: Math.max(...samples),
  };
}

async function runCandidate(candidate) {
  const { stdout } = await executeFile(
    process.execPath,
    [join(PROTOTYPE_DIR, 'measure-worker.mjs'), candidate.id, JSON.stringify(fixtureFiles)],
    { maxBuffer: 32 * 1024 * 1024 },
  );
  return JSON.parse(stdout);
}

async function measureCandidate(candidate, repetitions = 5) {
  const runs = [];
  for (let index = 0; index < repetitions; index += 1) {
    const run = await runCandidate(candidate);
    if (index > 0) {
      assert.deepEqual(run.result, runs[0].result, candidate + ' returned inconsistent results');
    }
    runs.push(run);
  }
  return {
    result: runs.at(-1).result,
    measurement: {
      repetitions,
      elapsedMs: summarize(runs.map((run) => Number(run.metrics.elapsedMs.toFixed(2)))),
      maxRssKb: summarize(runs.map((run) => run.metrics.maxRssKb)),
      finalMemory: runs.at(-1).metrics,
    },
  };
}

async function loadCandidateProfile(descriptor) {
  const packages = [];
  for (const name of descriptor.packages) {
    const packageJson = JSON.parse(
      await readFile(join(PROTOTYPE_DIR, 'node_modules', name, 'package.json'), 'utf8'),
    );
    packages.push({
      name,
      version: packageJson.version,
      license: packageJson.license,
      directDependencies: packageJson.dependencies ?? {},
      engines: packageJson.engines ?? null,
      typesIncluded: Boolean(packageJson.types || packageJson.typings),
    });
  }
  return {
    ...descriptor,
    version: packages[0].version,
    license: packages[0].license,
    packages,
  };
}

const measuredCandidates = {};
for (const descriptor of CANDIDATES) {
  measuredCandidates[descriptor.id] = await measureCandidate(descriptor);
}

const selectedDocuments = measuredCandidates.ooxml.result.documents;
const basic = selectedDocuments.basic;
assert.equal(basic.fidelity, 'preserved');
assert.deepEqual(basic.diagnostics, []);
assert.deepEqual(
  basic.structure.headings.map(({ level, text }) => [level, text]),
  [
    [1, '数据结构与算法导论'],
    [2, '常见数据结构'],
    [2, '复杂度示例'],
  ],
);
assert.deepEqual(
  basic.structure.lists.map(({ ordered, level, text }) => [ordered, level, text]),
  [
    [false, 0, '数组：连续内存，支持随机访问。'],
    [false, 1, '扩容时通常按倍数申请新空间。'],
    [false, 0, '链表：节点通过指针连接，适合频繁插入。'],
    [false, 0, '哈希表：通过键值映射实现平均常数时间查询。'],
    [true, 0, '明确问题与输入规模。'],
    [true, 0, '写出递推关系或操作计数。'],
    [true, 0, '比较增长阶并解释结论。'],
  ],
);
assert.deepEqual(basic.structure.tables, [
  {
    rows: [
      ['数据结构', '查找', '插入'],
      ['数组', 'O(1)', 'O(n)'],
      ['链表', 'O(n)', 'O(1)'],
    ],
    complex: false,
  },
]);
assert.deepEqual(basic.structure.images, [
  {
    name: 'image1.png',
    mimeType: 'image/png',
    byteLength: 598,
    sha256: BASIC_IMAGE_SHA,
    width: 360,
    height: 110,
    kind: 'inline',
    alt: '数组与链表的存储方式',
    placeholder: '__docx__/image1.png',
  },
]);
assert.deepEqual(basic.structure.links, [
  { text: '访问算法参考示例', url: 'https://example.com/algorithms' },
  { text: '复杂度说明', url: 'https://example.com/complexity' },
]);
assert.deepEqual(basic.structure.formatting, {
  bold: ['输入规模'],
  italic: ['增长趋势'],
  underline: ['最坏情况'],
  strikethrough: ['平均情况'],
});
assert.deepEqual(basic.structure.textBoxes, []);
assert.deepEqual(basic.structure.attachments, []);
assert.match(basic.markdown, /^# 数据结构与算法导论\n/);
assert.match(basic.markdown, /## 常见数据结构\n/);
assert.match(
  basic.markdown,
  /分析算法时，需要关注\*\*输入规模\*\*、\*增长趋势\*、<u>最坏情况<\/u>和~~平均情况~~。/,
);
assert.match(
  basic.markdown,
  /- 数组：连续内存，支持随机访问。\n  - 扩容时通常按倍数申请新空间。\n- 链表：节点通过指针连接，适合频繁插入。\n- 哈希表：通过键值映射实现平均常数时间查询。/,
);
assert.match(
  basic.markdown,
  /1\. 明确问题与输入规模。\n2\. 写出递推关系或操作计数。\n3\. 比较增长阶并解释结论。/,
);
assert.match(basic.markdown, /!\[数组与链表的存储方式\]\(__docx__\/image1\.png\)/);
assert.match(basic.markdown, /图一：数组与链表的存储方式/);
assert.match(
  basic.markdown,
  /\[访问算法参考示例\]\(https:\/\/example\.com\/algorithms\)/,
);
assert.match(
  basic.markdown,
  /\[复杂度说明\]\(https:\/\/example\.com\/complexity\)/,
);
assert.match(
  basic.markdown,
  /\| 数据结构 \| 查找 \| 插入 \|\n\| --- \| --- \| --- \|\n\| 数组 \| O\(1\) \| O\(n\) \|\n\| 链表 \| O\(n\) \| O\(1\) \|/,
);
assert.match(basic.markdown, /合成样例，仅用于解析验证。$/);

const layout = selectedDocuments.layout;
assert.equal(layout.fidelity, 'degraded');
assert.deepEqual(
  layout.diagnostics.map(({ code, location }) => ({ code, location })),
  [
    { code: 'FLOATING_IMAGE', location: { paragraph: 3 } },
    { code: 'TEXT_BOX', location: { paragraph: 6 } },
  ],
);
assert.deepEqual(layout.structure.images, [
  {
    name: 'image1.png',
    mimeType: 'image/png',
    byteLength: 562,
    sha256: LAYOUT_IMAGE_SHA,
    width: 320,
    height: 120,
    kind: 'floating',
    alt: '浮动的排序示意图',
    placeholder: '__docx__/image1.png',
  },
]);
assert.deepEqual(layout.structure.textBoxes, [{ text: TEXT_BOX_TEXT }]);
assert.equal(layout.text.split(TEXT_BOX_TEXT).length - 1, 1);
assert.equal(layout.markdown.split(TEXT_BOX_TEXT).length - 1, 1);
assert.match(layout.markdown, /!\[浮动的排序示意图\]\(__docx__\/image1\.png\)/);
assert.match(layout.markdown, /图二：浮动的排序示意图/);
assert.match(layout.markdown, /^> 文本框提示：注意区分稳定排序与非稳定排序。$/m);
assert.match(layout.markdown, /文本框外正文：归并排序与快速排序的平均复杂度均为 O\(n log n\)。/);
assert.ok(layout.markdown.indexOf('图二：') < layout.markdown.indexOf('文本框内外文字'));
assert.ok(layout.markdown.indexOf('文本框内外文字') < layout.markdown.indexOf('> 文本框提示'));
assert.ok(layout.markdown.indexOf('> 文本框提示') < layout.markdown.indexOf('文本框外正文'));

const complexTable = selectedDocuments.complexTable;
assert.equal(complexTable.fidelity, 'degraded');
assert.deepEqual(
  complexTable.diagnostics.map(({ code, location }) => ({ code, location })),
  [{ code: 'COMPLEX_TABLE', location: { table: 1 } }],
);
assert.deepEqual(complexTable.structure.tables, [
  {
    rows: [
      ['延迟指标', '备注'],
      ['服务', 'P99', '200毫秒'],
      ['服务', 'QPS', '1200次/秒'],
    ],
    complex: true,
  },
]);
assert.match(
  complexTable.markdown,
  /- 延迟指标 \/ 备注\n- 服务 \/ P99 \/ 200毫秒\n- 服务 \/ QPS \/ 1200次\/秒/,
);
assert.doesNotMatch(complexTable.markdown, /\| --- \|/);
assert.doesNotMatch(complexTable.markdown, /<table\b/);

const unsupported = selectedDocuments.unsupported;
assert.equal(unsupported.fidelity, 'unsupported');
assert.deepEqual(
  unsupported.diagnostics.map(({ code, location }) => ({ code, location })),
  [
    { code: 'UNSUPPORTED_REVISION', location: { paragraph: 3 } },
    { code: 'UNSUPPORTED_REVISION', location: { paragraph: 3 } },
    { code: 'UNSUPPORTED_EQUATION', location: { paragraph: 4 } },
    { code: 'UNSUPPORTED_FOOTNOTE', location: { paragraph: 5 } },
  ],
);
assert.match(unsupported.markdown, /^# 导入不支持内容示例/);
assert.match(unsupported.markdown, /修订记录：新增的说明。/);
assert.match(unsupported.markdown, /脚注示例，脚注内容不在首版转换范围内。/);
assert.match(unsupported.markdown, /合成样例，仅用于解析验证。$/);
assert.doesNotMatch(unsupported.markdown, /E=mc²/);
assert.doesNotMatch(unsupported.markdown, /合成脚注/);
assert.doesNotMatch(unsupported.text, /删除的说明。/);
assert.match(unsupported.text, /新增的说明。/);

const corrupt = selectedDocuments.corrupt;
assert.equal(corrupt.fidelity, 'unsupported');
assert.deepEqual(corrupt.diagnostics.map(({ code }) => code), ['CORRUPT_DOCX']);
assert.equal(corrupt.markdown, '');
assert.equal(corrupt.text, '');
assert.deepEqual(corrupt.structure, emptyStructure());

// ---------------------------------------------------------------- comparisons

const basicPhrases = [
  '数据结构与算法导论',
  '算法是解决问题的明确步骤。分析时间复杂度时，需要同时考虑输入规模和增长趋势。',
  '分析算法时，需要关注输入规模、增长趋势、最坏情况和平均情况。',
  '常见数据结构',
  '数组：连续内存，支持随机访问。',
  '扩容时通常按倍数申请新空间。',
  '链表：节点通过指针连接，适合频繁插入。',
  '哈希表：通过键值映射实现平均常数时间查询。',
  '复杂度示例',
  '明确问题与输入规模。',
  '写出递推关系或操作计数。',
  '比较增长阶并解释结论。',
  '下图展示数组与链表的存储方式。',
  '图一：数组与链表的存储方式',
  '访问算法参考示例',
  '复杂度说明',
  '数据结构',
  '查找',
  '插入',
  '数组',
  'O(1)',
  'O(n)',
  '链表',
  '合成样例，仅用于解析验证。',
];
const layoutPhrases = [
  '浮动图片与文本框',
  '本样例包含一幅浮动图片和一个文本框，用于验证降级诊断。',
  '图二：浮动的排序示意图',
  '文本框内外文字都应保留，且不能重复。',
  TEXT_BOX_TEXT,
  '文本框外正文：归并排序与快速排序的平均复杂度均为 O(n log n)。',
];
const complexTablePhrases = [
  '复杂表格样例',
  '下表包含合并单元格，用于验证复杂表格降级。',
  '延迟指标',
  '备注',
  '服务',
  'P99',
  '200毫秒',
  'QPS',
  '1200次/秒',
  '说明：合并单元格无法用普通 Markdown 表格无损表达。',
];

function contentText(value) {
  return String(value ?? '').replace(/\s+/g, '');
}

function phraseCoverage(text, phrases) {
  const haystack = contentText(text);
  const matched = phrases.filter((phrase) => haystack.includes(contentText(phrase)));
  return {
    total: phrases.length,
    matched: matched.length,
    missing: phrases.filter((phrase) => !matched.includes(phrase)),
  };
}

function analyzeCandidate(candidate) {
  const { basic: basicDoc, layout: layoutDoc, complexTable: tableDoc, unsupported: unsupportedDoc, corrupt: corruptDoc } =
    candidate.documents;
  return {
    basic: {
      phrases: phraseCoverage(basicDoc.text, basicPhrases),
      headingLevels: basicDoc.structure.headings.map((heading) => heading.level),
      lists: basicDoc.structure.lists.length,
      nestedLists: basicDoc.structure.lists.filter((item) => item.level > 0).length,
      tableRows: basicDoc.structure.tables[0]?.rows ?? null,
      images: basicDoc.structure.images.length,
      imageSha256s: basicDoc.structure.images.map((image) => image.sha256),
      imageDimensions: basicDoc.structure.images.map((image) => [image.width, image.height]),
      linkUrls: basicDoc.structure.links.map((link) => link.url),
      formattingPresence: {
        bold: basicDoc.structure.formatting.bold.includes('输入规模'),
        italic: basicDoc.structure.formatting.italic.includes('增长趋势'),
        underline: basicDoc.structure.formatting.underline.includes('最坏情况'),
        strikethrough: basicDoc.structure.formatting.strikethrough.includes('平均情况'),
      },
      captionPresent: contentText(basicDoc.text).includes(contentText('图一：数组与链表的存储方式')),
      markdownHasCleanTable:
        /\| 数据结构 \| 查找 \| 插入 \|\n\| --- \| --- \| --- \|\n\| 数组 \| O\(1\) \| O\(n\) \|\n\| 链表 \| O\(n\) \| O\(1\) \|/.test(
          basicDoc.markdown,
        ),
      markdownFeatures: {
        hasFrontmatter: basicDoc.markdown.startsWith('---\n'),
        hasHeadingAnchors: /\{#[^}]+\}/.test(basicDoc.markdown),
        hasInlineHtml: /<div\b|<table\b|<p\b/.test(basicDoc.markdown),
        hasDataUri: /data:image\//.test(basicDoc.markdown),
        hasAttachmentPlaceholder: /__docx__\//.test(basicDoc.markdown),
      },
    },
    layout: {
      phrases: phraseCoverage(layoutDoc.text, layoutPhrases),
      fidelity: layoutDoc.fidelity,
      diagnosticCodes: layoutDoc.diagnostics.map((diagnostic) => diagnostic.code),
      floatingImageDiagnosed: layoutDoc.diagnostics.some(
        (diagnostic) => diagnostic.code === 'FLOATING_IMAGE',
      ),
      textBoxDiagnosed: layoutDoc.diagnostics.some((diagnostic) => diagnostic.code === 'TEXT_BOX'),
      imageSha256s: layoutDoc.structure.images.map((image) => image.sha256),
      imageKind: layoutDoc.structure.images[0]?.kind ?? null,
      textBoxOccurrences:
        contentText(layoutDoc.text).split(contentText(TEXT_BOX_TEXT)).length - 1,
      textBoxesStructured: layoutDoc.structure.textBoxes.length,
      markdownQuote: layoutDoc.markdown.includes(`> ${TEXT_BOX_TEXT}`),
    },
    complexTable: {
      phrases: phraseCoverage(tableDoc.text, complexTablePhrases),
      fidelity: tableDoc.fidelity,
      diagnosticCodes: tableDoc.diagnostics.map((diagnostic) => diagnostic.code),
      complex: tableDoc.structure.tables[0]?.complex ?? false,
      warning: tableDoc.diagnostics.some((diagnostic) => diagnostic.code === 'COMPLEX_TABLE'),
      markdownHasGfmTable: /\|\s*---\s*\|/.test(tableDoc.markdown),
      markdownHasHtmlTable: /<table\b/i.test(tableDoc.markdown),
      markdownHasBulletRows: tableDoc.markdown.split('\n').some((line) => line.startsWith('- ')),
    },
    unsupported: {
      fidelity: unsupportedDoc.fidelity,
      diagnosticCodes: unsupportedDoc.diagnostics.map((diagnostic) => diagnostic.code),
      revisionDiagnosed: unsupportedDoc.diagnostics.some(
        (diagnostic) => diagnostic.code === 'UNSUPPORTED_REVISION',
      ),
      equationDiagnosed: unsupportedDoc.diagnostics.some(
        (diagnostic) => diagnostic.code === 'UNSUPPORTED_EQUATION',
      ),
      footnoteDiagnosed: unsupportedDoc.diagnostics.some(
        (diagnostic) => diagnostic.code === 'UNSUPPORTED_FOOTNOTE',
      ),
      equationInMarkdown: unsupportedDoc.markdown.includes('E=mc²'),
      footnoteTextInMarkdown: unsupportedDoc.markdown.includes('合成脚注'),
      deletedTextPresent: unsupportedDoc.text.includes('删除的说明。'),
      insertedTextPresent: unsupportedDoc.text.includes('新增的说明。'),
    },
    corrupt: {
      fidelity: corruptDoc.fidelity,
      diagnosticCodes: corruptDoc.diagnostics.map((diagnostic) => diagnostic.code),
      markdownEmpty: corruptDoc.markdown === '',
      textEmpty: corruptDoc.text === '',
    },
  };
}

const comparisonCandidates = CANDIDATES.map(({ id }) => measuredCandidates[id].result);
const analyses = comparisonCandidates.map(analyzeCandidate);
const [selectedAnalysis, mammothAnalysis, officeAnalysis] = analyses;

for (const analysis of analyses) {
  assert.equal(analysis.basic.phrases.matched, basicPhrases.length);
  assert.deepEqual(analysis.basic.headingLevels, [1, 2, 2]);
  assert.equal(analysis.basic.lists, 7);
  assert.equal(analysis.basic.nestedLists, 1);
  assert.deepEqual(analysis.basic.tableRows, [
    ['数据结构', '查找', '插入'],
    ['数组', 'O(1)', 'O(n)'],
    ['链表', 'O(n)', 'O(1)'],
  ]);
  assert.equal(analysis.basic.images, 1);
  assert.deepEqual(analysis.basic.imageSha256s, [BASIC_IMAGE_SHA]);
  assert.deepEqual(analysis.basic.imageDimensions, [[360, 110]]);
  assert.deepEqual(analysis.basic.linkUrls, [
    'https://example.com/algorithms',
    'https://example.com/complexity',
  ]);
  assert.deepEqual(analysis.basic.formattingPresence, {
    bold: true,
    italic: true,
    underline: true,
    strikethrough: true,
  });
  assert.equal(analysis.basic.captionPresent, true);
  assert.equal(analysis.layout.phrases.matched, layoutPhrases.length);
  assert.deepEqual(analysis.layout.imageSha256s, [LAYOUT_IMAGE_SHA]);
  assert.equal(analysis.layout.textBoxOccurrences, 1);
  assert.equal(analysis.complexTable.phrases.matched, complexTablePhrases.length);
  assert.equal(analysis.complexTable.complex, true);
  assert.equal(analysis.unsupported.deletedTextPresent, false);
  assert.equal(analysis.unsupported.insertedTextPresent, true);
  assert.equal(analysis.corrupt.fidelity, 'unsupported');
  assert.deepEqual(analysis.corrupt.diagnosticCodes, ['CORRUPT_DOCX']);
  assert.equal(analysis.corrupt.markdownEmpty, true);
  assert.equal(analysis.corrupt.textEmpty, true);
}

assert.equal(selectedAnalysis.layout.fidelity, 'degraded');
assert.deepEqual(selectedAnalysis.layout.diagnosticCodes, ['FLOATING_IMAGE', 'TEXT_BOX']);
assert.equal(selectedAnalysis.layout.floatingImageDiagnosed, true);
assert.equal(selectedAnalysis.layout.textBoxDiagnosed, true);
assert.equal(selectedAnalysis.layout.imageKind, 'floating');
assert.equal(selectedAnalysis.layout.textBoxesStructured, 1);
assert.equal(selectedAnalysis.layout.markdownQuote, true);
assert.equal(selectedAnalysis.complexTable.warning, true);
assert.equal(selectedAnalysis.complexTable.markdownHasGfmTable, false);
assert.equal(selectedAnalysis.complexTable.markdownHasBulletRows, true);
assert.equal(selectedAnalysis.unsupported.fidelity, 'unsupported');
assert.deepEqual(selectedAnalysis.unsupported.diagnosticCodes, [
  'UNSUPPORTED_REVISION',
  'UNSUPPORTED_REVISION',
  'UNSUPPORTED_EQUATION',
  'UNSUPPORTED_FOOTNOTE',
]);
assert.equal(selectedAnalysis.unsupported.equationInMarkdown, false);
assert.equal(selectedAnalysis.unsupported.footnoteTextInMarkdown, false);
assert.equal(selectedAnalysis.basic.markdownHasCleanTable, true);
assert.equal(selectedAnalysis.basic.markdownFeatures.hasFrontmatter, false);
assert.equal(selectedAnalysis.basic.markdownFeatures.hasHeadingAnchors, false);
assert.equal(selectedAnalysis.basic.markdownFeatures.hasInlineHtml, false);
assert.equal(selectedAnalysis.basic.markdownFeatures.hasDataUri, false);
assert.equal(selectedAnalysis.basic.markdownFeatures.hasAttachmentPlaceholder, true);

assert.equal(mammothAnalysis.layout.fidelity, 'preserved');
assert.deepEqual(mammothAnalysis.layout.diagnosticCodes, []);
assert.equal(mammothAnalysis.layout.floatingImageDiagnosed, false);
assert.equal(mammothAnalysis.layout.textBoxDiagnosed, false);
assert.equal(mammothAnalysis.layout.imageKind, null);
assert.equal(mammothAnalysis.layout.textBoxesStructured, 0);
assert.equal(mammothAnalysis.layout.markdownQuote, false);
assert.equal(mammothAnalysis.complexTable.warning, false);
assert.equal(mammothAnalysis.complexTable.markdownHasGfmTable, true);
assert.equal(mammothAnalysis.unsupported.fidelity, 'degraded');
assert.deepEqual(mammothAnalysis.unsupported.diagnosticCodes, ['MAMMOTH_WARNING']);
assert.equal(mammothAnalysis.unsupported.revisionDiagnosed, false);
assert.equal(mammothAnalysis.unsupported.equationDiagnosed, false);
assert.equal(mammothAnalysis.unsupported.footnoteDiagnosed, false);
assert.equal(mammothAnalysis.unsupported.equationInMarkdown, false);
assert.equal(mammothAnalysis.unsupported.footnoteTextInMarkdown, true);
assert.equal(mammothAnalysis.basic.markdownHasCleanTable, false);
assert.equal(mammothAnalysis.basic.markdownFeatures.hasFrontmatter, false);
assert.equal(mammothAnalysis.basic.markdownFeatures.hasDataUri, false);
assert.equal(mammothAnalysis.basic.markdownFeatures.hasAttachmentPlaceholder, true);

assert.equal(officeAnalysis.layout.fidelity, 'preserved');
assert.deepEqual(officeAnalysis.layout.diagnosticCodes, []);
assert.equal(officeAnalysis.layout.floatingImageDiagnosed, false);
assert.equal(officeAnalysis.layout.textBoxDiagnosed, false);
assert.equal(officeAnalysis.layout.imageKind, null);
assert.equal(officeAnalysis.layout.textBoxesStructured, 1);
assert.equal(officeAnalysis.layout.markdownQuote, false);
assert.equal(officeAnalysis.complexTable.warning, false);
assert.equal(officeAnalysis.complexTable.markdownHasHtmlTable, true);
assert.equal(officeAnalysis.complexTable.markdownHasGfmTable, false);
assert.equal(officeAnalysis.unsupported.fidelity, 'preserved');
assert.deepEqual(officeAnalysis.unsupported.diagnosticCodes, []);
assert.equal(officeAnalysis.unsupported.revisionDiagnosed, false);
assert.equal(officeAnalysis.unsupported.equationDiagnosed, false);
assert.equal(officeAnalysis.unsupported.footnoteDiagnosed, false);
assert.equal(officeAnalysis.unsupported.equationInMarkdown, true);
assert.equal(officeAnalysis.unsupported.footnoteTextInMarkdown, true);
assert.equal(officeAnalysis.basic.markdownHasCleanTable, false);
assert.equal(officeAnalysis.basic.markdownFeatures.hasFrontmatter, true);
assert.equal(officeAnalysis.basic.markdownFeatures.hasHeadingAnchors, true);
assert.equal(officeAnalysis.basic.markdownFeatures.hasInlineHtml, true);
assert.equal(officeAnalysis.basic.markdownFeatures.hasDataUri, true);
assert.equal(officeAnalysis.basic.markdownFeatures.hasAttachmentPlaceholder, false);

const profiles = await Promise.all(CANDIDATES.map(loadCandidateProfile));
const evidencePayload = {
  version: 1,
  generatedAt: new Date().toISOString(),
  environment: {
    node: process.version,
    platform: process.platform,
    release: release(),
    arch: process.arch,
    cpu: cpus()[0]?.model ?? '',
    totalMemoryBytes: totalmem(),
  },
  fixtures: manifest.fixtures,
  selection: {
    candidate: 'ooxml',
    libraries: ['fflate', '@xmldom/xmldom'],
    adr: 'docs/adr/0008-docx-parsing-contract.md',
    rationale: [
      '可直接读取 document.xml、styles.xml、numbering.xml 与 relationships，原生标题、列表、表格、链接和直接文字格式均有确定结果',
      'wp:inline 与 wp:anchor 在 XML 中可区分，浮动图片可以提取媒体并产生可定位的 FLOATING_IMAGE 诊断',
      'mc:AlternateContent 只处理 Choice 或 Fallback 一个分支，文本框内容只输出一次并可产生 TEXT_BOX 诊断',
      '合并单元格、修订、公式和脚注可明确判定为降级或明确不支持，损坏压缩包给出 CORRUPT_DOCX',
      '两个小型 MIT 依赖，运行成本低于自带 PDF/OCR 全量依赖的方案',
    ],
    rejected: [
      {
        candidate: 'mammoth',
        reasons: [
          'wp:anchor 浮动图片被当作普通内嵌图片输出，无 FLOATING_IMAGE 诊断且不记录浮动类型',
          '文本框内容被展开为普通段落，不产生 TEXT_BOX 诊断，也不保留文本框结构',
          '合并单元格复杂表格转成 Markdown 后无 COMPLEX_TABLE 警告，表头与行内容出现异常空白',
          '修订与脚注无诊断，公式只产生泛化的未识别元素警告',
        ],
      },
      {
        candidate: 'officeparser',
        reasons: [
          '浮动图片、文本框、复杂表格、公式、脚注与修订都没有诊断，fidelity 全部报告为 preserved 或 degraded(仅警告)，无法阻断不支持内容',
          'Markdown 输出带 YAML frontmatter、标题锚点、HTML div/table 包裹、data URI 图片、LaTeX 公式与脚注语法，超出目标知识点的干净 Markdown 契约',
          '依赖 pdfjs-dist、tesseract.js、file-type 等 5 个直接依赖与大量传递依赖，engines 要求 Node >=24.22.1，本机 Node 24.15.0 触发 EBADENGINE',
          '图片与表格结构需要从 AST 二次适配才能得到与其它候选一致的字段',
        ],
      },
    ],
  },
  candidates: profiles.map((profile, index) => ({
    ...profile,
    measurement: measuredCandidates[profile.id].measurement,
    analysis: analyses[index],
    documents: deepFreeze(measuredCandidates[profile.id].result.documents),
  })),
  assertions: {
    fixtureHashesMatch: true,
    selectedBasicPreserved: basic.fidelity === 'preserved',
    selectedLayoutDegraded: layout.fidelity === 'degraded',
    selectedComplexTableDegraded: complexTable.fidelity === 'degraded',
    selectedUnsupportedBlocked: unsupported.fidelity === 'unsupported',
    selectedCorruptBlocked: corrupt.fidelity === 'unsupported',
    alternatingContentTextOccurrencesInXml: layoutDocument.split(TEXT_BOX_TEXT).length - 1,
    alternatingContentTextOccurrencesInSelectedOutput:
      layout.text.split(TEXT_BOX_TEXT).length - 1,
    comparedParsers: CANDIDATES.length,
  },
};
await mkdir(dirname(EVIDENCE), { recursive: true });
await writeFile(EVIDENCE, `${JSON.stringify(evidencePayload, null, 2)}\n`, 'utf8');

const evidence = JSON.parse(await readFile(EVIDENCE, 'utf8'));
assert.equal(evidence.fixtures.length, manifest.fixtures.length);
assert.equal(evidence.candidates.length, CANDIDATES.length);
assert.equal(evidence.selection.candidate, 'ooxml');
assert.equal(evidence.assertions.alternatingContentTextOccurrencesInXml, 2);
assert.equal(evidence.assertions.alternatingContentTextOccurrencesInSelectedOutput, 1);
for (const candidate of evidence.candidates) {
  assert.ok(candidate.packages.length > 0);
  assert.ok(candidate.measurement.elapsedMs.median > 0);
  assert.ok(candidate.measurement.maxRssKb.median > 0);
}

console.log('DOCX proof contracts and evidence passed.');
for (const candidate of evidence.candidates) {
  console.log(
    `${candidate.id}: ${candidate.measurement.elapsedMs.median} ms median, ${candidate.measurement.maxRssKb.median} KiB peak RSS median`,
  );
}
