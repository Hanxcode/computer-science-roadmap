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

export async function runFixtureSet(fixtures, candidate, extractDocument) {
  const documents = {};
  for (const [id, file] of Object.entries(fixtures)) {
    documents[id] = await extractDocument(file);
  }
  return { candidate, documents };
}
