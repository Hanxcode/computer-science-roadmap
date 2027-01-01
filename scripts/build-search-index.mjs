import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as pagefind from 'pagefind';

import { BASE_PATH } from '../site.config.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const CORPUS_PATH = join(ROOT, 'dist', 'search-corpus.json');
const OUTPUT_PATH = join(ROOT, 'dist', 'pagefind');
const BASE = `${BASE_PATH}/`;

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function relativeUrl(url, recordId) {
  if (typeof url !== 'string' || !url.startsWith(BASE)) {
    throw new Error(`${recordId}: search result URL must start with ${BASE}`);
  }
  return url.slice(BASE.length);
}

function recordHtml(record) {
  const parts = [
    `<html lang="zh-CN"><head><title>${escapeHtml(record.title)}</title></head><body>`,
    `<main data-pagefind-body data-pagefind-filter="type:${escapeHtml(record.type)}">`,
    `<h1 data-pagefind-weight="10" data-pagefind-meta="title">${escapeHtml(record.title)}</h1>`,
    `<p data-pagefind-weight="4">${escapeHtml(record.summary)}</p>`,
  ];
  for (const pathKind of record.pathKinds) {
    parts.push(`<span data-pagefind-filter="path_kind:${escapeHtml(pathKind)}"></span>`);
  }
  if (record.difficulty) {
    parts.push(`<span data-pagefind-filter="difficulty:${escapeHtml(record.difficulty)}"></span>`);
  }
  if (record.tags.length > 0) {
    parts.push(`<p data-pagefind-weight="3">${escapeHtml(record.tags.join(' '))}</p>`);
  }
  if (record.resourceType) {
    parts.push(`<p data-pagefind-weight="3">${escapeHtml(record.resourceType)}</p>`);
  }
  if (record.body && record.body !== record.summary) {
    parts.push(`<p data-pagefind-weight="1">${escapeHtml(record.body)}</p>`);
  }
  parts.push('</main></body></html>');
  return parts.join('');
}

let records;
try {
  records = JSON.parse(await readFile(CORPUS_PATH, 'utf8'));
} finally {
  await rm(CORPUS_PATH, { force: true });
}

if (!Array.isArray(records) || records.length === 0) {
  throw new Error('Build-time search corpus is empty.');
}

await rm(OUTPUT_PATH, { recursive: true, force: true });
const creation = await pagefind.createIndex({
  forceLanguage: 'zh',
  includeCharacters: '+._',
});
if (creation.errors.length > 0 || !creation.index) {
  await pagefind.close();
  throw new Error(`Unable to create Pagefind index: ${creation.errors.join('\n')}`);
}

try {
  for (const record of records) {
    const url = relativeUrl(record.url, record.id);
    const { errors } = await creation.index.addHTMLFile({
      url,
      content: recordHtml(record),
    });
    if (errors.length > 0) {
      throw new Error(`${record.id}: ${errors.join('\n')}`);
    }
  }

  const { errors: writeErrors } = await creation.index.writeFiles({ outputPath: OUTPUT_PATH });
  if (writeErrors.length > 0) {
    throw new Error(`Unable to write Pagefind index: ${writeErrors.join('\n')}`);
  }
  console.log(`Built Pagefind search index for ${records.length} published entities.`);
} finally {
  await pagefind.close();
}
