import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { extractAttachments, runFixtureSet, sha256 } from '../lib/shared.mjs';

const MIN_BODY_SAMPLE_LENGTH = 12;
const HEADING_STRONG_RATIO = 1.25;
const HEADING_UNCERTAIN_RATIO = 1.12;
const TOP_HEADING_RATIO = 1.75;

function median(values) {
  const sorted = [...values].sort((left, right) => left - right);
  if (sorted.length === 0) return 0;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}

function overlap(rectangle, item) {
  const [left, bottom, right, top] = rectangle;
  const itemLeft = item.x;
  const itemRight = item.x + item.width;
  const itemBottom = item.y - 1;
  const itemTop = item.y + item.height + 1;
  return itemRight >= left && itemLeft <= right && itemTop >= bottom && itemBottom <= top;
}

function normalizeCellText(text) {
  return text.replace(/^•(?=\S)/, '• ').replace(/^(\d+\.)(?=\S)/, '$1 ');
}

function toLines(items) {
  const sorted = items
    .filter((item) => item.text.trim())
    .map((item) => ({ ...item, x: item.x, y: item.y, height: item.height || 1 }))
    .sort((left, right) => right.y - left.y || left.x - right.x);
  const lines = [];
  for (const item of sorted) {
    const line = lines.find((candidate) => Math.abs(candidate.y - item.y) <= 2);
    if (line) {
      line.items.push(item);
      line.y = Math.max(line.y, item.y);
    } else {
      lines.push({ y: item.y, items: [item] });
    }
  }
  return lines
    .sort((left, right) => right.y - left.y)
    .map((line) => {
      const sortedItems = line.items.sort((left, right) => left.x - right.x);
      const cells = [];
      for (const item of sortedItems) {
        const previous = cells.at(-1);
        const previousItem = previous?.items.at(-1);
        const gap = previousItem ? item.x - (previousItem.x + previousItem.width) : 0;
        const threshold = Math.max(24, item.height * 2.2);
        if (!previous || gap > threshold) cells.push({ items: [item] });
        else previous.items.push(item);
      }
      const normalized = cells.map((cell) => {
        const cellItems = cell.items;
        const first = cellItems[0];
        return {
          text: normalizeCellText(cellItems.map((item) => item.text).join('')),
          x: first.x,
          y: line.y,
          width: Math.max(...cellItems.map((item) => item.x + item.width)) - first.x,
          height: Math.max(...cellItems.map((item) => item.height)),
          items: cellItems,
        };
      });
      return {
        y: line.y,
        cells: normalized,
        text: normalized.map((cell) => cell.text).join(' '),
        height: Math.max(...normalized.map((cell) => cell.height)),
      };
    });
}

function isColumnLine(line, pageWidth) {
  return (
    line.cells.length === 2 &&
    line.cells[0].x < pageWidth * 0.45 &&
    line.cells[1].x > pageWidth * 0.5
  );
}

function reconstructColumns(pageLines, pageWidth) {
  const ordered = [];
  let multiColumnBlocks = 0;
  let index = 0;
  while (index < pageLines.length) {
    if (!isColumnLine(pageLines[index], pageWidth)) {
      ordered.push(pageLines[index]);
      index += 1;
      continue;
    }
    let end = index;
    while (end < pageLines.length && isColumnLine(pageLines[end], pageWidth)) end += 1;
    if (end - index < 2) {
      ordered.push(...pageLines.slice(index, end));
      index = end;
      continue;
    }
    multiColumnBlocks += 1;
    for (let column = 0; column < 2; column += 1) {
      for (const line of pageLines.slice(index, end)) {
        const cell = line.cells[column];
        ordered.push({
          ...line,
          y: cell.y,
          cells: [cell],
          text: cell.text,
          height: cell.height,
        });
      }
    }
    index = end;
  }
  return { ordered, multiColumnBlocks };
}

function addAxisAlignedSegment(start, end, horizontal, vertical) {
  if (!start || !end) return;
  const [x1, y1] = start;
  const [x2, y2] = end;
  if (Math.abs(y1 - y2) <= 0.75 && Math.abs(x2 - x1) > 0.75) {
    horizontal.push({ xMin: Math.min(x1, x2), xMax: Math.max(x1, x2), y: (y1 + y2) / 2 });
  } else if (Math.abs(x1 - x2) <= 0.75 && Math.abs(y2 - y1) > 0.75) {
    vertical.push({ x: (x1 + x2) / 2, yMin: Math.min(y1, y2), yMax: Math.max(y1, y2) });
  }
}

function pathPoint(path, offset, matrix) {
  const point = [path[offset], path[offset + 1]];
  pdfjs.Util.applyTransform(point, matrix);
  return point;
}

function extractGridSegments(operatorList) {
  const horizontal = [];
  const vertical = [];
  // Path coordinates are local to the graphics state. Text positions already use page space.
  const savedMatrices = [];
  let matrix = [1, 0, 0, 1, 0, 0];
  const moveTo = 0;
  const lineTo = 1;
  const curveTo = 2;
  const quadraticCurveTo = 3;
  const closePath = 4;
  for (let index = 0; index < operatorList.fnArray.length; index += 1) {
    const fn = operatorList.fnArray[index];
    const args = operatorList.argsArray[index];
    if (fn === pdfjs.OPS.save) savedMatrices.push(matrix);
    else if (fn === pdfjs.OPS.restore) matrix = savedMatrices.pop() ?? matrix;
    else if (fn === pdfjs.OPS.transform) matrix = pdfjs.Util.transform(matrix, args);
    if (fn !== pdfjs.OPS.constructPath) continue;
    for (const path of args[1] ?? []) {
      let current = null;
      let start = null;
      let cursor = 0;
      while (cursor < path.length) {
        const operation = path[cursor];
        cursor += 1;
        if (operation === moveTo) {
          current = pathPoint(path, cursor, matrix);
          start = current;
          cursor += 2;
        } else if (operation === lineTo) {
          const next = pathPoint(path, cursor, matrix);
          addAxisAlignedSegment(current, next, horizontal, vertical);
          current = next;
          cursor += 2;
        } else if (operation === curveTo || operation === quadraticCurveTo) {
          cursor += operation === curveTo ? 6 : 4;
          current = pathPoint(path, cursor - 2, matrix);
        } else if (operation === closePath) {
          addAxisAlignedSegment(current, start, horizontal, vertical);
          current = start;
        }
      }
    }
  }
  return { horizontal, vertical };
}

async function extractImages(page, operatorList) {
  const images = [];
  for (let index = 0; index < operatorList.fnArray.length; index += 1) {
    const operation = operatorList.fnArray[index];
    if (operation !== pdfjs.OPS.paintImageXObject && operation !== pdfjs.OPS.paintInlineImageXObject) continue;
    const [source] = operatorList.argsArray[index];
    let image = source;
    if (typeof source === 'string') {
      const objects = source.startsWith('g_') ? page.commonObjs : page.objs;
      image = await new Promise((resolve) => objects.get(source, resolve));
    }
    if (!image?.data || !image.width || !image.height) continue;
    images.push({
      page: page.pageNumber,
      name: typeof source === 'string' ? source : `image-${images.length + 1}`,
      width: image.width,
      height: image.height,
      kind: image.kind,
      byteLength: image.data.byteLength,
      sha256: sha256(image.data),
    });
  }
  return images;
}

async function extractPageVisuals(page) {
  const operatorList = await page.getOperatorList();
  return {
    images: await extractImages(page, operatorList),
    gridSegments: extractGridSegments(operatorList),
  };
}

function inferBodyHeight(lines) {
  const singleCellLines = lines.filter((line) => line.cells.length === 1 && line.text.trim());
  const bodySamples = singleCellLines.filter(
    (line) => line.text.replace(/\s+/g, '').length >= MIN_BODY_SAMPLE_LENGTH,
  );
  const samples = bodySamples.length > 0
    ? bodySamples
    : singleCellLines.length > 0
      ? singleCellLines
      : lines;
  return median(samples.map((line) => line.height)) || 12;
}

function parseListLine(text) {
  const unordered = text.match(/^•\s*/);
  if (unordered) return { ordered: false, text: text.slice(unordered[0].length) };
  const ordered = text.match(/^(\d+)\.\s*/);
  if (ordered) return { ordered: true, text: text.slice(ordered[0].length) };
  return null;
}

function createLineClassifier(bodyHeight) {
  return (line) => {
    if (line.cells.length !== 1) return { kind: 'other' };
    const list = parseListLine(line.text);
    if (list) return { kind: 'list', ...list };
    const ratio = line.height / bodyHeight;
    if (ratio >= HEADING_UNCERTAIN_RATIO) {
      return {
        kind: 'heading',
        level: ratio >= TOP_HEADING_RATIO ? 1 : 2,
        uncertain: ratio < HEADING_STRONG_RATIO,
      };
    }
    return { kind: 'text' };
  };
}

function mergeIntervals(intervals) {
  const sorted = [...intervals].sort((left, right) => left[0] - right[0]);
  const merged = [];
  for (const interval of sorted) {
    const previous = merged.at(-1);
    if (!previous || interval[0] > previous[1]) merged.push([...interval]);
    else previous[1] = Math.max(previous[1], interval[1]);
  }
  return merged;
}

function detectGridGeometry(rowLines, segments) {
  const rowStep = median(
    rowLines.slice(1).map((line, index) => rowLines[index].y - line.y),
  );
  const band = Math.max(rowStep * 0.8, 8);
  const rowYs = rowLines.map((line) => line.y);
  const cells = rowLines.flatMap((line) => line.cells);
  const textLeft = Math.min(...cells.map((cell) => cell.x));
  const textRight = Math.max(...cells.map((cell) => cell.x + cell.width));
  const horizontal = segments.horizontal.filter(
    (segment) =>
      rowYs.some((y) => Math.abs(segment.y - y) <= band) &&
      segment.xMax >= textLeft - 8 &&
      segment.xMin <= textRight + 8,
  );
  if (horizontal.length < 2) return { irregular: false, partialVerticalSegments: 0 };

  const gridMinX = Math.min(...horizontal.map((segment) => segment.xMin));
  const gridMaxX = Math.max(...horizontal.map((segment) => segment.xMax));
  const gridMinY = Math.min(...horizontal.map((segment) => segment.y));
  const gridMaxY = Math.max(...horizontal.map((segment) => segment.y));
  const gridHeight = gridMaxY - gridMinY;
  if (gridHeight <= 0) return { irregular: false, partialVerticalSegments: 0 };

  const gridYs = horizontal.map((segment) => segment.y);
  const verticalByX = new Map();
  for (const segment of segments.vertical) {
    if (
      segment.x < gridMinX - 2 ||
      segment.x > gridMaxX + 2 ||
      segment.yMax < gridMinY - 2 ||
      segment.yMin > gridMaxY + 2
    ) {
      continue;
    }
    const key = segment.x.toFixed(1);
    const intervals = verticalByX.get(key) ?? [];
    intervals.push([
      Math.max(segment.yMin, gridMinY),
      Math.min(segment.yMax, gridMaxY),
    ]);
    verticalByX.set(key, intervals);
  }

  let partialVerticalSegments = 0;
  for (const intervals of verticalByX.values()) {
    const merged = mergeIntervals(intervals);
    const coverage = merged.reduce((total, [start, end]) => total + end - start, 0);
    const endpointsAligned = merged.every(
      ([start, end]) =>
        gridYs.some((y) => Math.abs(y - start) <= 2) &&
        gridYs.some((y) => Math.abs(y - end) <= 2),
    );
    if (coverage < gridHeight * 0.9 && endpointsAligned) partialVerticalSegments += 1;
  }
  return { irregular: partialVerticalSegments > 0, partialVerticalSegments };
}

function hasRepeatedLeadingHeader(rows) {
  return (
    rows.length >= 2 &&
    rows[0].length >= 3 &&
    rows[1].length >= 3 &&
    rows[0][0].trim().length > 0 &&
    rows[0][0].trim() === rows[1][0].trim()
  );
}

function extractTables(lines, pageGridSegments) {
  const tables = [];
  const tableAt = new Map();
  let index = 0;
  while (index < lines.length) {
    if (lines[index].cells.length < 3) {
      index += 1;
      continue;
    }
    const start = index;
    const rowLines = [];
    while (index < lines.length && lines[index].page === lines[start].page && lines[index].cells.length >= 3) {
      rowLines.push(lines[index]);
      index += 1;
    }
    if (rowLines.length < 2) continue;

    const rows = rowLines.map((line) => line.cells.map((cell) => cell.text));
    const geometry = detectGridGeometry(rowLines, pageGridSegments.get(rowLines[0].page));
    const reasons = [];
    if (new Set(rows.map((row) => row.length)).size > 1) {
      reasons.push('inconsistent-cell-count');
    }
    if (geometry.irregular) reasons.push('irregular-grid');
    if (hasRepeatedLeadingHeader(rows)) reasons.push('repeated-leading-header');
    const table = {
      page: rowLines[0].page,
      complex: reasons.length > 0,
      rows,
      detection: {
        reasons,
        partialVerticalSegments: geometry.partialVerticalSegments,
      },
    };
    tables.push(table);
    tableAt.set(start, { end: index, table });
  }
  return { tables, tableAt };
}

function replaceLinkText(line, links) {
  const link = links.find(
    (item) => item.page === line.page && item.text && line.text.includes(item.text),
  );
  return link ? line.text.replace(link.text, `[${link.text}](${link.url})`) : line.text;
}

function renderListLine(line, classification, links) {
  const rendered = replaceLinkText(line, links);
  if (classification.ordered) return rendered.replace(/^(\d+)\.\s*/, '$1. ');
  return rendered.replace(/^•\s*/, '- ');
}

function renderMarkdown(lines, tableAt, links, classifications) {
  const blocks = [];
  let index = 0;
  while (index < lines.length) {
    const tableEntry = tableAt.get(index);
    if (tableEntry) {
      const { table } = tableEntry;
      if (table.complex) {
        blocks.push(
          [
            '**复杂表格（已降级）**',
            ...table.rows.map((row) => `- ${row.join(' | ')}`),
          ].join('\n'),
        );
      } else {
        blocks.push(
          [
            `| ${table.rows[0].join(' | ')} |`,
            `| ${table.rows[0].map(() => '---').join(' | ')} |`,
            ...table.rows.slice(1).map((row) => `| ${row.join(' | ')} |`),
          ].join('\n'),
        );
      }
      index = tableEntry.end;
      continue;
    }
    const line = lines[index];
    const classification = classifications[index];
    if (classification.kind === 'heading') {
      blocks.push(`${'#'.repeat(classification.level)} ${replaceLinkText(line, links)}`);
      index += 1;
      continue;
    }
    if (classification.kind === 'list') {
      const ordered = classification.ordered;
      const items = [];
      while (
        index < lines.length &&
        classifications[index].kind === 'list' &&
        classifications[index].ordered === ordered
      ) {
        items.push(renderListLine(lines[index], classifications[index], links));
        index += 1;
      }
      blocks.push(items.join('\n'));
      continue;
    }
    blocks.push(replaceLinkText(line, links));
    index += 1;
  }
  return blocks.join('\n\n');
}

async function collectPageContent(document) {
  const lines = [];
  const links = [];
  const images = [];
  const diagnostics = [];
  const pageGridSegments = new Map();
  let multiColumnBlocks = 0;

  for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
    const page = await document.getPage(pageNumber);
    const viewport = page.getViewport({ scale: 1 });
    const textContent = await page.getTextContent();
    const pageLines = toLines(
      textContent.items
        .filter((item) => typeof item.str === 'string')
        .map((item) => ({
          text: item.str,
          x: item.transform[4],
          y: item.transform[5],
          width: item.width,
          height: item.height || Math.hypot(item.transform[2], item.transform[3]),
          fontName: item.fontName,
        })),
    ).map((line) => ({ ...line, page: pageNumber, pageWidth: viewport.width }));
    const columns = reconstructColumns(pageLines, viewport.width);
    multiColumnBlocks += columns.multiColumnBlocks;
    if (columns.multiColumnBlocks > 0) {
      diagnostics.push({
        severity: 'warning',
        code: 'MULTI_COLUMN_LAYOUT',
        page: pageNumber,
        message: '检测到多栏布局；已按左栏后右栏重排，但复杂分栏仍需人工复核。',
      });
    }
    lines.push(...columns.ordered.map((line) => ({ ...line, page: pageNumber })));

    const annotations = await page.getAnnotations({ intent: 'display' });
    for (const annotation of annotations) {
      if (annotation.subtype !== 'Link' || !annotation.url) continue;
      const matchingCell = pageLines
        .flatMap((line) => line.cells)
        .find((cell) => overlap(annotation.rect, cell));
      links.push({
        page: pageNumber,
        text: matchingCell?.text ?? '',
        url: annotation.url,
      });
    }

    const visuals = await extractPageVisuals(page);
    images.push(...visuals.images);
    pageGridSegments.set(pageNumber, visuals.gridSegments);
  }

  return { lines, links, images, diagnostics, pageGridSegments, multiColumnBlocks };
}

async function extractDocument(document) {
  const content = await collectPageContent(document);
  const { lines, links, images, pageGridSegments, multiColumnBlocks } = content;
  const diagnostics = [...content.diagnostics];
  const attachments = await extractAttachments(document);
  const bodyHeight = inferBodyHeight(lines);
  const classifyLine = createLineClassifier(bodyHeight);
  const classifications = lines.map((line) => classifyLine(line));
  const headings = lines.flatMap((line, index) => {
    const classification = classifications[index];
    if (classification.kind !== 'heading') return [];
    if (classification.uncertain) {
      diagnostics.push({
        severity: 'warning',
        code: 'HEADING_UNCERTAIN',
        page: line.page,
        text: line.text,
        message: `“${line.text}”字号接近正文，标题层级为推断结果，请人工复核。`,
      });
    }
    return [{
      text: line.text,
      level: classification.level,
      uncertain: classification.uncertain,
    }];
  });
  const lists = classifications.flatMap((classification) => {
    return classification.kind === 'list'
      ? [{ ordered: classification.ordered, text: classification.text }]
      : [];
  });
  const { tables, tableAt } = extractTables(lines, pageGridSegments);
  for (const table of tables) {
    if (!table.complex) continue;
    diagnostics.push({
      severity: 'warning',
      code: 'COMPLEX_TABLE',
      page: table.page,
      message: '检测到合并单元格、嵌套表头或列数不一致的复杂表格；已保留全部单元格文本并降级为逐行列表，请人工整理结构。',
    });
  }

  const text = lines.map((line) => line.text).join('\n');
  if (!text.trim()) {
    diagnostics.push(
      images.length > 0
        ? {
            severity: 'error',
            code: 'SCANNED_PDF_UNSUPPORTED',
            page: 1,
            message: '未检测到文本层，疑似扫描型 PDF；首版不执行 OCR，请人工录入或提供文本版本。',
          }
        : {
            severity: 'error',
            code: 'EMPTY_DOCUMENT',
            page: 1,
            message: 'PDF 没有可导入的文本或可提取内容。',
          },
    );
  }

  return {
    pages: document.numPages,
    text,
    markdown: renderMarkdown(lines, tableAt, links, classifications),
    fidelity: diagnostics.some((item) => item.severity === 'error')
      ? 'unsupported'
      : diagnostics.length > 0
        ? 'degraded'
        : 'preserved',
    diagnostics,
    ocrAttempted: false,
    structure: { headings, lists, tables, images, links, attachments, multiColumnBlocks },
  };
}

async function extractPdfjsDocument(file) {
  const bytes = new Uint8Array(await readFile(file));
  const task = pdfjs.getDocument({
    data: bytes,
    disableFontFace: true,
    useSystemFonts: false,
    verbosity: pdfjs.VerbosityLevel.ERRORS,
  });
  try {
    const document = await task.promise;
    return { source: basename(file), ...(await extractDocument(document)) };
  } finally {
    await task.destroy();
  }
}

export async function runPdfjs(fixtures) {
  return runFixtureSet(fixtures, 'pdfjs-dist', extractPdfjsDocument);
}
