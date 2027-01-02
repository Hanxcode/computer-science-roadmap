import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFParse } from 'pdf-parse';
import PDFDocument from 'pdfkit';
import { sha256 } from './lib/shared.mjs';

const PROTOTYPE_DIR = dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = join(PROTOTYPE_DIR, '..', 'fixtures');
const FONT_PATH = join(
  PROTOTYPE_DIR,
  'node_modules',
  '@expo-google-fonts/noto-sans-sc/400Regular/NotoSansSC_400Regular.ttf',
);
const FIXED_DATE = new Date('2027-01-01T00:00:00.000Z');

function writeText(document, text, x, y, fontSize = 11.5) {
  document.fontSize(fontSize).text(text, x, y, { lineBreak: false });
  return document.widthOfString(text);
}

function pdfBuffer(draw, options = {}) {
  return new Promise((resolve, reject) => {
    const document = new PDFDocument({
      size: options.size ?? 'A4',
      margin: options.margin ?? 50,
      info: {
        Title: options.title,
        Author: 'Synthetic PDF parsing proof',
        CreationDate: FIXED_DATE,
        ModDate: FIXED_DATE,
      },
    });
    const chunks = [];
    document.on('data', (chunk) => chunks.push(chunk));
    document.on('end', () => resolve(Buffer.concat(chunks)));
    document.on('error', reject);
    document.font(FONT_PATH);
    draw(document);
    document.end();
  });
}

async function renderDiagram() {
  const source = await pdfBuffer(
    (document) => {
      document.fontSize(18).fillColor('#16324f');
      document.rect(18, 20, 128, 62).fillAndStroke('#e8f1f8', '#16324f');
      document.fillColor('#16324f');
      writeText(document, '数组', 58, 39, 18);
      document.rect(214, 20, 128, 62).fillAndStroke('#f8efe8', '#8a4b18');
      document.fillColor('#8a4b18');
      writeText(document, '链表', 254, 39, 18);
      document
        .strokeColor('#4b5563')
        .lineWidth(2)
        .moveTo(150, 51)
        .lineTo(206, 51)
        .stroke();
      document
        .fillColor('#4b5563')
        .polygon([204, 51], [194, 44], [194, 58])
        .fill();
    },
    { size: [360, 110], margin: 0, title: '合成数据结构示意图' },
  );
  return rasterize(source, 2);
}

async function rasterize(source, scale) {
  const parser = new PDFParse({ data: source });
  try {
    const screenshot = await parser.getScreenshot({
      scale,
      imageBuffer: true,
      imageDataUrl: false,
    });
    return Buffer.from(screenshot.pages[0].data);
  } finally {
    await parser.destroy();
  }
}

async function createPreservedBasic() {
  const diagram = await renderDiagram();
  const attachment = Buffer.from(
    '复习清单\n1. 分析输入规模。\n2. 比较时间复杂度。\n',
    'utf8',
  );
  return pdfBuffer(
    (document) => {
      document.fillColor('#111827');
      writeText(document, '数据结构与算法导论', 50, 50, 24);
      writeText(
        document,
        '算法是解决问题的明确步骤。分析时间复杂度时，需要同时考虑输入规模和增长趋势。',
        50,
        96,
      );

      let y = 138;
      writeText(document, '常见数据结构', 50, y, 17);
      y += 34;
      for (const item of [
        '• 数组：连续内存，支持随机访问。',
        '• 链表：节点通过指针连接，适合频繁插入。',
        '• 哈希表：通过键值映射实现平均常数时间查询。',
      ]) {
        writeText(document, item, 58, y);
        y += 23;
      }

      y += 8;
      writeText(document, '复杂度示例', 50, y, 17);
      y += 34;
      for (const item of [
        '1. 明确问题与输入规模。',
        '2. 写出递推关系或操作计数。',
        '3. 比较增长阶并解释结论。',
      ]) {
        writeText(document, item, 58, y);
        y += 23;
      }

      y += 14;
      const rows = [
        ['数据结构', '查找', '插入'],
        ['数组', 'O(1)', 'O(n)'],
        ['链表', 'O(n)', 'O(1)'],
      ];
      const columns = [50, 250, 370, 545];
      const rowHeight = 30;
      const tableTop = y;
      document.lineWidth(1).strokeColor('#6b7280');
      for (let row = 0; row <= rows.length; row += 1) {
        const rowY = tableTop + row * rowHeight;
        document.moveTo(columns[0], rowY).lineTo(columns.at(-1), rowY).stroke();
      }
      for (const x of columns) {
        document.moveTo(x, tableTop).lineTo(x, tableTop + rows.length * rowHeight).stroke();
      }
      rows.forEach((row, rowIndex) => {
        row.forEach((cell, columnIndex) => {
          document.fillColor('#111827');
          writeText(document, cell, columns[columnIndex] + 8, tableTop + rowIndex * rowHeight + 9);
        });
      });

      y = tableTop + rows.length * rowHeight + 24;
      document.image(diagram, 50, y, { width: 260 });
      y += 92;
      document.fillColor('#4b5563');
      writeText(document, '图一：数组与链表的存储方式', 50, y, 10);

      y += 34;
      const linkText = '访问算法参考示例';
      document.fillColor('#1d4ed8');
      const linkWidth = writeText(document, linkText, 50, y);
      document.link(50, y, linkWidth, 16, 'https://example.com/algorithms');

      y += 36;
      document.fillColor('#6b7280');
      writeText(document, '合成样例，仅用于解析验证。', 50, y, 9);

      document.file(attachment, {
        name: 'algorithm-checklist.txt',
        type: 'text/plain',
        description: 'Synthetic review checklist',
        creationDate: FIXED_DATE,
        modificationDate: FIXED_DATE,
        relationship: 'Supplement',
      });
    },
    { title: '数据结构与算法导论' },
  );
}

async function createDegradedColumns() {
  return pdfBuffer(
    (document) => {
      document.fillColor('#111827');
      writeText(document, '并发请求处理说明', 50, 50, 24);
      writeText(document, '系统接收请求后，需要协调网络、线程池与数据存储。', 50, 96, 11.5);

      const leftX = 50;
      const rightX = 320;
      writeText(document, '请求阶段', leftX, 150, 12.5);
      writeText(document, '处理阶段', rightX, 150, 12.5);
      const rows = [
        ['请求进入网关，网关完成鉴权、限流与路由。', '工作线程领取任务并读取共享状态。'],
        ['路由结果决定请求交给哪个服务实例。', '慢任务需要设置超时与背压保护。'],
        ['网关同时记录请求编号与超时时间。', '结果写回缓存后通知等待中的调用方。'],
      ];
      rows.forEach(([left, right], index) => {
        const y = 190 + index * 45;
        writeText(document, left, leftX, y, 10.5);
        writeText(document, right, rightX, y, 10.5);
      });
      writeText(
        document,
        '两栏内容必须按左栏后右栏的顺序阅读，不能逐行交错拼接。',
        50,
        345,
        11.5,
      );
    },
    { title: '并发请求处理说明' },
  );
}

async function createDegradedComplexTable() {
  return pdfBuffer(
    (document) => {
      document.fillColor('#111827');
      writeText(document, '服务性能对比', 50, 50, 24);
      writeText(
        document,
        '下表包含合并表头，用于验证复杂表格不会在无提示的情况下被错误还原。',
        50,
        96,
        11.5,
      );

      const tableTop = 150;
      const rowHeight = 40;
      const columns = [50, 150, 250, 350, 450];
      document.lineWidth(1).strokeColor('#6b7280');
      for (let row = 0; row <= 4; row += 1) {
        document
          .moveTo(columns[0], tableTop + row * rowHeight)
          .lineTo(columns.at(-1), tableTop + row * rowHeight)
          .stroke();
      }
      for (const x of [columns[0], columns[1], columns[3], columns[4]]) {
        document.moveTo(x, tableTop).lineTo(x, tableTop + 4 * rowHeight).stroke();
      }
      document
        .moveTo(columns[2], tableTop + rowHeight)
        .lineTo(columns[2], tableTop + 4 * rowHeight)
        .stroke();

      const rows = [
        [
          [58, '阶段'],
          [180, '延迟指标'],
          [358, '吞吐指标'],
        ],
        [
          [58, '阶段'],
          [158, 'P50'],
          [258, 'P99'],
          [358, 'QPS'],
        ],
        [
          [58, '读取'],
          [158, '12毫秒'],
          [258, '45毫秒'],
          [358, '1200次/秒'],
        ],
        [
          [58, '写入'],
          [158, '20毫秒'],
          [258, '80毫秒'],
          [358, '600次/秒'],
        ],
      ];
      rows.forEach((row, rowIndex) => {
        for (const [x, value] of row) {
          writeText(document, value, x, tableTop + rowIndex * rowHeight + 10);
        }
      });
      writeText(document, '说明：合并表头无法用普通 Markdown 表格无损表达。', 50, 345, 11.5);
    },
    { title: '服务性能对比' },
  );
}

async function createScan(mixed = false) {
  const source = await pdfBuffer(
    (document) => {
      document.fillColor('#111827');
      writeText(document, '扫描件样例', 50, 50, 24);
      writeText(document, '这一页只有位图，没有可提取的文本层。', 50, 110, 16);
      writeText(document, '请进行人工录入或另行提供文本版本；首版不执行 OCR。', 50, 150, 16);
    },
    { title: '扫描件样例' },
  );
  const image = await rasterize(source, 1.5);
  return pdfBuffer(
    (document) => {
      if (mixed) {
        writeText(document, '混合文档样例', 50, 50, 24);
        writeText(document, '第一页含有文字，下一页是只有位图的扫描页。', 50, 105);
        document.addPage();
      }
      document.image(image, 0, 0, { width: 595.28, height: 841.89 });
    },
    { title: mixed ? '混合文档样例' : '扫描型 PDF 合成样例' },
  );
}

function createLayout() {
  return pdfBuffer((document) => {
    writeText(document, '请求处理流程', 50, 50, 24);
    writeText(document, '处理流程分三栏展示，下面的表格列出各项指标。', 50, 96);
    const columns = [
      ['请求进入网关', '完成鉴权'],
      ['请求到达服务', '执行业务逻辑'],
      ['服务返回响应', '记录耗时'],
    ];
    columns.forEach((column, x) => {
      column.forEach((line, y) => writeText(document, line, 50 + x * 170, 140 + y * 24));
    });
    writeText(document, '下表记录请求量与响应时间。', 50, 210);
    const rows = [['指标', '数值'], ['请求量', '100次'], ['耗时', '15毫秒']];
    const edges = [50, 310, 510];
    for (const x of edges) document.moveTo(x, 250).lineTo(x, 340).stroke();
    for (let y = 250; y <= 340; y += 30) document.moveTo(50, y).lineTo(510, y).stroke();
    rows.forEach((row, y) => {
      row.forEach((cell, x) => writeText(document, cell, edges[x] + 8, 258 + y * 30));
    });
    for (const [index, path] of ['requests', 'latency'].entries()) {
      const top = 370 + index * 35;
      const width = writeText(document, '查看指标说明', 50, top);
      document.link(50, top, width, 16, 'https://example.com/' + path);
    }
  }, { title: '请求处理流程' });
}

async function main() {
  await mkdir(FIXTURES_DIR, { recursive: true });
  const documents = [
    {
      id: 'basic', file: 'preserved-basic.pdf', generate: createPreservedBasic,
      features: [
        'chinese-heading', 'paragraph', 'unordered-list', 'ordered-list',
        'simple-table', 'image', 'hyperlink', 'embedded-attachment',
      ],
    },
    {
      id: 'columns', file: 'degraded-columns.pdf', generate: createDegradedColumns,
      features: ['chinese-heading', 'paragraph', 'multi-column'],
    },
    {
      id: 'complexTable', file: 'degraded-complex-table.pdf', generate: createDegradedComplexTable,
      features: ['chinese-heading', 'paragraph', 'complex-table', 'merged-header'],
    },
    {
      id: 'scan', file: 'scan-only.pdf', generate: createScan,
      features: ['chinese-heading', 'paragraph', 'scanned-image-only'],
    },
    {
      id: 'mixed', file: 'mixed-scan.pdf', generate: () => createScan(true),
      features: ['chinese-heading', 'paragraph', 'scanned-second-page'],
    },
    {
      id: 'layout', file: 'layout-and-links.pdf', generate: createLayout,
      features: ['three-columns', 'two-column-table', 'same-label-links'],
    },
  ];
  const fixtures = [];
  for (const { generate, ...fixture } of documents) {
    const bytes = await generate();
    await writeFile(join(FIXTURES_DIR, fixture.file), bytes);
    const digest = sha256(bytes);
    fixtures.push({ ...fixture, bytes: bytes.length, sha256: digest });
    console.log(fixture.file, bytes.length, 'B', digest);
  }
  const manifest = {
    version: 1,
    synthetic: true,
    generatedBy: 'docs/pdf-proof/prototype/generate-fixtures.mjs',
    font: {
      family: 'Noto Sans SC Regular',
      package: '@expo-google-fonts/noto-sans-sc@0.4.4',
      license: 'OFL-1.1',
    },
    fixtures,
  };
  await writeFile(join(FIXTURES_DIR, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
}

await main();
