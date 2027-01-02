import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import pdf2md from '@opendocsg/pdf2md';
import { extractAttachments, runFixtureSet } from '../lib/shared.mjs';

function structureFromMarkdown(markdown, attachments) {
  const headings = [...markdown.matchAll(/^(#{1,6})(?:[ \t]+(.*))?$/gm)].map((match) => ({
    level: match[1].length,
    text: match[2]?.trim() ?? '',
  }));
  const lists = markdown
    .split(/\r?\n/)
    .filter((line) => /^\s*(?:[-*+]|\d+\.)\s+/.test(line))
    .map((line) => ({
      ordered: /^\s*\d+\.\s+/.test(line),
      text: line.replace(/^\s*(?:[-*+]|\d+\.)\s+/, ''),
    }));
  const links = [...markdown.matchAll(/(?<!!)\[([^\]]+)\]\(([^)]+)\)/g)].map((match) => ({
    text: match[1],
    url: match[2],
  }));
  const images = [...markdown.matchAll(/!\[([^\]]*)\]\(([^)]+)\)/g)].map((match) => ({
    alt: match[1],
    reference: match[2],
  }));
  const tableRows = markdown
    .split(/\r?\n/)
    .filter((line) => line.includes('|'))
    .map((line) =>
      line
        .trim()
        .replace(/^\||\|$/g, '')
        .split('|')
        .map((cell) => cell.trim()),
    );
  const tables =
    tableRows.length > 0
      ? [{ page: 1, index: 0, rows: tableRows }]
      : [];
  return { headings, lists, tables, images, links, attachments };
}

async function extractDocument(file) {
  const bytes = await readFile(file);
  let attachmentsPromise = Promise.resolve([]);
  const markdown = await pdf2md(new Uint8Array(bytes), {
    documentParsed: (document) => {
      attachmentsPromise = extractAttachments(document);
    },
  });
  const attachments = await attachmentsPromise;
  return {
    source: basename(file),
    pages: Math.max(1, markdown.split('<!-- PAGE_BREAK -->').length),
    text: markdown,
    markdown,
    ocrAttempted: false,
    limitations: [
      'Markdown 输出不保留列表、表格、图片、链接目标或附件引用；嵌入附件只能通过 documentParsed 底层回调提取',
      '启发式标题分级会把普通段落和列表误判为标题',
    ],
    structure: structureFromMarkdown(markdown, attachments),
  };
}

export async function runPdf2md(fixtures) {
  return runFixtureSet(fixtures, '@opendocsg/pdf2md', extractDocument);
}
