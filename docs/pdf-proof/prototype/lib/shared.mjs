import { createHash } from 'node:crypto';

export function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

export async function extractAttachments(document) {
  const attachments = (await document.getAttachments()) ?? new Map();
  const results = [];
  for (const [id, metadata] of attachments) {
    const content = await document.getAttachmentContent(id);
    if (!content) continue;
    results.push({
      name: metadata.filename || metadata.rawFilename || id,
      description: metadata.description ?? '',
      byteLength: content.byteLength,
      sha256: sha256(content),
    });
  }
  return results;
}

export function median(values) {
  const sorted = [...values].sort((left, right) => left - right);
  if (sorted.length === 0) return 0;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}
