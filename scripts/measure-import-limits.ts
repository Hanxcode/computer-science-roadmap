import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { cpus, release, tmpdir, totalmem } from 'node:os';
import { basename, dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { strToU8, zipSync } from 'fflate';
import sharp from 'sharp';
import { applyImport } from './import-document/core/apply.ts';
import { previewImportBatch } from './import-document/core/batch.ts';
import { previewImport } from './import-document/core/preview.ts';
import { readMarkdown } from './import-document/readers/markdown.ts';
import { IMPORT_LIMITS } from './import-document/limits.ts';

const SCRIPT = fileURLToPath(import.meta.url);
const ROOT = dirname(dirname(SCRIPT));
const RESULTS = join(ROOT, 'docs', 'import-limits-proof', 'results.json');
const MIB = 1024 * 1024;
const SENTENCE = '这是用于测量文档导入解析稳定性、内存占用与仓库体积的中文段落，涵盖数据结构、算法、数据库与计算机网络等常见主题。';

const GITHUB_CONSTRAINTS = [
  {
    title: 'About large files on GitHub',
    url: 'https://docs.github.com/en/repositories/working-with-files/managing-large-files/about-large-files-on-github',
    facts: [
      'Git warns when adding or updating a file larger than 50 MiB and blocks files larger than 100 MiB.',
      'Repositories should ideally remain smaller than 1 GB and strongly less than 5 GB.',
      'Browser uploads allow at most 25 MiB per file.',
    ],
  },
  {
    title: 'Repository limits',
    url: 'https://docs.github.com/en/repositories/creating-and-managing-repositories/repository-limits',
    facts: [
      'Single object size is recommended to stay at or below 1 MB and is enforced at 100 MB.',
      'On-disk repository size recommendations target 10 GB; push size is enforced at 2 GB.',
      'Programmatically generated files should be stored outside Git.',
    ],
  },
  {
    title: 'GitHub Pages limits',
    url: 'https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits',
    facts: [
      'GitHub Pages source repositories have a recommended limit of 1 GB.',
      'Published GitHub Pages sites may be no larger than 1 GB.',
      'GitHub Pages deployments time out after 10 minutes.',
    ],
  },
];

interface SingleRun {
  action: 'single';
  status: string;
  fidelity: string;
  diagnosticCodes: string[];
  sourceBytes: number;
  markdownBytes: number;
  attachmentCount: number;
  approvedAttachmentBytes: number;
  draftPreviewMs: number;
  approvedPreviewMs: number;
  applyMs: number;
  elapsedMs: number;
  baselineRssKiB: number;
  rssAfterDraftKiB: number;
  maxRSSKiB: number;
  workspaceBytes: number;
  attachmentBytes: number;
  files: { path: string; bytes: number }[];
  written: string[];
}

interface BatchRun {
  action: 'batch' | 'batch-over';
  status?: string;
  entryCount?: number;
  entryStates?: string[];
  diagnosticCodes?: string[][];
  elapsedMs: number;
  baselineRssKiB: number;
  maxRSSKiB: number;
  rejected?: boolean;
  errorCode?: string;
  errorLimit?: number;
  errorActual?: number;
  errorMessage?: string;
}

interface ReaderRun {
  action: 'reader-markdown';
  sourceBytes: number;
  markdownChars: number;
  diagnostics: number;
  elapsedMs: number;
  baselineRssKiB: number;
  maxRSSKiB: number;
}

async function walkFiles(root: string, directory = root): Promise<{ path: string; bytes: number }[]> {
  const files: { path: string; bytes: number }[] = [];
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return files;
    throw error;
  }
  for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
    const child = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await walkFiles(root, child));
    else if (entry.isFile()) {
      files.push({
        path: relative(root, child).split(sep).join('/'),
        bytes: (await stat(child)).size,
      });
    }
  }
  return files;
}

async function runWorker(spec: Record<string, unknown>): Promise<Record<string, unknown>> {
  const specPath = `${spec.workspace as string}.spec.json`;
  await writeFile(specPath, JSON.stringify(spec));
  const child = spawnSync(process.execPath, [SCRIPT, '--worker', specPath], {
    encoding: 'utf8',
    maxBuffer: 32 * MIB,
    timeout: 180_000,
  });
  if (child.status !== 0) {
    throw new Error(`worker failed (${child.status}): ${child.stderr || child.stdout}`);
  }
  const line = child.stdout.trim().split(/\r?\n/).reverse()
    .find((candidate) => candidate.startsWith('{') && candidate.endsWith('}'));
  if (!line) throw new Error(`worker produced no JSON: ${child.stdout}`);
  return JSON.parse(line) as Record<string, unknown>;
}

async function worker(specPath: string) {
  const spec = JSON.parse(await readFile(specPath, 'utf8')) as {
    action: string;
    workspace: string;
    source?: string;
    name?: string;
    slug?: string;
    files?: string[];
  };
  await mkdir(spec.workspace, { recursive: true });
  const baselineRssKiB = process.resourceUsage().maxRSS;

  if (spec.action === 'single') {
    const source = spec.source as string;
    const slug = spec.slug as string;
    const t0 = performance.now();
    const draft = await previewImport(source, { workspace: spec.workspace, slug });
    const rssAfterDraftKiB = process.resourceUsage().maxRSS;
    const draftPreviewMs = performance.now() - t0;
    const approvals = draft.attachments.map(({ id }) => id);
    let plan = draft;
    let approvedPreviewMs = 0;
    if (approvals.length) {
      const approvedStart = performance.now();
      plan = await previewImport(source, {
        workspace: spec.workspace, slug, publishAttachments: approvals,
      });
      approvedPreviewMs = performance.now() - approvedStart;
    }
    let applyMs = 0;
    let written: string[] = [];
    if (plan.status !== 'blocked') {
      const applyStart = performance.now();
      const applied = await applyImport(plan, { workspace: spec.workspace, confirm: plan.integrity });
      applyMs = performance.now() - applyStart;
      written = applied.written;
    }
    const elapsedMs = performance.now() - t0;
    const files = await walkFiles(spec.workspace);
    const result: SingleRun = {
      action: 'single',
      status: plan.status,
      fidelity: plan.fidelity,
      diagnosticCodes: plan.diagnostics.map(({ code }) => code),
      sourceBytes: (await stat(source)).size,
      markdownBytes: Buffer.byteLength(plan.markdown),
      attachmentCount: plan.attachments.length,
      approvedAttachmentBytes: plan.attachments
        .filter(({ approved }) => approved)
        .reduce((total, { size }) => total + size, 0),
      draftPreviewMs,
      approvedPreviewMs,
      applyMs,
      elapsedMs,
      baselineRssKiB,
      rssAfterDraftKiB,
      maxRSSKiB: process.resourceUsage().maxRSS,
      workspaceBytes: files.reduce((total, file) => total + file.bytes, 0),
      attachmentBytes: files
        .filter(({ path }) => path.startsWith('public/attachments/') || path.startsWith('originals/'))
        .reduce((total, file) => total + file.bytes, 0),
      files,
      written,
    };
    console.log(JSON.stringify(result));
    return;
  }

  if (spec.action === 'batch' || spec.action === 'batch-over') {
    const files = spec.files as string[];
    const t0 = performance.now();
    try {
      const batch = await previewImportBatch(files, { workspace: spec.workspace });
      const result: BatchRun = {
        action: 'batch',
        status: batch.status,
        entryCount: batch.entries.length,
        entryStates: batch.entries.map(({ state }) => state),
        diagnosticCodes: batch.entries.map(({ plan }) => plan.diagnostics.map(({ code }) => code)),
        elapsedMs: performance.now() - t0,
        baselineRssKiB,
        maxRSSKiB: process.resourceUsage().maxRSS,
      };
      console.log(JSON.stringify(result));
    } catch (error) {
      const failure = error as { code?: string; limit?: number; actual?: number; message?: string };
      const result: BatchRun = {
        action: 'batch-over',
        elapsedMs: performance.now() - t0,
        baselineRssKiB,
        maxRSSKiB: process.resourceUsage().maxRSS,
        rejected: true,
        errorCode: failure.code,
        errorLimit: failure.limit,
        errorActual: failure.actual,
        errorMessage: failure.message,
      };
      console.log(JSON.stringify(result));
    }
    return;
  }

  if (spec.action === 'reader-markdown') {
    const source = spec.source as string;
    const bytes = await readFile(source);
    const t0 = performance.now();
    const conversion = await readMarkdown(bytes, spec.name as string);
    const elapsedMs = performance.now() - t0;
    const result: ReaderRun = {
      action: 'reader-markdown',
      sourceBytes: bytes.length,
      markdownChars: conversion.markdown.length,
      diagnostics: conversion.diagnostics.length,
      elapsedMs,
      baselineRssKiB,
      maxRSSKiB: process.resourceUsage().maxRSS,
    };
    console.log(JSON.stringify(result));
    return;
  }

  throw new Error(`unknown worker action ${spec.action}`);
}

function paddedBytes(prefix: string, block: string, size: number): Buffer {
  const head = Buffer.from(prefix, 'utf8');
  const repeated = Buffer.from(block, 'utf8');
  const chunks = [head];
  let total = head.length;
  while (total < size) {
    chunks.push(repeated);
    total += repeated.length;
  }
  const all = Buffer.concat(chunks);
  let end = Math.min(size, all.length);
  while (end > 0 && (all[end] & 0xc0) === 0x80) end -= 1;
  let cut = all.subarray(0, end).lastIndexOf(0x0a);
  if (cut < 0) cut = end;
  const tail = size - (cut + 1);
  if (tail < 0) return all.subarray(0, size);
  return Buffer.concat([all.subarray(0, cut + 1), Buffer.alloc(tail, 0x20)]);
}

function markdownText(size: number, withAttachment: boolean): Buffer {
  const prefix = withAttachment
    ? '# 大型合成文档\n\n[资料](./资料.txt)\n\n'
    : '# 大型合成文档\n\n';
  const block = `## 小节\n\n${SENTENCE}${SENTENCE}\n\n- 列表项一\n- 列表项二\n\n\`\`\`sql\nSELECT id FROM students WHERE id = 1;\n\`\`\`\n\n| 字段 | 含义 |\n| --- | --- |\n| id | 编号 |\n\n`;
  return paddedBytes(prefix, block, size);
}

function textDocument(size: number): Buffer {
  const block = `${SENTENCE}${SENTENCE}\n\n`;
  return paddedBytes('大型合成文本\n\n', block, size);
}

function buildPdf(pages: readonly string[], embedded: { name: string; data: Buffer } | undefined): Buffer {
  const objects: string[] = [];
  const pageIds: number[] = [];
  const contentIds: number[] = [];
  let next = 4;
  for (let index = 0; index < pages.length; index += 1) {
    contentIds.push(next++);
    pageIds.push(next++);
  }
  const namesId = embedded ? next++ : 0;
  let embeddedSpec = 0;
  let embeddedStream = 0;
  if (embedded) {
    embeddedStream = next++;
    embeddedSpec = next++;
  }
  objects.push(`<< /Type /Catalog /Pages 2 0 R ${embedded ? `/Names ${namesId} 0 R` : ''} >>`);
  objects.push(`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`);
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  if (embedded) objects[namesId - 1] = `<< /EmbeddedFiles << /Names [(${embedded.name}) ${embeddedSpec} 0 R] >> >>`;
  for (let index = 0; index < pages.length; index += 1) {
    objects[contentIds[index] - 1] = `<< /Length ${Buffer.byteLength(pages[index], 'ascii')} >>\nstream\n${pages[index]}\nendstream`;
    objects[pageIds[index] - 1] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentIds[index]} 0 R >>`;
  }
  if (embedded) {
    objects[embeddedSpec - 1] = `<< /Type /Filespec /F (${embedded.name}) /UF (${embedded.name}) /EF << /F ${embeddedStream} 0 R >> >>`;
    objects[embeddedStream - 1] = `<< /Type /EmbeddedFile /Subtype /text#2Fplain /Length ${embedded.data.length} >>\nstream\n${embedded.data.toString('latin1')}\nendstream`;
  }
  const chunks = [Buffer.from('%PDF-1.7\n%\xE2\xE3\xCF\xD3\n', 'binary')];
  const offsets: number[] = [];
  let length = chunks[0].length;
  objects.forEach((body, index) => {
    offsets.push(length);
    const chunk = Buffer.from(`${index + 1} 0 obj\n${body}\nendobj\n`, 'latin1');
    chunks.push(chunk);
    length += chunk.length;
  });
  const xrefOffset = length;
  chunks.push(Buffer.from([
    `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`,
    ...offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`),
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`,
  ].join(''), 'ascii'));
  return Buffer.concat(chunks);
}

function pdfDocument(maxBytes: number): Buffer {
  const pages: string[] = [];
  let contentBytes = 0;
  let lineNumber = 0;
  const contentBudget = 640 * 1024;
  while (contentBytes < contentBudget) {
    let content = 'BT /F1 24 Tf 50 800 Td (Synthetic large PDF heading) Tj ET\n';
    let y = 760;
    while (y > 60 && contentBytes < contentBudget) {
      const line = `BT /F1 12 Tf 50 ${y} Td (Paragraph line ${lineNumber} with representative technical text for memory measurement.) Tj ET\n`;
      content += line;
      y -= 18;
      lineNumber += 1;
      contentBytes += line.length;
    }
    pages.push(content);
  }
  const target = maxBytes - 512;
  const base = buildPdf(pages, undefined).length;
  let dataLength = Math.max(0, target - base - 300);
  let pdf = buildPdf(pages, {
    name: 'embedded-notes.txt',
    data: Buffer.alloc(dataLength, 0x41),
  });
  for (let step = 0; step < 10; step += 1) {
    const difference = target - pdf.length;
    if (Math.abs(difference) <= 64) break;
    dataLength = Math.max(0, dataLength + difference);
    pdf = buildPdf(pages, {
      name: 'embedded-notes.txt',
      data: Buffer.alloc(dataLength, 0x41),
    });
  }
  if (pdf.length > maxBytes) throw new Error(`generated PDF is ${pdf.length} bytes, above ${maxBytes}`);
  return pdf;
}

const DOCX_NAMESPACES = [
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"',
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"',
  'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"',
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"',
  'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"',
].join(' ');

function docxParagraph(inner: string) {
  return `<w:p>${inner}</w:p>`;
}

function docxText(text: string) {
  const escaped = text
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
  return `<w:r><w:t xml:space="preserve">${escaped}</w:t></w:r>`;
}

function makeDocx(bodyXml: string, relationships = '', extraFiles: Record<string, Uint8Array> = {}): Buffer {
  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="png" ContentType="image/png"/>' +
      '</Types>',
    ),
    'word/document.xml': strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      `<w:document ${DOCX_NAMESPACES}><w:body>${bodyXml}</w:body></w:document>`,
    ),
    'word/_rels/document.xml.rels': strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      `${relationships}</Relationships>`,
    ),
    ...extraFiles,
  };
  return Buffer.from(zipSync(files, { level: 6 }));
}

function deterministicNoise(width: number, height: number): Buffer {
  const raw = Buffer.alloc(width * height * 3);
  let state = 0x5eed1234;
  for (let index = 0; index < raw.length; index += 1) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    raw[index] = state >>> 24;
  }
  return raw;
}

async function docxImageDocument(): Promise<Buffer> {
  const png = await sharp(deterministicNoise(580, 580), {
    raw: { width: 580, height: 580, channels: 3 },
  }).png().toBuffer();
  const drawing = '<w:r><w:drawing><wp:inline>' +
    '<wp:docPr id="1" name="大图示意" descr="大图示意"/>' +
    '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
    '<pic:pic><pic:blipFill><a:blip r:embed="rIdImg"/></pic:blipFill></pic:pic>' +
    '</a:graphicData></a:graphic></wp:inline></w:drawing></w:r>';
  const body = docxParagraph(docxText('大型图文文档')) +
    docxParagraph(docxText(`${SENTENCE}${SENTENCE}`) + drawing) +
    docxParagraph(docxText('结束段落：确认图文附件可以导入并写入工作区。'));
  const relationship = '<Relationship Id="rIdImg" ' +
    'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" ' +
    'Target="media/image1.png"/>';
  const docx = makeDocx(body, relationship, { 'word/media/image1.png': png });
  if (docx.length > IMPORT_LIMITS.maxFileBytes) {
    throw new Error(`generated DOCX is ${docx.length} bytes, above ${IMPORT_LIMITS.maxFileBytes}`);
  }
  return docx;
}

const DOCX_CHARS = '的一是在不了有和人这中大为上个国我以要他时来用们生到作地于出就分对成会可主发年动同工也能下过子说产种面而方后多定行学法所民得经十三之进着等部度家电力里如水化高自二理起小物现实加量都两体制机当使点从业本去把性好应开它合还因由其些然前外天政四日那社义事平形相全表间样与关各重新线内数正心反你明看原又么利比或但质气第向道命此变条只没结解问意建月公无系军很情者最立代想已通并提直题党程展五果料象员革位入常文总次品式活设及管特件长求老头基资边流路级少图山统接知较将组见计别她手角期根论运农指几九区强放决西被干做必战先回则任取据处队南给色光门即保治北造百规热领七海口东导器压志世金增争济阶油思术极交受联什认六共权收证改清己美再采转更单风切打白教速花带安场身车例真务具万每目至达走积示议声报斗完类八离华名确才科张信马节话米整空元况今集温传土许步群广石记需段研界拉林律叫且究观织装影算低持音众书布复容儿须际商非验连断深难近矿千周委素技备半办青省列习响约支般史感劳便团往酸历市克何除消构府称太准精值号率族维划选标写存候毛亲快效斯院查江型眼王按格养易置派层片始却专状育厂京识适属圆包火住调满县局照参红细引听该铁价严龙飞';

function docxXmlDocument(targetExpandedBytes: number): Buffer {
  const xs = DOCX_CHARS;
  let body = docxParagraph(docxText('大型合成文档'));
  let size = Buffer.byteLength(body, 'utf8') + 2048;
  let index = 0;
  while (size < targetExpandedBytes) {
    let text = `${index} `;
    for (let offset = 0; offset < 60; offset += 1) {
      text += xs[(index * 7 + offset * 13 + ((index >> 3) % 97)) % xs.length];
    }
    const paragraph = docxParagraph(docxText(text));
    body += paragraph;
    size += Buffer.byteLength(paragraph, 'utf8');
    index += 1;
  }
  return makeDocx(body);
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : Math.round((sorted[middle - 1] + sorted[middle]) / 2);
}

async function main() {
  if (process.argv[2] === '--worker') {
    await worker(process.argv[3]);
    return;
  }
  if (process.argv.length > 2) throw new Error(`未知参数：${process.argv.slice(2).join(' ')}`);

  const root = await mkdtemp(join(tmpdir(), 'roadmap-import-limits-'));
  try {
    const fixtures = join(root, 'fixtures');
    const workspaces = join(root, 'workspaces');
    await mkdir(fixtures);
    await mkdir(workspaces);

    const markdownSource = join(fixtures, 'large-notes.md');
    await writeFile(markdownSource, markdownText(IMPORT_LIMITS.maxFileBytes, true));
    await writeFile(join(fixtures, '资料.txt'), textDocument(256 * 1024));
    const textSource = join(fixtures, 'large-notes.txt');
    await writeFile(textSource, textDocument(IMPORT_LIMITS.maxFileBytes));
    const pdfSource = join(fixtures, 'large-notes.pdf');
    const pdfBytes = pdfDocument(IMPORT_LIMITS.maxFileBytes);
    await writeFile(pdfSource, pdfBytes);
    const docxSource = join(fixtures, 'large-notes.docx');
    const docxBytes = await docxImageDocument();
    await writeFile(docxSource, docxBytes);
    const docxXmlSource = join(fixtures, 'large-xml.docx');
    await writeFile(
      docxXmlSource,
      docxXmlDocument(IMPORT_LIMITS.maxDocxExpandedBytes - 8192),
    );
    const docxXmlOverSource = join(fixtures, 'expanded-over.docx');
    await writeFile(
      docxXmlOverSource,
      docxXmlDocument(IMPORT_LIMITS.maxDocxExpandedBytes + 512 * 1024),
    );

    const overSources = [
      {
        id: 'markdown',
        path: join(fixtures, 'over-limit.md'),
        bytes: markdownText(IMPORT_LIMITS.maxFileBytes + 1, false),
      },
      {
        id: 'txt',
        path: join(fixtures, 'over-limit.txt'),
        bytes: textDocument(IMPORT_LIMITS.maxFileBytes + 1),
      },
      {
        id: 'pdf',
        path: join(fixtures, 'over-limit.pdf'),
        bytes: Buffer.concat([
          pdfBytes,
          Buffer.alloc(IMPORT_LIMITS.maxFileBytes + 1 - pdfBytes.length, 0x0a),
        ]),
      },
      {
        id: 'docx',
        path: join(fixtures, 'over-limit.docx'),
        bytes: Buffer.concat([
          docxBytes,
          Buffer.alloc(IMPORT_LIMITS.maxFileBytes + 1 - docxBytes.length, 0),
        ]),
      },
    ];
    for (const item of overSources) await writeFile(item.path, item.bytes);

    const batchDir = join(fixtures, 'batch');
    await mkdir(batchDir);
    const batchFiles: string[] = [];
    for (let index = 1; index <= 2; index += 1) {
      const file = join(batchDir, `batch-md-${index}.md`);
      await writeFile(file, markdownText(IMPORT_LIMITS.maxFileBytes, false));
      batchFiles.push(file);
    }
    for (let index = 1; index <= 4; index += 1) {
      const file = join(batchDir, `batch-txt-${index}.txt`);
      await writeFile(file, textDocument(IMPORT_LIMITS.maxFileBytes));
      batchFiles.push(file);
    }
    for (let index = 1; index <= 2; index += 1) {
      const pdf = join(batchDir, `batch-pdf-${index}.pdf`);
      await copyFile(pdfSource, pdf);
      batchFiles.push(pdf);
      const docx = join(batchDir, `batch-docx-${index}.docx`);
      await copyFile(docxSource, docx);
      batchFiles.push(docx);
    }
    const batchOverFiles = [...batchFiles, join(batchDir, 'batch-txt-5.txt')];
    await writeFile(batchOverFiles.at(-1)!, textDocument(IMPORT_LIMITS.maxFileBytes));

    const stressMarkdownSource = join(fixtures, 'stress-2x.md');
    await writeFile(stressMarkdownSource, markdownText(IMPORT_LIMITS.maxFileBytes * 2, false));

    const cases: Record<string, unknown>[] = [];
    async function runCase(
      id: string,
      description: string,
      repeats: number,
      makeSpec: (workspace: string) => Record<string, unknown>,
    ) {
      const runs: Record<string, unknown>[] = [];
      for (let repeat = 0; repeat < repeats; repeat += 1) {
        const workspace = join(workspaces, `${id}-${repeat}`);
        const spec = { workspace, ...makeSpec(workspace) };
        runs.push(await runWorker(spec));
        await rm(workspace, { recursive: true, force: true });
      }
      const numeric = (key: string) => runs
        .map((run) => run[key])
        .filter((value): value is number => typeof value === 'number');
      const summary: Record<string, unknown> = {};
      for (const key of ['draftPreviewMs', 'approvedPreviewMs', 'applyMs', 'elapsedMs', 'maxRSSKiB', 'workspaceBytes', 'attachmentBytes']) {
        const values = numeric(key);
        if (values.length) {
          summary[`median${key[0].toUpperCase()}${key.slice(1)}`] = Math.round(median(values));
        }
      }
      const last = runs.at(-1) ?? {};
      cases.push({
        id, description, repeats,
        ...(typeof last.sourceBytes === 'number' ? { sourceBytes: last.sourceBytes } : {}),
        ...(typeof last.markdownBytes === 'number' ? { markdownBytes: last.markdownBytes } : {}),
        ...(last.files ? { workspaceFiles: last.files } : {}),
        summary,
        runs,
      });
      const result = runs.at(-1)!;
      console.log(`${id}: ${JSON.stringify({
        status: result.status ?? result.errorCode,
        elapsedMs: summary.medianElapsedMs,
        maxRSSKiB: summary.medianMaxRSSKiB,
        workspaceBytes: summary.medianWorkspaceBytes,
        attachmentBytes: summary.medianAttachmentBytes,
      })}`);
    }

    await runCase('single-markdown', 'Markdown at the single-file limit with an approved referenced TXT attachment', 3, () => ({
      action: 'single', source: markdownSource, slug: 'measure-markdown',
    }));
    await runCase('single-txt', 'TXT at the single-file limit', 3, () => ({
      action: 'single', source: textSource, slug: 'measure-txt',
    }));
    await runCase('single-pdf', 'Text PDF at the single-file limit with an approved embedded attachment', 3, () => ({
      action: 'single', source: pdfSource, slug: 'measure-pdf',
    }));
    await runCase('single-docx', 'DOCX at the single-file limit with an approved embedded noise PNG', 3, () => ({
      action: 'single', source: docxSource, slug: 'measure-docx',
    }));
    await runCase('single-docx-expanded-limit', 'Text-heavy DOCX just below the expanded DOCX budget (all ZIP entries)', 3, () => ({
      action: 'single', source: docxXmlSource, slug: 'measure-docx-xml',
    }));
    await runCase('fixture-pdf-basic', 'Fixed Chinese PDF fixture with headings, lists, table, image, embedded attachment and link', 3, () => ({
      action: 'single', source: join(ROOT, 'docs/pdf-proof/fixtures/preserved-basic.pdf'),
      slug: 'fixture-pdf-basic',
    }));
    await runCase('fixture-pdf-columns', 'Fixed Chinese PDF fixture with multi-column layout', 3, () => ({
      action: 'single', source: join(ROOT, 'docs/pdf-proof/fixtures/degraded-columns.pdf'),
      slug: 'fixture-pdf-columns',
    }));
    await runCase('fixture-pdf-layout', 'Fixed Chinese PDF fixture with three columns, table and repeated link labels', 3, () => ({
      action: 'single', source: join(ROOT, 'docs/pdf-proof/fixtures/layout-and-links.pdf'),
      slug: 'fixture-pdf-layout',
    }));
    await runCase('fixture-docx-basic', 'Fixed Chinese DOCX fixture with headings, lists, table, image, links and formatting', 3, () => ({
      action: 'single', source: join(ROOT, 'docs/docx-proof/fixtures/preserved-basic.docx'),
      slug: 'fixture-docx-basic',
    }));
    await runCase('fixture-docx-layout', 'Fixed Chinese DOCX fixture with floating image and text box', 3, () => ({
      action: 'single', source: join(ROOT, 'docs/docx-proof/fixtures/degraded-layout.docx'),
      slug: 'fixture-docx-layout',
    }));
    await runCase('fixture-docx-complex-table', 'Fixed Chinese DOCX fixture with merged-cell complex table', 3, () => ({
      action: 'single', source: join(ROOT, 'docs/docx-proof/fixtures/degraded-complex-table.docx'),
      slug: 'fixture-docx-complex-table',
    }));
    for (const item of overSources) {
      await runCase(`reject-source-${item.id}`, `${item.id.toUpperCase()} one byte above the single-file limit is rejected before reading`, 3, () => ({
        action: 'single', source: item.path, slug: `measure-over-${item.id}`,
      }));
    }
    await runCase('reject-docx-expanded', 'DOCX above the expanded OOXML budget is rejected before DOM parsing', 3, () => ({
      action: 'single', source: docxXmlOverSource, slug: 'measure-docx-xml-over',
    }));
    await runCase('batch-limit', 'Batch preview at the batch count limit with Markdown, TXT, PDF and DOCX files', 3, () => ({
      action: 'batch', files: batchFiles,
    }));
    await runCase('reject-batch-over', 'Batch one above the batch count limit is rejected before reading files', 3, () => ({
      action: 'batch-over', files: batchOverFiles,
    }));
    await runCase('stress-markdown-reader-2x', 'Reader-only Markdown stress at twice the single-file limit (policy rejects this size before parsing)', 1, () => ({
      action: 'reader-markdown', source: stressMarkdownSource, name: basename(stressMarkdownSource),
    }));

    const results = {
      version: 1,
      generatedBy: 'scripts/measure-import-limits.ts',
      command: 'npm run proof:import-limits',
      note: 'Large synthetic fixtures are generated only in the OS temporary directory and deleted afterwards; only this summary is stored in the repository.',
      environment: {
        timestamp: new Date().toISOString(),
        node: process.version,
        platform: process.platform,
        arch: process.arch,
        osRelease: release(),
        cpu: cpus()[0]?.model ?? 'unknown',
        totalMemoryKiB: Math.round(totalmem() / 1024),
      },
      limits: IMPORT_LIMITS,
      githubConstraints: GITHUB_CONSTRAINTS,
      cases,
    };
    await mkdir(dirname(RESULTS), { recursive: true });
    await writeFile(RESULTS, JSON.stringify(results, null, 2) + '\n');
    console.log(`Wrote ${relative(ROOT, RESULTS)}`);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

await main();
