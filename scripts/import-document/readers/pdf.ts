import { basename, extname } from 'node:path';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import sharp from 'sharp';
import {
  summarize,
  type Conversion,
  type Diagnostic,
  type ExtractedReference,
} from '../core/plan.ts';

const MIN_BODY_SAMPLE_LENGTH = 12;
const HEADING_STRONG_RATIO = 1.25;
const HEADING_UNCERTAIN_RATIO = 1.12;
const TOP_HEADING_RATIO = 1.75;

interface PageObjects {
  get(id: string, callback: (value: unknown) => void): void;
}

interface PdfTextItem {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

interface PdfCell {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
  url?: string;
  items?: PdfTextItem[];
}

interface FigureBlock {
  alt: string;
  placeholder: string;
}

interface PdfLine {
  y: number;
  text: string;
  height: number;
  cells: PdfCell[];
  page?: number;
  gridRow?: boolean;
  figures?: FigureBlock[];
}

interface PdfImage {
  data?: Uint8Array | Uint8ClampedArray;
  width: number;
  height: number;
  kind?: number;
}

interface ExtractedPageImage extends PdfImage {
  index: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
}

type PendingExtracted = Omit<ExtractedReference, 'line'>;

interface VectorCandidate {
  left: number;
  right: number;
  bottom: number;
  top: number;
  complex: boolean;
  filled: boolean;
}

interface GridSegments {
  horizontal: { xMin: number; xMax: number; y: number }[];
  vertical: { x: number; yMin: number; yMax: number }[];
  vectorCandidates: VectorCandidate[];
}

const IMAGE_PAINT_OPERATORS = new Set<number>([
  pdfjs.OPS.paintImageMaskXObject,
  pdfjs.OPS.paintImageMaskXObjectGroup,
  pdfjs.OPS.paintImageXObject,
  pdfjs.OPS.paintInlineImageXObject,
  pdfjs.OPS.paintInlineImageXObjectGroup,
  pdfjs.OPS.paintImageXObjectRepeat,
  pdfjs.OPS.paintImageMaskXObjectRepeat,
]);

const FILL_OPERATORS = new Set<number>([
  pdfjs.OPS.fill,
  pdfjs.OPS.eoFill,
  pdfjs.OPS.fillStroke,
  pdfjs.OPS.eoFillStroke,
  pdfjs.OPS.closeFillStroke,
  pdfjs.OPS.closeEOFillStroke,
]);

function overlap(rectangle: unknown, item: PdfCell) {
  if (!Array.isArray(rectangle) || rectangle.length < 4) return false;
  const [left, bottom, right, top] = rectangle as number[];
  const itemLeft = item.x;
  const itemRight = item.x + item.width;
  const itemBottom = item.y - 1;
  const itemTop = item.y + item.height + 1;
  return itemRight >= left && itemLeft <= right && itemTop >= bottom && itemBottom <= top;
}

function normalizeCellText(text: string) {
  return text.replace(/^•(?=\S)/, '• ').replace(/^(\d+\.)(?=\S)/, '$1 ');
}

function toLines(items: readonly PdfTextItem[]): PdfLine[] {
  const sorted = items
    .filter((item) => item.text.trim())
    .map((item) => ({ ...item, x: item.x, y: item.y, height: item.height || 1 }))
    .sort((left, right) => right.y - left.y || left.x - right.x);
  const lines: { y: number; items: PdfTextItem[] }[] = [];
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
      const cells: { items: PdfTextItem[] }[] = [];
      for (const item of sortedItems) {
        const previous = cells.at(-1);
        const previousItem = previous?.items.at(-1);
        const gap = previousItem ? item.x - (previousItem.x + previousItem.width) : 0;
        const threshold = Math.max(24, item.height * 2.2);
        if (!previous || gap > threshold) cells.push({ items: [item] });
        else previous.items.push(item);
      }
      const normalized = cells.map((cell): PdfCell => {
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

function isGridRow(line: PdfLine, grid: GridSegments) {
  if (line.cells.length < 2) return false;
  const left = line.cells[0].x;
  const right = line.cells.at(-1)!.x;
  return grid.vertical.some(({ x, yMin, yMax }) =>
    x > left && x < right && yMin < line.y && yMax > line.y);
}

function reconstructColumns(pageLines: PdfLine[]) {
  const ordered: PdfLine[] = [];
  let multiColumnBlocks = 0;
  let index = 0;
  while (index < pageLines.length) {
    const first = pageLines[index];
    const count = first.cells.length;
    if (count < 2 || first.gridRow) {
      ordered.push(pageLines[index]);
      index += 1;
      continue;
    }
    let end = index;
    while (end < pageLines.length && !pageLines[end].gridRow && pageLines[end].cells.length === count) end += 1;
    if (end - index < 2) {
      ordered.push(...pageLines.slice(index, end));
      index = end;
      continue;
    }
    multiColumnBlocks += 1;
    for (let column = 0; column < count; column += 1) {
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

function pathPoint(path: ArrayLike<number>, offset: number, matrix: number[]) {
  const point = [path[offset], path[offset + 1]];
  pdfjs.Util.applyTransform(point, matrix);
  return point;
}

function addAxisAlignedSegment(
  start: number[] | null,
  end: number[] | null,
  horizontal: GridSegments['horizontal'],
  vertical: GridSegments['vertical'],
) {
  if (!start || !end) return false;
  const [x1, y1] = start;
  const [x2, y2] = end;
  if (Math.abs(y1 - y2) <= 0.75 && Math.abs(x2 - x1) > 0.75) {
    horizontal.push({ xMin: Math.min(x1, x2), xMax: Math.max(x1, x2), y: (y1 + y2) / 2 });
    return true;
  }
  if (Math.abs(x1 - x2) <= 0.75 && Math.abs(y2 - y1) > 0.75) {
    vertical.push({ x: (x1 + x2) / 2, yMin: Math.min(y1, y2), yMax: Math.max(y1, y2) });
    return true;
  }
  return Math.abs(x1 - x2) <= 0.75 && Math.abs(y1 - y2) <= 0.75;
}

function extractPathData(
  fnArray: readonly number[],
  argsArray: readonly unknown[],
): GridSegments {
  const horizontal: GridSegments['horizontal'] = [];
  const vertical: GridSegments['vertical'] = [];
  const vectorCandidates: VectorCandidate[] = [];
  // Path coordinates are local to the graphics state. Text positions already use page space.
  const savedMatrices: number[][] = [];
  let matrix = [1, 0, 0, 1, 0, 0];
  const moveTo = 0;
  const lineTo = 1;
  const curveTo = 2;
  const quadraticCurveTo = 3;
  const closePath = 4;
  for (let index = 0; index < fnArray.length; index += 1) {
    const fn = fnArray[index];
    const args = argsArray[index] as unknown[];
    if (fn === pdfjs.OPS.save) savedMatrices.push(matrix);
    else if (fn === pdfjs.OPS.restore) matrix = savedMatrices.pop() ?? matrix;
    else if (fn === pdfjs.OPS.transform) matrix = pdfjs.Util.transform(matrix, args as number[]);
    if (fn !== pdfjs.OPS.constructPath) continue;
    const filled = FILL_OPERATORS.has(args[0] as number);
    let complex = false;
    const points: number[][] = [];
    const remember = (point: number[] | null) => {
      if (point) points.push(point);
    };
    for (const path of (args[1] ?? []) as ArrayLike<number>[]) {
      let current: number[] | null = null;
      let start: number[] | null = null;
      let cursor = 0;
      while (cursor < path.length) {
        const operation = path[cursor];
        cursor += 1;
        if (operation === moveTo) {
          current = pathPoint(path, cursor, matrix);
          start = current;
          remember(current);
          cursor += 2;
        } else if (operation === lineTo) {
          const next = pathPoint(path, cursor, matrix);
          if (!addAxisAlignedSegment(current, next, horizontal, vertical)) complex = true;
          remember(next);
          current = next;
          cursor += 2;
        } else if (operation === curveTo || operation === quadraticCurveTo) {
          complex = true;
          cursor += operation === curveTo ? 6 : 4;
          current = pathPoint(path, cursor - 2, matrix);
          remember(current);
        } else if (operation === closePath) {
          if (!addAxisAlignedSegment(current, start, horizontal, vertical)) complex = true;
          remember(current);
          current = start;
        }
      }
    }
    if ((filled || complex) && points.length) {
      const xs = points.map(([x]) => x);
      const ys = points.map(([, y]) => y);
      vectorCandidates.push({
        left: Math.min(...xs),
        right: Math.max(...xs),
        bottom: Math.min(...ys),
        top: Math.max(...ys),
        filled,
        complex,
      });
    }
  }
  return { horizontal, vertical, vectorCandidates };
}

function imageObject(page: PDFPageProxy, source: unknown): Promise<PdfImage | undefined> {
  if (typeof source !== 'string') return Promise.resolve(source as PdfImage);
  // PDF.js exposes these object caches at runtime but omits them from its page typings.
  const pageWithObjects = page as unknown as { commonObjs: PageObjects; objs: PageObjects };
  const objects = source.startsWith('g_') ? pageWithObjects.commonObjs : pageWithObjects.objs;
  const { promise, resolve } = Promise.withResolvers<PdfImage | undefined>();
  objects.get(source, (value) => resolve(value as PdfImage | undefined));
  return promise;
}

function transformBounds(matrix: number[]) {
  const points = [[0, 0], [1, 0], [0, 1], [1, 1]].map((point) => {
    const transformed = [point[0], point[1]];
    pdfjs.Util.applyTransform(transformed, matrix);
    return transformed;
  });
  return {
    left: Math.min(...points.map(([x]) => x)),
    right: Math.max(...points.map(([x]) => x)),
    bottom: Math.min(...points.map(([, y]) => y)),
    top: Math.max(...points.map(([, y]) => y)),
  };
}

async function extractPageVisuals(page: PDFPageProxy) {
  const operatorList = await page.getOperatorList();
  const gridSegments = extractPathData(operatorList.fnArray, operatorList.argsArray);
  const images: ExtractedPageImage[] = [];
  const savedMatrices: number[][] = [];
  let matrix = [1, 0, 0, 1, 0, 0];
  let imageCount = 0;
  let unsupportedImageCount = 0;
  for (let index = 0; index < operatorList.fnArray.length; index += 1) {
    const operation = operatorList.fnArray[index];
    const args = operatorList.argsArray[index];
    if (operation === pdfjs.OPS.save) savedMatrices.push(matrix);
    else if (operation === pdfjs.OPS.restore) matrix = savedMatrices.pop() ?? matrix;
    else if (operation === pdfjs.OPS.transform) matrix = pdfjs.Util.transform(matrix, args);
    if (!IMAGE_PAINT_OPERATORS.has(operation)) continue;
    imageCount += 1;
    if (operation !== pdfjs.OPS.paintImageXObject &&
        operation !== pdfjs.OPS.paintInlineImageXObject) {
      unsupportedImageCount += 1;
      continue;
    }
    const image = await imageObject(page, args[0]);
    if (!image?.data || !image.width || !image.height) {
      unsupportedImageCount += 1;
      continue;
    }
    images.push({
      ...image,
      data: image.data,
      index: images.length + 1,
      ...transformBounds(matrix),
    });
  }
  return { images, gridSegments, imageCount, unsupportedImageCount };
}

function inferBodyHeight(lines: readonly PdfLine[]) {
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

function median(values: readonly number[]) {
  const sorted = [...values].sort((left, right) => left - right);
  if (sorted.length === 0) return 0;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}

function parseListLine(text: string) {
  const unordered = text.match(/^•\s*/);
  if (unordered) return { ordered: false, text: text.slice(unordered[0].length) };
  const ordered = text.match(/^(\d+)\.\s*/);
  if (ordered) return { ordered: true, text: text.slice(ordered[0].length) };
  return null;
}

type LineClassification =
  | { kind: 'heading'; level: 1 | 2; uncertain: boolean }
  | { kind: 'list'; ordered: boolean; text: string }
  | { kind: 'text' }
  | { kind: 'other' };

function createLineClassifier(bodyHeight: number) {
  return (line: PdfLine): LineClassification => {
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

function mergeIntervals(intervals: [number, number][]) {
  const sorted = [...intervals].sort((left, right) => left[0] - right[0]);
  const merged: [number, number][] = [];
  for (const interval of sorted) {
    const previous = merged.at(-1);
    if (!previous || interval[0] > previous[1]) merged.push([...interval]);
    else previous[1] = Math.max(previous[1], interval[1]);
  }
  return merged;
}

function detectGridGeometry(rowLines: readonly PdfLine[], segments: GridSegments) {
  const rowStep = median(rowLines.slice(1).map((line, index) => rowLines[index].y - line.y));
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
  const verticalByX = new Map<string, [number, number][]>();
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

function hasRepeatedLeadingHeader(rows: readonly string[][]) {
  return (
    rows.length >= 2 &&
    rows[0].length >= 3 &&
    rows[1].length >= 3 &&
    rows[0][0].trim().length > 0 &&
    rows[0][0].trim() === rows[1][0].trim()
  );
}

function escapeCellText(text: string) {
  return text.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function escapeLinkLabel(text: string) {
  return text.replace(/([\[\]])/g, '\\$1');
}

function markdownDestination(url: string) {
  const safe = url.replace(/\|/g, '%7C');
  return /[()]/.test(safe) ? `<${safe}>` : safe;
}

function renderCell(cell: PdfCell) {
  const text = escapeCellText(cell.text);
  return cell.url ? `[${escapeLinkLabel(text)}](${markdownDestination(cell.url)})` : text;
}

interface PdfTable {
  page?: number;
  complex: boolean;
  rows: string[][];
  detection: {
    reasons: string[];
    partialVerticalSegments: number;
  };
}

function extractTables(lines: readonly PdfLine[], pageGridSegments: ReadonlyMap<number, GridSegments>) {
  const tables: PdfTable[] = [];
  const tableAt = new Map<number, { end: number; table: PdfTable }>();
  let index = 0;
  while (index < lines.length) {
    if (!lines[index].gridRow) {
      index += 1;
      continue;
    }
    const start = index;
    const rowLines: PdfLine[] = [];
    while (index < lines.length && lines[index].page === lines[start].page && lines[index].gridRow) {
      rowLines.push(lines[index]);
      index += 1;
    }
    if (rowLines.length < 2) continue;

    const rows = rowLines.map((line) => line.cells.map(renderCell));
    const geometry = detectGridGeometry(rowLines, pageGridSegments.get(rowLines[0].page!)!);
    const reasons: string[] = [];
    if (new Set(rows.map((row) => row.length)).size > 1) {
      reasons.push('inconsistent-cell-count');
    }
    if (geometry.irregular) reasons.push('irregular-grid');
    if (hasRepeatedLeadingHeader(rows)) reasons.push('repeated-leading-header');
    const table: PdfTable = {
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

function renderFigure(figure: FigureBlock) {
  return `![${figure.alt}](${figure.placeholder})`;
}

function renderListLine(line: PdfLine, classification: Extract<LineClassification, { kind: 'list' }>) {
  const rendered = renderCell(line.cells[0]);
  if (classification.ordered) return rendered.replace(/^(\d+)\.\s*/, '$1. ');
  return rendered.replace(/^•\s*/, '- ');
}

function renderMarkdown(
  lines: readonly PdfLine[],
  tableAt: ReadonlyMap<number, { end: number; table: PdfTable }>,
  classifications: readonly LineClassification[],
  trailingFigures: readonly FigureBlock[],
  attachments: readonly { filename: string; placeholder: string }[],
) {
  const blocks: string[] = [];
  let index = 0;
  while (index < lines.length) {
    const tableEntry = tableAt.get(index);
    if (tableEntry) {
      for (const line of lines.slice(index, tableEntry.end)) {
        for (const figure of line.figures ?? []) blocks.push(renderFigure(figure));
      }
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
    for (const figure of line.figures ?? []) blocks.push(renderFigure(figure));
    if (classification.kind === 'heading') {
      blocks.push(`${'#'.repeat(classification.level)} ${renderCell(line.cells[0])}`);
      index += 1;
      continue;
    }
    if (classification.kind === 'list') {
      const ordered = classification.ordered;
      const items: string[] = [];
      while (index < lines.length) {
        const current = classifications[index];
        if (current.kind !== 'list' || current.ordered !== ordered) break;
        for (const figure of lines[index].figures ?? []) blocks.push(renderFigure(figure));
        items.push(renderListLine(lines[index], current));
        index += 1;
      }
      blocks.push(items.join('\n'));
      continue;
    }
    blocks.push(line.cells.map(renderCell).join(' '));
    index += 1;
  }
  for (const figure of trailingFigures) blocks.push(renderFigure(figure));
  for (const attachment of attachments) {
    blocks.push(`[${escapeLinkLabel(attachment.filename)}](${attachment.placeholder})`);
  }
  return blocks.join('\n\n');
}

function safeLinkUrl(url: unknown) {
  if (typeof url !== 'string') return;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'mailto:') {
      return parsed.href;
    }
  } catch {
    // Fall through to a diagnostic instead of emitting an unsafe or malformed destination.
  }
}

async function encodeImage(image: ExtractedPageImage) {
  const channels = image.kind === pdfjs.ImageKind.RGBA_32BPP
    ? 4
    : image.kind === pdfjs.ImageKind.RGB_24BPP
      ? 3
      : 0;
  if (!channels || !image.data || image.data.byteLength < image.width * image.height * channels) {
    return;
  }
  return sharp(
    Buffer.from(image.data.buffer, image.data.byteOffset, image.data.byteLength),
    { raw: { width: image.width, height: image.height, channels } },
  ).png().toBuffer();
}

function tableArtworkBounds(pageLines: readonly PdfLine[], segments: GridSegments) {
  const bounds: { left: number; right: number; bottom: number; top: number }[] = [];
  let index = 0;
  while (index < pageLines.length) {
    if (!pageLines[index].gridRow) {
      index += 1;
      continue;
    }
    const start = index;
    while (index < pageLines.length && pageLines[index].gridRow) index += 1;
    const rows = pageLines.slice(start, index);
    if (rows.length < 2) continue;
    const rowYs = rows.map((line) => line.y);
    const low = Math.min(...rowYs) - 40;
    const high = Math.max(...rowYs) + 40;
    const horizontal = segments.horizontal.filter((segment) => segment.y >= low && segment.y <= high);
    const vertical = segments.vertical.filter((segment) => segment.yMax >= low && segment.yMin <= high);
    const xs = [
      ...rows.flatMap((line) => line.cells).flatMap((cell) => [cell.x, cell.x + cell.width]),
      ...horizontal.flatMap((segment) => [segment.xMin, segment.xMax]),
      ...vertical.map((segment) => segment.x),
    ];
    const ys = [
      ...rowYs,
      ...horizontal.map((segment) => segment.y),
      ...vertical.flatMap((segment) => [segment.yMin, segment.yMax]),
    ];
    if (!xs.length || !ys.length) continue;
    bounds.push({
      left: Math.min(...xs) - 8,
      right: Math.max(...xs) + 8,
      bottom: Math.min(...ys) - 8,
      top: Math.max(...ys) + 8,
    });
  }
  return bounds;
}

function isTableArtwork(
  candidate: VectorCandidate,
  pageLines: readonly PdfLine[],
  segments: GridSegments,
) {
  if (candidate.complex || !candidate.filled) return false;
  return tableArtworkBounds(pageLines, segments).some(({ left, right, bottom, top }) =>
    candidate.left >= left &&
    candidate.right <= right &&
    candidate.bottom >= bottom &&
    candidate.top <= top);
}

interface PageContent {
  lines: PdfLine[];
  diagnostics: Diagnostic[];
  pageGridSegments: Map<number, GridSegments>;
  pendingImages: PendingExtracted[];
  trailingFigures: FigureBlock[];
}

async function collectPageContent(
  document: PDFDocumentProxy,
  source: string,
  hasForm: boolean,
): Promise<PageContent> {
  const content: PageContent = {
    lines: [],
    diagnostics: [],
    pageGridSegments: new Map(),
    pendingImages: [],
    trailingFigures: [],
  };
  const seenAnnotation = new Set<string>();

  for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
    const page = await document.getPage(pageNumber);
    const visuals = await extractPageVisuals(page);
    content.pageGridSegments.set(pageNumber, visuals.gridSegments);
    const textContent = await page.getTextContent();
    const items: PdfTextItem[] = [];
    for (const item of textContent.items) {
      if (!('str' in item) || typeof item.str !== 'string') continue;
      items.push({
        text: item.str,
        x: item.transform[4],
        y: item.transform[5],
        width: item.width,
        height: item.height || Math.hypot(item.transform[2], item.transform[3]),
      });
    }
    const pageLines = toLines(items)
      .map((line): PdfLine => ({
        ...line,
        page: pageNumber,
        gridRow: isGridRow(line, visuals.gridSegments),
      }));

    if (!pageLines.length && visuals.imageCount > 0) {
      content.diagnostics.push({
        severity: 'error',
        code: 'SCANNED_PDF_UNSUPPORTED',
        source,
        page: pageNumber,
        message: '该页只有图片，无法提取文本。首版不执行 OCR，请人工录入或提供文本版本。',
      });
      continue;
    }
    if (!pageLines.length) continue;

    const vectorCandidates = visuals.gridSegments.vectorCandidates.filter(
      (candidate) => !isTableArtwork(candidate, pageLines, visuals.gridSegments),
    );
    if (vectorCandidates.length) {
      content.diagnostics.push({
        severity: 'warning',
        code: 'PDF_VECTOR_ILLUSTRATION',
        source,
        page: pageNumber,
        message: '该页包含缺少可直接提取位图的矢量插图路径，请人工复核或补充图片。',
      });
    }
    if (visuals.unsupportedImageCount > 0) {
      content.diagnostics.push({
        severity: 'warning',
        code: 'PDF_IMAGE_UNSUPPORTED',
        source,
        page: pageNumber,
        message: `第 ${pageNumber} 页包含无法直接提取的位图或遮罩，请人工复核。`,
      });
    }

    if (visuals.images.length) {
      const orderedImages = [...visuals.images].sort((left, right) => right.top - left.top || left.index - right.index);
      for (const image of orderedImages) {
        const png = await encodeImage(image);
        if (!png) {
          content.diagnostics.push({
            severity: 'warning',
            code: 'PDF_IMAGE_UNSUPPORTED',
            source,
            page: pageNumber,
            message: `第 ${pageNumber} 页的位图格式无法直接提取，请人工复核。`,
          });
          continue;
        }
        const filename = `page-${pageNumber}-image-${image.index}.png`;
        const placeholder = `__pdf__/image-${pageNumber}-${image.index}.png`;
        const figure: FigureBlock = { alt: `第 ${pageNumber} 页插图 ${image.index}`, placeholder };
        const anchor = pageLines.find((line) => line.y <= image.bottom + 1);
        if (anchor) (anchor.figures ??= []).push(figure);
        else content.trailingFigures.push(figure);
        content.pendingImages.push({
          reference: filename,
          placeholder,
          filename,
          kind: 'image',
          bytes: png,
        });
      }
    }

    const columns = reconstructColumns(pageLines);
    if (columns.multiColumnBlocks > 0) {
      content.diagnostics.push({
        severity: 'warning',
        code: 'MULTI_COLUMN_LAYOUT',
        source,
        page: pageNumber,
        message: '检测到多栏布局，已从左到右按栏重排，请人工复核阅读顺序。',
      });
    }
    content.lines.push(...columns.ordered);

    const annotations = await page.getAnnotations({ intent: 'display' });
    for (const annotation of annotations) {
      const subtype = typeof annotation.subtype === 'string' ? annotation.subtype : 'Unknown';
      if (subtype === 'Link') {
        const url = safeLinkUrl(annotation.url);
        if (!url) {
          content.diagnostics.push({
            severity: 'warning',
            code: 'LINK_UNCERTAIN',
            source,
            page: pageNumber,
            message: '链接注释缺少可用的外部目标，无法与可见文字一一匹配，请人工复核。',
          });
          continue;
        }
        const matching = pageLines
          .flatMap((line) => line.cells)
          .filter((cell) => overlap(annotation.rect, cell));
        if (matching.length === 1 && !matching[0].url) {
          matching[0].url = url;
        } else {
          content.diagnostics.push({
            severity: 'warning',
            code: 'LINK_UNCERTAIN',
            source,
            page: pageNumber,
            message: '无法将链接目标与可见文字一一匹配，请人工复核。',
          });
        }
        continue;
      }
      if (subtype === 'Widget') {
        if (!hasForm) {
          content.diagnostics.push({
            severity: 'error',
            code: 'PDF_FORM_UNSUPPORTED',
            source,
            page: pageNumber,
            message: 'PDF 包含可编辑表单字段，首版不支持表单转换，请人工处理。',
          });
        }
        continue;
      }
      const key = `${pageNumber}:${subtype}`;
      if (seenAnnotation.has(key)) continue;
      seenAnnotation.add(key);
      content.diagnostics.push({
        severity: 'warning',
        code: 'PDF_ANNOTATION_UNSUPPORTED',
        source,
        page: pageNumber,
        message: `第 ${pageNumber} 页包含 ${subtype} 批注，首版不转换富注释，请人工复核。`,
      });
    }
  }
  return content;
}

async function extractEmbeddedAttachments(document: PDFDocumentProxy, source: string) {
  const attachments = (await document.getAttachments()) ?? new Map();
  const pending: PendingExtracted[] = [];
  const diagnostics: Diagnostic[] = [];
  let index = 0;
  for (const [id, metadata] of attachments) {
    const record = metadata as Record<string, unknown>;
    const filename = typeof record.filename === 'string' && record.filename
      ? record.filename
      : typeof record.rawFilename === 'string' && record.rawFilename
        ? record.rawFilename
        : id;
    const content = await document.getAttachmentContent(id);
    if (!content) {
      diagnostics.push({
        severity: 'error',
        code: 'PDF_ATTACHMENT_UNREADABLE',
        source,
        message: `无法读取嵌入文件 ${filename}。`,
      });
      continue;
    }
    pending.push({
      reference: filename,
      placeholder: `__pdf__/embedded-${index}`,
      filename,
      kind: 'link',
      bytes: Buffer.from(content),
    });
    index += 1;
  }
  return { pending, diagnostics };
}

function failedConversion(source: string, code: string, message: string): Conversion {
  const title = basename(source, extname(source)) || source;
  return {
    markdown: '',
    title,
    summary: title,
    encoding: 'pdf',
    references: [],
    diagnostics: [{ severity: 'error', code, source, message }],
  };
}

export async function readPdf(bytes: Uint8Array, source: string): Promise<Conversion> {
  const titleFallback = basename(source, extname(source)) || source;
  const task = pdfjs.getDocument({
    // Keep the caller's bytes intact for optional original-file retention.
    data: new Uint8Array(bytes),
    disableFontFace: true,
    useSystemFonts: false,
    verbosity: pdfjs.VerbosityLevel.ERRORS,
  });
  try {
    let document: PDFDocumentProxy;
    try {
      document = await task.promise;
    } catch (error) {
      const name = error instanceof Error ? error.name : '';
      if (name === 'PasswordException') {
        return failedConversion(source, 'PDF_ENCRYPTED', 'PDF 已加密或需要密码，无法导入；请提供未加密的文本版 PDF。');
      }
      if (name === 'InvalidPDFException') {
        return failedConversion(source, 'PDF_INVALID', '无法打开 PDF，文件可能已损坏或不是有效的 PDF。');
      }
      return failedConversion(source, 'PDF_UNREADABLE', '无法读取 PDF 文档。');
    }

    const metadata = await document.getMetadata();
    const info = metadata.info as Record<string, unknown>;
    if (info.EncryptFilterName) {
      return failedConversion(source, 'PDF_ENCRYPTED', 'PDF 已加密，无法导入；请提供未加密的文本版 PDF。');
    }
    const hasXfa = Boolean(info.IsXFAPresent);
    const hasForm = Boolean(info.IsAcroFormPresent) && !hasXfa;
    const diagnostics: Diagnostic[] = [];
    if (hasXfa) {
      diagnostics.push({
        severity: 'error',
        code: 'PDF_XFA_UNSUPPORTED',
        source,
        message: 'PDF 包含 XFA 表单，首版不支持 XFA 转换，请人工处理。',
      });
    } else if (hasForm) {
      diagnostics.push({
        severity: 'error',
        code: 'PDF_FORM_UNSUPPORTED',
        source,
        message: 'PDF 包含可编辑表单，首版不支持表单转换，请人工处理。',
      });
    }
    if (info.IsSignaturesPresent) {
      diagnostics.push({
        severity: 'warning',
        code: 'PDF_SIGNATURES_UNSUPPORTED',
        source,
        message: 'PDF 包含数字签名或修订记录，首版不保留签名信息，请人工复核。',
      });
    }

    const pageContent = await collectPageContent(document, source, hasXfa || hasForm);
    diagnostics.push(...pageContent.diagnostics);
    const embedded = await extractEmbeddedAttachments(document, source);
    diagnostics.push(...embedded.diagnostics);
    const { lines, pageGridSegments, pendingImages, trailingFigures } = pageContent;

    const bodyHeight = inferBodyHeight(lines);
    const classifyLine = createLineClassifier(bodyHeight);
    const classifications = lines.map((line) => classifyLine(line));
    lines.forEach((line, index) => {
      const classification = classifications[index];
      if (classification.kind !== 'heading' || !classification.uncertain) return;
      diagnostics.push({
        severity: 'warning',
        code: 'HEADING_UNCERTAIN',
        source,
        page: line.page,
        message: `“${line.text}”字号接近正文，标题层级为推断结果，请人工复核。`,
      });
    });
    const { tables, tableAt } = extractTables(lines, pageGridSegments);
    for (const table of tables) {
      if (!table.complex) continue;
      diagnostics.push({
        severity: 'warning',
        code: 'COMPLEX_TABLE',
        source,
        page: table.page,
        message: '检测到合并单元格、嵌套表头或列数不一致的复杂表格；已保留全部单元格文本并降级为逐行列表，请人工整理结构。',
      });
    }

    const text = lines.map((line) => line.text).join('\n');
    const scanned = diagnostics.some(({ code }) => code === 'SCANNED_PDF_UNSUPPORTED');
    if (!text.trim() && !pendingImages.length && !embedded.pending.length && !scanned) {
      diagnostics.push({
        severity: 'error',
        code: 'EMPTY_DOCUMENT',
        source,
        page: 1,
        message: 'PDF 没有可导入的文本或可提取内容。',
      });
    }

    const markdown = renderMarkdown(
      lines,
      tableAt,
      classifications,
      trailingFigures,
      embedded.pending.map(({ placeholder, filename }) => ({ placeholder, filename })),
    );
    const firstHeading = classifications.findIndex((classification) => classification.kind === 'heading');
    const title = firstHeading >= 0
      ? lines[firstHeading].text.trim() || titleFallback
      : titleFallback;
    const firstText = classifications.findIndex((classification) => classification.kind === 'text');
    const summary = summarize(firstText >= 0 ? lines[firstText].text : '', title);

    const pending = [...pendingImages, ...embedded.pending];
    const lineFor = (placeholder: string) => {
      const offset = markdown.indexOf(placeholder);
      return offset < 0 ? 1 : markdown.slice(0, offset).split('\n').length;
    };
    const references: ExtractedReference[] = pending
      .map((item) => ({
        ...item,
        line: lineFor(item.placeholder),
      }))
      .sort((left, right) => left.line - right.line);

    return {
      markdown,
      title,
      summary,
      encoding: 'pdf',
      references,
      diagnostics,
    };
  } finally {
    await task.destroy().catch(() => undefined);
  }
}
