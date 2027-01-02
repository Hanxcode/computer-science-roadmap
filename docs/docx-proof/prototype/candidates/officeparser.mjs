import { basename } from 'node:path';
import * as officeparser from 'officeparser';
import { emptyStructure, imageProfile } from '../lib/shared.mjs';

function parseAstTable(node) {
  const rows = (node.children ?? [])
    .filter((child) => child.type === 'row')
    .map((row) =>
      (row.children ?? [])
        .filter((child) => child.type === 'cell')
        .map((cell) => cell.text ?? ''),
    );
  const cells = (node.children ?? []).flatMap((row) =>
    (row.children ?? []).filter((child) => child.type === 'cell'),
  );
  const hasMergedCells = cells.some(
    (cell) => (cell.metadata?.colSpan ?? 1) > 1 || (cell.metadata?.rowSpan ?? 1) > 1,
  );
  const hasIrregularRows = new Set(rows.map((row) => row.length)).size > 1;
  return { rows, complex: hasMergedCells || hasIrregularRows };
}

function decodeAttachment(data) {
  if (typeof data === 'string') return Buffer.from(data, 'base64');
  if (data instanceof Uint8Array) return Buffer.from(data);
  if (data instanceof ArrayBuffer) return Buffer.from(new Uint8Array(data));
  if (Array.isArray(data)) return Buffer.from(data);
  return Buffer.alloc(0);
}

function leafText(nodes, pieces) {
  for (const node of nodes ?? []) {
    if (!node || typeof node !== 'object') continue;
    const children = Array.isArray(node.children) ? node.children : [];
    if (children.length === 0 && typeof node.text === 'string' && node.text !== '') {
      pieces.push(node.text);
    }
    if (children.length > 0) leafText(children, pieces);
  }
}

export async function extractDocument(file) {
  const source = basename(file);
  try {
    const ast = await officeparser.parseOffice(file, { extractAttachments: true, ocr: false });
    const structure = emptyStructure();
    const imageNodes = [];

    const walk = (nodes) => {
      for (const node of nodes ?? []) {
        if (!node || typeof node !== 'object') continue;
        if (node.type === 'heading') {
          structure.headings.push({
            level: Number(node.metadata?.level ?? 1),
            text: node.text ?? '',
          });
        } else if (node.type === 'list') {
          structure.lists.push({
            ordered: node.metadata?.listType === 'ordered',
            level: Number(node.metadata?.indentation ?? 0),
            text: node.text ?? '',
          });
        } else if (node.type === 'table') {
          structure.tables.push(parseAstTable(node));
        } else if (node.type === 'drawing' && node.text) {
          structure.textBoxes.push({ text: node.text });
        } else if (node.type === 'image') {
          imageNodes.push(node);
        }
        if (node.type === 'text' && node.metadata?.link) {
          structure.links.push({ text: node.text ?? '', url: node.metadata.link });
        }
        if (node.type === 'text' && node.formatting) {
          for (const key of ['bold', 'italic', 'underline', 'strikethrough']) {
            if (node.formatting[key] && node.text) structure.formatting[key].push(node.text);
          }
        }
        if (Array.isArray(node.children)) walk(node.children);
      }
    };
    walk(ast.content);

    const attachmentsByName = new Map(
      (ast.attachments ?? []).map((attachment) => [attachment.name, attachment]),
    );
    for (const imageNode of imageNodes) {
      const metadata = imageNode.metadata ?? {};
      const name = metadata.attachmentName ?? '';
      const attachment = attachmentsByName.get(name);
      if (!attachment) continue;
      const bytes = decodeAttachment(attachment.data);
      structure.images.push({
        ...imageProfile(bytes, name),
        kind: null,
        alt: metadata.altText ?? '',
        placeholder: null,
      });
    }

    const textPieces = [];
    leafText(ast.content, textPieces);
    const warnings = (ast.warnings ?? []).map((warning) =>
      typeof warning === 'string' ? warning : JSON.stringify(warning),
    );
    const rendered = await ast.to('md');
    const markdown =
      typeof rendered === 'string' ? rendered : typeof rendered?.value === 'string' ? rendered.value : '';

    return {
      source,
      fidelity: warnings.length > 0 ? 'degraded' : 'preserved',
      text: textPieces.join('\n'),
      markdown,
      diagnostics: warnings.map((message) => ({ code: 'OFFICEPARSER_WARNING', message })),
      structure,
    };
  } catch (error) {
    return {
      source,
      fidelity: 'unsupported',
      text: '',
      markdown: '',
      diagnostics: [{ code: 'CORRUPT_DOCX', message: error.message }],
      structure: emptyStructure(),
    };
  }
}
