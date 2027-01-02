export const IMPORT_LIMITS = Object.freeze({
  maxFileBytes: 1024 * 1024,
  maxBatchFiles: 10,
  maxAttachmentTotalBytes: 64 * 1024 * 1024,
  maxDocxExpandedBytes: 4 * 1024 * 1024,
});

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
