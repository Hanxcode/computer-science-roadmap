import { once } from 'node:events';
import { readFile, realpath } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { sep } from 'node:path';
import { parseArgs } from 'node:util';
import { applyImportBatch, type ImportBatch } from '../core/batch.ts';
import { IMPORT_LIMITS, ImportLimitError } from '../limits.ts';
import { previewSelection } from './preview.ts';

const assets = new Map([
  ['/', { file: 'index.html', type: 'text/html' }],
  ['/app.js', { file: 'app.js', type: 'text/javascript' }],
  ['/styles.css', { file: 'styles.css', type: 'text/css' }],
]);

// Allow a full batch, its companion files, and multipart headers. The core
// diagnoses individual oversized files so the rest can still be confirmed.
const uploadBudget = IMPORT_LIMITS.maxAttachmentTotalBytes +
  IMPORT_LIMITS.maxFileBytes * (IMPORT_LIMITS.maxBatchFiles + 1);

async function body(request: IncomingMessage, budget: number) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > budget) {
      request.resume();
      throw new Error('请求过大，请减少所选文件后重试。');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function json(response: ServerResponse, status: number, value: unknown) {
  const payload = JSON.stringify(value);
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(payload);
}

function failure(error: unknown, workspace: string, applying: boolean) {
  if (error instanceof AggregateError) {
    return {
      error: '应用批次失败。',
      recovery: '回滚未完成。' + error.message.replace(workspace + sep, ''),
    };
  }
  const message = error instanceof Error && !(error instanceof SyntaxError) &&
    !(error instanceof TypeError) && !('path' in error)
    ? error.message.replaceAll(workspace + sep, '')
    : applying ? '工作区读写失败，请检查目录权限和可用空间。' : '请检查文件及请求格式后重试。';
  return {
    error: message,
    code: error instanceof ImportLimitError ? error.code : undefined,
    recovery: applying ? '本次写入已回滚或尚未开始，工作区未留下本次导入的更改。请重新预览。' : undefined,
  };
}

export async function startImportServer(workspace = process.cwd()) {
  const root = await realpath(workspace);
  let current: ImportBatch | undefined;
  let busy = false;
  const server = createServer(async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Content-Security-Policy',
      "default-src 'self'; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    const { url, method, headers } = request;
    const checkOrigin = method === 'POST' || headers.origin !== undefined;
    if (headers.host !== host || (checkOrigin && headers.origin !== origin)) {
      return json(response, 403, { error: '请从当前本地导入界面发起请求。' });
    }
    if (method === 'GET' && url === '/api/limits') {
      return json(response, 200, { ...IMPORT_LIMITS, maxUploadBytes: uploadBudget });
    }
    const asset = method === 'GET' && url && assets.get(url);
    if (asset) {
      try {
        const bytes = await readFile(new URL('./public/' + asset.file, import.meta.url));
        response.writeHead(200, { 'Content-Type': asset.type + '; charset=utf-8' });
        response.end(bytes);
      } catch {
        json(response, 500, { error: '无法读取本地界面文件。' });
      }
      return;
    }
    if (method !== 'POST' || (url !== '/api/preview' && url !== '/api/apply')) {
      return json(response, 404, { error: '找不到请求的内容。' });
    }
    if (busy) return json(response, 409, { error: '正在处理另一批次，请稍后重新预览。' });
    busy = true;
    let applying = false;
    try {
      const type = headers['content-type'] ?? '';
      if (url === '/api/preview') {
        current = undefined;
        if (!/^multipart\/form-data;/i.test(type)) throw new Error('请选择要预览的文件。');
        const upload = new Response(await body(request, uploadBudget), { headers: { 'content-type': type } });
        const { batch, review } = await previewSelection(await upload.formData(), root);
        current = batch;
        return json(response, 200, review);
      }
      if (!/^application\/json(?:;|$)/i.test(type)) throw new Error('批次确认格式无效。');
      const input = JSON.parse((await body(request, IMPORT_LIMITS.maxFileBytes)).toString('utf8'));
      if (!current || current.integrity !== input?.integrity) {
        return json(response, 409, { error: '批次已过期，请重新预览。' });
      }
      const batch = current;
      current = undefined;
      applying = true;
      const result = await applyImportBatch(batch, input.decisions, { workspace: root });
      if (result.warnings) result.warnings = result.warnings.map((warning) => warning.replace(root + sep, ''));
      json(response, 200, result);
    } catch (error) {
      json(response, 400, failure(error, root, applying));
    } finally {
      busy = false;
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('无法启动本地导入界面。');
  const host = '127.0.0.1:' + address.port;
  const origin = 'http://' + host;
  return {
    url: origin + '/',
    close: () => new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    }),
  };
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { workspace: { type: 'string' } } });
  const server = await startImportServer(values.workspace);
  console.log('请在浏览器中打开 ' + server.url + ' ，按 Ctrl+C 退出。');
}
