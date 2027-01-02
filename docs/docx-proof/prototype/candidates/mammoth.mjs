import { basename } from 'node:path';
import { parseDocument } from 'htmlparser2';
import mammoth from 'mammoth';
import TurndownService from 'turndown';
import { gfm } from 'turndown-plugin-gfm';
import { emptyStructure, imageProfile } from '../lib/shared.mjs';

const IMAGE_EXTENSIONS = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/bmp': 'bmp',
  'image/svg+xml': 'svg',
  'image/x-emf': 'emf',
  'image/x-wmf': 'wmf',
  'image/webp': 'webp',
};

function elementChildren(node, tagName) {
  return Array.from(node?.children ?? []).filter(
    (child) => child.type === 'tag' && (!tagName || child.name.toLowerCase() === tagName),
  );
}

function textContent(node, skippedTags = new Set()) {
  if (node.type === 'text') return node.data ?? '';
  if (node.type !== 'tag' && node.type !== 'root') return '';
  if (skippedTags.has(node.name?.toLowerCase())) return '';
  return (node.children ?? []).map((child) => textContent(child, skippedTags)).join('');
}

function parseTable(tableElement) {
  const rows = [];
  let complex = false;
  const rowElements = [];
  for (const child of elementChildren(tableElement)) {
    const name = child.name.toLowerCase();
    if (name === 'tr') rowElements.push(child);
    else if (name === 'thead' || name === 'tbody' || name === 'tfoot') {
      rowElements.push(...elementChildren(child, 'tr'));
    }
  }
  for (const rowElement of rowElements) {
    const cells = [];
    for (const cellElement of elementChildren(rowElement)) {
      const tag = cellElement.name.toLowerCase();
      if (tag !== 'td' && tag !== 'th') continue;
      const attributes = cellElement.attribs ?? {};
      const colSpan = Number(attributes.colspan ?? 1) || 1;
      const rowSpan = Number(attributes.rowspan ?? 1) || 1;
      if (colSpan > 1 || rowSpan > 1) complex = true;
      cells.push(textContent(cellElement).trim());
    }
    rows.push(cells);
  }
  if (new Set(rows.map((row) => row.length)).size > 1) complex = true;
  return { rows, complex };
}

function structureFromHtml(html, images) {
  const document = parseDocument(html);
  const structure = emptyStructure();
  structure.images = images.map((image) => ({ ...image, kind: null }));

  const formattingTags = {
    strong: 'bold',
    b: 'bold',
    em: 'italic',
    i: 'italic',
    u: 'underline',
    s: 'strikethrough',
    strike: 'strikethrough',
    del: 'strikethrough',
  };

  const walk = (node) => {
    for (const child of elementChildren(node)) {
      const tag = child.name.toLowerCase();
      if (/^h[1-6]$/.test(tag)) {
        structure.headings.push({
          level: Number(tag.slice(1)),
          text: textContent(child).trim(),
        });
      } else if (tag === 'ul' || tag === 'ol') {
        visitList(child, 0);
        continue;
      } else if (tag === 'table') {
        structure.tables.push(parseTable(child));
        continue;
      } else if (tag === 'a' && child.attribs?.href) {
        structure.links.push({
          text: textContent(child).trim(),
          url: child.attribs.href,
        });
      }
      if (formattingTags[tag]) {
        const text = textContent(child).trim();
        if (text) structure.formatting[formattingTags[tag]].push(text);
      }
      walk(child);
    }
  };

  const visitList = (listElement, level) => {
    const ordered = listElement.name.toLowerCase() === 'ol';
    for (const item of elementChildren(listElement, 'li')) {
      const text = textContent(item, new Set(['ul', 'ol'])).trim();
      if (text) structure.lists.push({ ordered, level, text });
      for (const child of elementChildren(item)) {
        const tag = child.name.toLowerCase();
        if (tag === 'ul' || tag === 'ol') visitList(child, level + 1);
        else walk({ children: [child] });
      }
    }
  };

  walk(document);
  return { structure, text: textContent(document).trim(), document };
}

function createTurndown() {
  const turndown = new TurndownService({
    headingStyle: 'atx',
    bulletListMarker: '-',
    codeBlockStyle: 'fenced',
  });
  turndown.use(gfm);
  turndown.addRule('underline', {
    filter: 'u',
    replacement: (content) => `<u>${content}</u>`,
  });
  turndown.addRule('strikethrough', {
    filter: ['s', 'strike', 'del'],
    replacement: (content) => `~~${content}~~`,
  });
  return turndown;
}

export async function extractDocument(file) {
  const source = basename(file);
  const images = [];
  try {
    const styleMap = ['u => u', "p[style-name='caption'] => p.caption"];
    const result = await mammoth.convertToHtml(
      { path: file },
      {
        styleMap,
        convertImage: mammoth.images.imgElement(async (image) => {
          const base64 = await image.readAsBase64String();
          const bytes = Buffer.from(base64, 'base64');
          const extension = IMAGE_EXTENSIONS[image.contentType] ?? 'bin';
          const name = `image-${images.length + 1}.${extension}`;
          images.push({
            ...imageProfile(bytes, name),
            alt: image.altText ?? '',
            placeholder: `__docx__/${name}`,
          });
          return { src: `__docx__/${name}` };
        }),
      },
    );
    const { structure, text } = structureFromHtml(result.value, images);
    const markdown = createTurndown().turndown(result.value);
    const diagnostics = result.messages.map((message) => ({
      code: 'MAMMOTH_WARNING',
      message: message.message,
    }));
    return {
      source,
      fidelity: diagnostics.length > 0 ? 'degraded' : 'preserved',
      text,
      markdown,
      diagnostics,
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
