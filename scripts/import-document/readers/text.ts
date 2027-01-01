import { isUtf8 } from 'node:buffer';
import { parse } from 'node:path';
import type { Conversion } from '../core/plan.ts';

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
  const control = text.search(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/);
  if (control !== -1) {
    const title = parse(source).name;
    const line = text.slice(0, control).split('\n').length;
    return {
      markdown: '', title, summary: title, encoding: 'unknown', references: [],
      diagnostics: [{
        severity: 'error', code: 'BINARY_CONTENT', source, line,
        message: 'TXT 包含二进制控制字符，请提供纯文本文件。',
      }],
    };
  }

  const paragraphs = text.split(/\n(?:[ \t]*\n)+/).filter((paragraph) => paragraph.trim());
  const first = paragraphs[0]?.trim() ?? '';
  const hasTitle = paragraphs.length > 1 && /^[\p{L}\p{N}][\p{L}\p{N} +-]{0,39}$/u.test(first);
  const title = hasTitle ? first : parse(source).name;
  const summary = paragraphs[hasTitle ? 1 : 0]?.trim().replace(/\s+/g, ' ').slice(0, 150) || title;
  const body = paragraphs.map(literalParagraph);
  if (hasTitle) body[0] = '# ' + literalParagraph(first);
  return {
    markdown: body.join('\n\n'), title, summary, encoding,
    references: [], diagnostics: [],
  };
}
