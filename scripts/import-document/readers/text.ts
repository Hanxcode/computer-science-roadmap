import { isUtf8 } from 'node:buffer';
import { parse } from 'node:path';
import { binaryDiagnostic, summarize, type Conversion } from '../core/plan.ts';

function encodingFromBom(bytes: Uint8Array) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf-16le';
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf-16be';
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return 'utf-8';
}

function literalParagraph(text: string) {
  return text
    .replace(/[\\`*_{}[\]()#+.!>=<~|:&@-]/g, '\\$&')
    .replace(/^[ \t]+/gm, (indent) => indent.replace(/ /g, '&#32;').replace(/\t/g, '&#9;'));
}

export function readText(bytes: Uint8Array, source: string): Conversion {
  const encoding = encodingFromBom(bytes) ?? (isUtf8(bytes) ? 'utf-8' : 'gb18030');
  const text = new TextDecoder(encoding, { fatal: true }).decode(bytes).replace(/\r\n?/g, '\n');
  const binary = binaryDiagnostic(text, source, parse(source).name);
  if (binary) return binary;

  const paragraphs = text.split(/\n(?:[ \t]*\n)+/).filter((paragraph) => paragraph.trim());
  const first = paragraphs[0]?.trim() ?? '';
  const hasTitle = paragraphs.length > 1 && /^[\p{L}\p{N}][\p{L}\p{N} +-]{0,39}$/u.test(first);
  const title = hasTitle ? first : parse(source).name;
  const summary = summarize(paragraphs[hasTitle ? 1 : 0] ?? '', title);
  const body = paragraphs.map(literalParagraph);
  if (hasTitle) body[0] = '# ' + literalParagraph(first);
  return {
    markdown: body.join('\n\n'), title, summary, encoding,
    references: [], diagnostics: [],
  };
}
