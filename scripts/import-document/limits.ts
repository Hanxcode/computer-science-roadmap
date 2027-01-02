export const IMPORT_LIMITS = Object.freeze({
  maxFileBytes: 1024 * 1024,
  maxBatchFiles: 10,
  maxAttachmentTotalBytes: 64 * 1024 * 1024,
  maxDocxExpandedBytes: 4 * 1024 * 1024,
});

// Reserve one file's worth of space for multipart headers on a full UI upload.
export const MAX_UPLOAD_BYTES = IMPORT_LIMITS.maxAttachmentTotalBytes +
  IMPORT_LIMITS.maxFileBytes * (IMPORT_LIMITS.maxBatchFiles + 1);

export type ImportLimitCode =
  | 'SOURCE_TOO_LARGE'
  | 'ATTACHMENT_TOO_LARGE'
  | 'ATTACHMENT_TOTAL_TOO_LARGE'
  | 'DOCX_EXPANDED_TOO_LARGE'
  | 'BATCH_TOO_LARGE';

export class ImportLimitError extends Error {
  readonly code: ImportLimitCode;
  readonly limit: number;
  readonly actual: number;

  constructor(code: ImportLimitCode, message: string, limit: number, actual: number) {
    super(message);
    this.name = 'ImportLimitError';
    this.code = code;
    this.limit = limit;
    this.actual = actual;
  }
}
