import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { PDFParse } from 'pdf-parse';
import { runFixtureSet, sha256 } from '../lib/shared.mjs';

async function extractDocument(file) {
  const bytes = await readFile(file);
  const parser = new PDFParse({ data: bytes });
  try {
    const text = await parser.getText();
    const tables = await parser.getTable();
    const images = await parser.getImage({ imageDataUrl: false });
    const info = await parser.getInfo({ parsePageInfo: true });
    return {
      source: basename(file),
      pages: text.total,
      text: text.text,
      markdown: null,
      ocrAttempted: false,
      limitations: ['未暴露嵌入文件附件提取 API'],
      structure: {
        headings: [],
        lists: [],
        tables: tables.pages.flatMap((page) =>
          page.tables.map((rows, index) => ({ page: page.num, index, rows })),
        ),
        images: images.pages.flatMap((page) =>
          page.images.map((image) => ({
            page: page.pageNumber,
            name: image.name,
            width: image.width,
            height: image.height,
            kind: image.kind,
            byteLength: image.data.byteLength,
            sha256: sha256(image.data),
          })),
        ),
        links: info.pages.flatMap((page) =>
          page.links.map((link) => ({ page: page.pageNumber, text: link.text, url: link.url })),
        ),
        attachments: [],
      },
    };
  } finally {
    await parser.destroy();
  }
}

export async function runPdfParse(fixtures) {
  return runFixtureSet(fixtures, 'pdf-parse', extractDocument);
}
