import { createHash } from 'node:crypto';

export function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

export function median(values) {
  const sorted = [...values].sort((left, right) => left - right);
  if (sorted.length === 0) return 0;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}

export function mimeTypeForName(name) {
  const extension = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
  return {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    bmp: 'image/bmp',
    webp: 'image/webp',
    svg: 'image/svg+xml',
    emf: 'image/x-emf',
    wmf: 'image/x-wmf',
    txt: 'text/plain',
    bin: 'application/octet-stream',
  }[extension] ?? 'application/octet-stream';
}

export function pngDimensions(bytes) {
  if (bytes.byteLength < 24) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (!signature.every((value, index) => bytes[index] === value)) return null;
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

export function imageProfile(bytes, name) {
  const dimensions = pngDimensions(bytes);
  return {
    name,
    mimeType: mimeTypeForName(name),
    byteLength: bytes.byteLength,
    sha256: sha256(bytes),
    width: dimensions?.width ?? null,
    height: dimensions?.height ?? null,
  };
}

export function emptyStructure() {
  return {
    headings: [],
    lists: [],
    tables: [],
    images: [],
    links: [],
    formatting: { bold: [], italic: [], underline: [], strikethrough: [] },
    textBoxes: [],
    attachments: [],
  };
}
