import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { cpus, release, totalmem } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { getDocument, VerbosityLevel } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { CANDIDATES } from './candidate-registry.mjs';
import { median, sha256 } from './lib/shared.mjs';

const PROTOTYPE_DIR = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(PROTOTYPE_DIR, '..', 'fixtures');
const EVIDENCE = join(PROTOTYPE_DIR, 'evidence', 'results.json');
const executeFile = promisify(execFile);

// Even a broken font can leave an extractable text layer. All fixtures have
// a Chinese title in the same region, with no borders or other graphics there.
async function visibleTitlePixels(bytes) {
  const task = getDocument({ data: new Uint8Array(bytes), useSystemFonts: false, verbosity: VerbosityLevel.ERRORS });
  try {
    const doc = await task.promise;
    const page = await doc.getPage(1);
    const viewport = page.getViewport({ scale: 1 });
    const canvas = doc.canvasFactory.create(Math.ceil(viewport.width), Math.ceil(viewport.height));
    try {
      await page.render({ canvasContext: canvas.context, viewport }).promise;
      const pixels = canvas.context.getImageData(40, 40, 330, 50).data;
      return pixels.filter((value, index) => index % 4 === 0 && value < 155).length;
    } finally {
      doc.canvasFactory.destroy(canvas);
    }
  } finally {
    await task.destroy();
  }
}

const renderedTitlePixels = {};
const fixtures = {};
const manifest = JSON.parse(await readFile(join(FIXTURES, 'manifest.json'), 'utf8'));
assert.equal(manifest.synthetic, true);
assert.deepEqual(
  manifest.fixtures.map((fixture) => fixture.id),
  ['basic', 'columns', 'complexTable', 'scan', 'mixed', 'layout'],
);
for (const fixture of manifest.fixtures) {
  assert.equal(basename(fixture.file), fixture.file);
  assert.match(fixture.file, /\.pdf$/);
  fixtures[fixture.id] = join(FIXTURES, fixture.file);
  const bytes = await readFile(fixtures[fixture.id]);
  assert.equal(bytes.byteLength, fixture.bytes);
  assert.equal(sha256(bytes), fixture.sha256);
  renderedTitlePixels[fixture.id] = await visibleTitlePixels(bytes);
  assert.ok(renderedTitlePixels[fixture.id] > 200, fixture.file + ' has no visible title');
}
assert.ok(
  ['chinese-heading', 'paragraph', 'unordered-list', 'ordered-list', 'simple-table', 'image', 'hyperlink', 'embedded-attachment']
    .every((feature) => manifest.fixtures[0].features.includes(feature)),
);
assert.ok(manifest.fixtures[1].features.includes('multi-column'));
assert.ok(manifest.fixtures[2].features.includes('complex-table'));
assert.ok(manifest.fixtures[3].features.includes('scanned-image-only'));
assert.ok(manifest.fixtures[4].features.includes('scanned-second-page'));
assert.ok(manifest.fixtures[5].features.includes('same-label-links'));

async function runCandidate(candidate) {
  const { stdout } = await executeFile(
    process.execPath,
    [join(PROTOTYPE_DIR, 'measure-worker.mjs'), candidate, JSON.stringify(fixtures)],
    { cwd: PROTOTYPE_DIR, maxBuffer: 50 * 1024 * 1024 },
  );
  return JSON.parse(stdout);
}

function summarize(samples) {
  return {
    samples,
    min: Math.min(...samples),
    median: Number(median(samples).toFixed(2)),
    max: Math.max(...samples),
  };
}

async function measureCandidate(candidate, repetitions = 5) {
  const runs = [];
  for (let index = 0; index < repetitions; index += 1) {
    const run = await runCandidate(candidate);
    if (index > 0) assert.deepEqual(run.result, runs[0].result, candidate + ' returned inconsistent results');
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

async function loadPackageProfile(descriptor) {
  const packageJson = JSON.parse(
    await readFile(join(PROTOTYPE_DIR, 'node_modules', descriptor.package, 'package.json'), 'utf8'),
  );
  return {
    ...descriptor,
    version: packageJson.version,
    license: packageJson.license,
    directDependencies: packageJson.dependencies ?? {},
    optionalDependencies: packageJson.optionalDependencies ?? {},
    typesIncluded: Boolean(packageJson.types || packageJson.typings),
  };
}

const measuredCandidates = {};
for (const descriptor of CANDIDATES) {
  measuredCandidates[descriptor.id] = await measureCandidate(descriptor.id);
}
const result = measuredCandidates.pdfjs.result;
const basic = result.documents.basic;

assert.equal(basic.fidelity, 'preserved');
assert.deepEqual(basic.diagnostics, []);
assert.match(basic.text, /数据结构与算法导论/);
assert.match(basic.text, /算法是解决问题的明确步骤。分析时间复杂度时，需要同时考虑输入规模和增长趋势。/);
assert.deepEqual(basic.structure.headings.map(({ level, text }) => [level, text]), [
  [1, '数据结构与算法导论'],
  [2, '常见数据结构'],
  [2, '复杂度示例'],
]);
assert.deepEqual(basic.structure.lists.map((item) => item.ordered), [false, false, false, true, true, true]);
assert.deepEqual(basic.structure.tables[0].rows, [
  ['数据结构', '查找', '插入'],
  ['数组', 'O(1)', 'O(n)'],
  ['链表', 'O(n)', 'O(1)'],
]);
assert.deepEqual(basic.structure.tables[0].detection, {
  reasons: [],
  partialVerticalSegments: 0,
});
assert.equal(basic.structure.images.length, 1);
assert.equal(basic.structure.images[0].width, 720);
assert.equal(basic.structure.images[0].height, 220);
assert.equal(basic.structure.images[0].sha256, '333f0a270640451c4f7ee56d335d3f3365f46093568cc82eb56979b4cfab1ce1');
assert.match(basic.markdown, /图一：数组与链表的存储方式/);
assert.equal(basic.structure.links.length, 1);
assert.equal(basic.structure.links[0].url, 'https://example.com/algorithms');
assert.equal(basic.structure.attachments.length, 1);
assert.equal(basic.structure.attachments[0].name, 'algorithm-checklist.txt');
assert.equal(basic.structure.attachments[0].byteLength, 66);
assert.equal(basic.structure.attachments[0].sha256, '0e291196601b9d4371ec5d1a6b50962fb08bde2cdfa5dff3bc076178fb6bade4');
assert.match(basic.markdown, /- 数组：连续内存，支持随机访问。/);
assert.match(basic.markdown, /1\. 明确问题与输入规模。/);
assert.match(
  basic.markdown,
  /- 数组：连续内存，支持随机访问。\n- 链表：节点通过指针连接，适合频繁插入。\n- 哈希表：通过键值映射实现平均常数时间查询。/,
);
assert.match(
  basic.markdown,
  /1\. 明确问题与输入规模。\n2\. 写出递推关系或操作计数。\n3\. 比较增长阶并解释结论。/,
);
assert.match(
  basic.markdown,
  /\| 数据结构 \| 查找 \| 插入 \|\n\| --- \| --- \| --- \|\n\| 数组 \| O\(1\) \| O\(n\) \|\n\| 链表 \| O\(n\) \| O\(1\) \|/,
);
assert.doesNotMatch(basic.markdown, /\| 数据结构 \| 查找 \| 插入 \|\n\n/);
assert.match(
  basic.markdown,
  /\[访问算法参考示例\]\(https:\/\/example\.com\/algorithms\)/,
);

const columns = result.documents.columns;
assert.equal(columns.fidelity, 'degraded');
assert.ok(columns.diagnostics.some((diagnostic) => diagnostic.code === 'MULTI_COLUMN_LAYOUT'));
assert.equal(columns.structure.headings.length, 3);
assert.deepEqual(
  columns.structure.headings.filter((heading) => heading.uncertain).map((heading) => heading.text),
  ['请求阶段', '处理阶段'],
);
assert.equal(
  columns.diagnostics.filter((diagnostic) => diagnostic.code === 'HEADING_UNCERTAIN').length,
  2,
);
const leftFirst = columns.text.indexOf('请求进入网关，网关完成鉴权、限流与路由。');
const leftSecond = columns.text.indexOf('路由结果决定请求交给哪个服务实例。');
const rightFirst = columns.text.indexOf('工作线程领取任务并读取共享状态。');
const rightSecond = columns.text.indexOf('慢任务需要设置超时与背压保护。');
const bottom = columns.text.indexOf('两栏内容必须按左栏后右栏的顺序阅读，不能逐行交错拼接。');
assert.ok(leftFirst >= 0 && leftSecond > leftFirst);
assert.ok(rightFirst > leftSecond && rightSecond > rightFirst && bottom > rightSecond);

const complexTable = result.documents.complexTable;
assert.equal(complexTable.fidelity, 'degraded');
assert.ok(complexTable.diagnostics.some((diagnostic) => diagnostic.code === 'COMPLEX_TABLE'));
assert.equal(complexTable.structure.tables.length, 1);
assert.equal(complexTable.structure.tables[0].complex, true);
assert.deepEqual(complexTable.structure.tables[0].detection, {
  reasons: ['inconsistent-cell-count', 'irregular-grid', 'repeated-leading-header'],
  partialVerticalSegments: 1,
});
assert.deepEqual(complexTable.structure.tables[0].rows, [
  ['阶段', '延迟指标', '吞吐指标'],
  ['阶段', 'P50', 'P99', 'QPS'],
  ['读取', '12毫秒', '45毫秒', '1200次/秒'],
  ['写入', '20毫秒', '80毫秒', '600次/秒'],
]);
for (const value of ['延迟指标', 'P50', 'P99', 'QPS', '1200次/秒', '600次/秒']) {
  assert.match(complexTable.markdown, new RegExp(value));
}

const scan = result.documents.scan;
assert.equal(scan.fidelity, 'unsupported');
assert.ok(scan.diagnostics.some((diagnostic) => diagnostic.code === 'SCANNED_PDF_UNSUPPORTED'));
assert.equal(scan.text.trim(), '');
assert.equal(scan.markdown.trim(), '');
assert.equal(scan.ocrAttempted, false);
assert.ok(scan.structure.images.length >= 1);
assert.deepEqual(scan.structure.links, []);
assert.deepEqual(scan.structure.attachments, []);

const { mixed, layout } = result.documents;
assert.equal(mixed.pages, 2);
assert.equal(mixed.fidelity, 'unsupported');
assert.match(mixed.text, /第一页含有文字/);
assert.ok(mixed.diagnostics.some((item) => item.page === 2 && item.code === 'SCANNED_PDF_UNSUPPORTED'));
assert.equal(mixed.ocrAttempted, false);
assert.equal(mixed.structure.images[0].sha256, scan.structure.images[0].sha256);

assert.equal(layout.fidelity, 'degraded');
assert.ok(layout.diagnostics.some((item) => item.code === 'MULTI_COLUMN_LAYOUT'));
assert.match(layout.markdown, /请求进入网关\s+完成鉴权\s+请求到达服务\s+执行业务逻辑\s+服务返回响应\s+记录耗时/);
assert.equal(layout.structure.tables.length, 1);
assert.deepEqual(layout.structure.tables[0].rows, [['指标', '数值'], ['请求量', '100次'], ['耗时', '15毫秒']]);
assert.match(layout.markdown, /\| 指标 \| 数值 \|\n\| --- \| --- \|/);
assert.deepEqual(layout.markdown.match(/\[查看指标说明\]\([^)]+\)/g), [
  '[查看指标说明](https://example.com/requests)',
  '[查看指标说明](https://example.com/latency)',
]);

const comparisonCandidates = CANDIDATES.map(({ id }) => measuredCandidates[id].result);
assert.equal(comparisonCandidates.length, 3);
for (const candidate of comparisonCandidates) {
  assert.deepEqual(Object.keys(candidate.documents), Object.keys(fixtures));
}

const basicPhrases = [
  '数据结构与算法导论',
  '算法是解决问题的明确步骤。分析时间复杂度时，需要同时考虑输入规模和增长趋势。',
  '数组：连续内存，支持随机访问。',
  '链表：节点通过指针连接，适合频繁插入。',
  '哈希表：通过键值映射实现平均常数时间查询。',
  '明确问题与输入规模。',
  '写出递推关系或操作计数。',
  '比较增长阶并解释结论。',
  '数据结构',
  '查找',
  '插入',
  'O(1)',
  'O(n)',
  '图一：数组与链表的存储方式',
  '访问算法参考示例',
];
const columnPhrases = [
  '请求进入网关，网关完成鉴权、限流与路由。',
  '路由结果决定请求交给哪个服务实例。',
  '网关同时记录请求编号与超时时间。',
  '工作线程领取任务并读取共享状态。',
  '慢任务需要设置超时与背压保护。',
  '结果写回缓存后通知等待中的调用方。',
];
const complexTablePhrases = [
  '阶段',
  '延迟指标',
  '吞吐指标',
  'P50',
  'P99',
  'QPS',
  '读取',
  '12毫秒',
  '45毫秒',
  '1200次/秒',
  '写入',
  '20毫秒',
  '80毫秒',
  '600次/秒',
];

function contentText(value) {
  return String(value ?? '')
    .replace(/^--\s*\d+\s+of\s+\d+\s*--$/gm, '')
    .replace(/\s+/g, '');
}

function phraseCoverage(text, phrases) {
  const normalized = contentText(text);
  const matched = phrases.filter((phrase) => normalized.includes(contentText(phrase)));
  return {
    matched: matched.length,
    total: phrases.length,
    missing: phrases.filter((phrase) => !matched.includes(phrase)),
  };
}

function inOrder(text, phrases) {
  const normalized = contentText(text);
  let cursor = 0;
  for (const phrase of phrases) {
    const index = normalized.indexOf(contentText(phrase), cursor);
    if (index < 0) return false;
    cursor = index + contentText(phrase).length;
  }
  return true;
}

function analyzeCandidate(candidate) {
  const { basic, columns, complexTable, scan, mixed, layout } = candidate.documents;
  return {
    basic: {
      phrases: phraseCoverage(basic.text, basicPhrases),
      headings: basic.structure.headings.length,
      emptyHeadings: basic.structure.headings.filter((heading) => !heading.text).length,
      lists: basic.structure.lists.length,
      tables: basic.structure.tables.length,
      tableRows: basic.structure.tables[0]?.rows ?? null,
      images: basic.structure.images.length,
      links: basic.structure.links.length,
      linkUrls: basic.structure.links.map((link) => link.url),
      attachments: basic.structure.attachments.length,
      attachmentNames: basic.structure.attachments.map((attachment) => attachment.name),
    },
    columns: {
      phrases: phraseCoverage(columns.text, columnPhrases),
      readingOrderCorrect: inOrder(columns.text, columnPhrases),
    },
    complexTable: {
      phrases: phraseCoverage(complexTable.text, complexTablePhrases),
      tables: complexTable.structure.tables.length,
      tableRows: complexTable.structure.tables[0]?.rows ?? null,
      explicitComplexity: complexTable.structure.tables.some((table) => table.complex === true),
      warning: complexTable.diagnostics?.some((item) => item.code === 'COMPLEX_TABLE') ?? false,
    },
    scan: {
      contentCharacters: contentText(scan.text).length,
      images: scan.structure.images.length,
      ocrAttempted: scan.ocrAttempted,
    },
    mixed: {
      pages: mixed.pages,
      scannedPages: mixed.diagnostics?.filter((item) => item.code === 'SCANNED_PDF_UNSUPPORTED')
        .map((item) => item.page) ?? [],
    },
    layout: {
      readingOrderCorrect: inOrder(layout.text, [
        '请求进入网关', '完成鉴权', '请求到达服务', '执行业务逻辑', '服务返回响应', '记录耗时',
      ]),
      tableRows: layout.structure.tables[0]?.rows ?? null,
      linkUrls: layout.structure.links.map((link) => link.url),
    },
  };
}

const analyses = comparisonCandidates.map(analyzeCandidate);
const [selectedAnalysis, pdfParseAnalysis, pdf2mdAnalysis] = analyses;

for (const analysis of analyses) {
  assert.equal(analysis.basic.phrases.matched, basicPhrases.length);
  assert.equal(analysis.columns.phrases.matched, columnPhrases.length);
  assert.equal(analysis.complexTable.phrases.matched, complexTablePhrases.length);
  assert.equal(analysis.scan.contentCharacters, 0);
  assert.equal(analysis.mixed.pages, 2);
}
assert.equal(selectedAnalysis.columns.readingOrderCorrect, true);
assert.equal(selectedAnalysis.complexTable.explicitComplexity, true);
assert.equal(selectedAnalysis.complexTable.warning, true);
assert.equal(selectedAnalysis.basic.attachments, 1);
assert.deepEqual(selectedAnalysis.basic.linkUrls, ['https://example.com/algorithms']);
assert.equal(pdfParseAnalysis.columns.readingOrderCorrect, false);
assert.equal(pdfParseAnalysis.basic.tables, 1);
assert.deepEqual(pdfParseAnalysis.basic.tableRows, selectedAnalysis.basic.tableRows);
assert.equal(pdfParseAnalysis.basic.images, 1);
assert.equal(pdfParseAnalysis.basic.links, 1);
assert.equal(pdfParseAnalysis.basic.attachments, 0);
assert.equal(pdfParseAnalysis.scan.images, 1);
assert.equal(pdf2mdAnalysis.columns.readingOrderCorrect, false);
assert.equal(pdf2mdAnalysis.basic.tables, 0);
assert.equal(pdf2mdAnalysis.basic.images, 0);
assert.equal(pdf2mdAnalysis.basic.links, 0);
assert.equal(pdf2mdAnalysis.basic.lists, 0);
assert.equal(pdf2mdAnalysis.basic.emptyHeadings, 3);
assert.equal(pdf2mdAnalysis.basic.attachments, 1);
assert.deepEqual(pdf2mdAnalysis.basic.attachmentNames, ['algorithm-checklist.txt']);
assert.deepEqual(measuredCandidates.pdf2md.result.documents.basic.structure.attachments, basic.structure.attachments);
assert.ok(pdf2mdAnalysis.basic.headings > selectedAnalysis.basic.headings);

const profiles = await Promise.all(CANDIDATES.map(loadPackageProfile));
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
    candidate: 'pdfjs-dist',
    adr: 'docs/adr/0007-pdf-parsing-contract.md',
    rationale: [
      '单一依赖即可访问文本几何、链接注释、图片 XObject 与嵌入文件附件',
      '可通过有界结构适配层区分完整保留、带警告降级和明确不支持',
      '无需固定旧版 PDF.js 或再叠加独立 Markdown 转换器',
    ],
    rejected: [
      {
        candidate: 'pdf-parse',
        reasons: [
          '双栏内容按行交错，阅读顺序不正确',
          '未暴露嵌入文件附件提取 API',
          '固定依赖旧版 pdfjs-dist，与顶层 PDF.js 同进程加载时 Worker 版本冲突',
        ],
      },
      {
        candidate: '@opendocsg/pdf2md',
        reasons: [
          '普通段落、列表和表格被误判为标题，列表与表格结构丢失',
          'Markdown 输出不保留图片、链接目标或附件引用；附件只能经 documentParsed 底层回调提取',
          '双栏内容按行交错',
        ],
      },
    ],
  },
  candidates: profiles.map((profile, index) => ({
    ...profile,
    measurement: measuredCandidates[profile.id].measurement,
    analysis: analyses[index],
    documents: measuredCandidates[profile.id].result.documents,
  })),
  assertions: {
    fixtureHashesMatch: true,
    renderedTitlePixels,
    selectedBasicPreserved: basic.fidelity === 'preserved',
    selectedColumnsDegraded: columns.fidelity === 'degraded',
    selectedComplexTableDegraded: complexTable.fidelity === 'degraded',
    selectedScanUnsupported: scan.fidelity === 'unsupported',
    selectedMixedUnsupported: mixed.fidelity === 'unsupported',
    selectedLayoutDegraded: layout.fidelity === 'degraded',
    ocrAttempted: false,
    comparedParsers: CANDIDATES.length,
  },
};
await mkdir(dirname(EVIDENCE), { recursive: true });
await writeFile(EVIDENCE, `${JSON.stringify(evidencePayload, null, 2)}\n`, 'utf8');

const evidence = JSON.parse(await readFile(EVIDENCE, 'utf8'));
assert.equal(evidence.fixtures.length, manifest.fixtures.length);
assert.equal(evidence.candidates.length, 3);
assert.equal(evidence.selection.candidate, 'pdfjs-dist');
assert.equal(evidence.assertions.ocrAttempted, false);
for (const candidate of evidence.candidates) {
  assert.equal(candidate.measurement.repetitions, 5);
  assert.equal(candidate.measurement.elapsedMs.samples.length, 5);
  assert.equal(candidate.measurement.maxRssKb.samples.length, 5);
}

console.log('PDF proof contracts and evidence passed.');
for (const candidate of evidence.candidates) {
  console.log(
    `${candidate.package}@${candidate.version}: median ${candidate.measurement.elapsedMs.median} ms, ` +
      `peak RSS median ${candidate.measurement.maxRssKb.median} KiB`,
  );
}
