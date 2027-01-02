// 一次性本地界面原型服务：只做输入暂存、调用共享导入核心与返回结果，不解析文档、不实现写入。
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyImport } from '../../../scripts/import-document/core/apply.ts';
import { applyImportBatch, previewImportBatch } from '../../../scripts/import-document/core/batch.ts';
import { previewImport } from '../../../scripts/import-document/core/preview.ts';
import { seedConflictWorkspace } from './lib/workspace.mjs';

const PROTOTYPE_DIR = fileURLToPath(new URL('.', import.meta.url));
const PUBLIC_DIR = join(PROTOTYPE_DIR, 'public');
// 原型只决定哪些上传文件作为独立来源；真正支持判定的扩展名集合由共享核心给出诊断。
const SOURCE_EXTENSIONS = new Set(['.md', '.markdown', '.txt', '.pdf', '.docx']);
const BODY_LIMIT = 256 * 1024 * 1024;

function parseArgs(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--workspace' || token === '--port') {
      const value = argv[index + 1];
      if (value === undefined) throw new Error(`${token} 需要参数。`);
      options[token.slice(2)] = value;
      index += 1;
    } else {
      throw new Error(`未知参数：${token}`);
    }
  }
  return options;
}

const options = parseArgs(process.argv.slice(2));
let tempRoot = null;
let workspace = options.workspace;
if (!workspace) {
  tempRoot = await mkdtemp(join(tmpdir(), 'local-ui-proof-'));
  workspace = join(tempRoot, 'workspace');
}
await mkdir(workspace, { recursive: true });
await seedConflictWorkspace(workspace);

const inputRoot = await mkdtemp(join(tmpdir(), 'local-ui-proof-inputs-'));
const cleanupPaths = [inputRoot];
if (tempRoot) cleanupPaths.push(tempRoot);

let lastBatch = null;
let lastSourcePaths = [];
const reviewedPlans = new Map();
let closed = false;

async function cleanup() {
  if (closed) return;
  closed = true;
  await Promise.all(cleanupPaths.map((path) => rm(path, { recursive: true, force: true }).catch(() => {})));
}

function send(response, status, body, headers = {}) {
  const payload = Buffer.from(JSON.stringify(body), 'utf8');
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': payload.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  response.end(payload);
}

async function readJson(request) {
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > BODY_LIMIT) throw new Error('请求内容超过原型大小限制。');
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new Error('请求 JSON 无效。');
  }
}

function sanitizeRelativePath(value) {
  if (typeof value !== 'string' || !value.trim()) throw new Error('文件缺少路径。');
  const normalized = value.replace(/\\/g, '/').replace(/^\/+/, '');
  const parts = normalized.split('/');
  if (!parts.length || parts.some((part) => !part || part === '.' || part === '..' ||
      part.includes('\0') || /[<>:"|?*]/.test(part))) {
    throw new Error(`文件路径无效：${value}`);
  }
  return parts.join('/');
}

async function handleSelect(body) {
  if (!Array.isArray(body.files) || !body.files.length) throw new Error('请选择包含原始文件的文件夹。');
  const directory = await mkdtemp(join(inputRoot, 'selection-'));
  cleanupPaths.push(directory);
  const seen = new Set();
  const staged = [];
  for (const item of body.files) {
    const relativePath = sanitizeRelativePath(item?.relativePath);
    if (seen.has(relativePath)) throw new Error(`重复文件：${relativePath}`);
    seen.add(relativePath);
    if (typeof item?.base64 !== 'string') throw new Error(`文件内容无效：${relativePath}`);
    const bytes = Buffer.from(item.base64, 'base64');
    const target = resolve(directory, relativePath);
    if (target !== directory && !target.startsWith(directory + sep)) throw new Error('文件路径越界。');
    await mkdir(join(target, '..'), { recursive: true });
    await writeFile(target, bytes);
    const name = basename(relativePath);
    const role = !name.startsWith('.') && SOURCE_EXTENSIONS.has(extname(name).toLowerCase())
      ? 'source'
      : 'companion';
    staged.push({ relativePath, role, bytes: bytes.length, absolutePath: target });
  }
  const sources = staged.filter(({ role }) => role === 'source')
    .sort((first, second) => first.relativePath.localeCompare(second.relativePath, 'en'));
  if (!sources.length) throw new Error('所选文件夹中没有 Markdown、TXT、PDF 或 DOCX 原始文件。');
  const batch = await previewImportBatch(sources.map(({ absolutePath }) => absolutePath), { workspace });
  lastBatch = batch;
  lastSourcePaths = sources.map(({ absolutePath }) => absolutePath);
  reviewedPlans.clear();
  return {
    batch,
    staged: staged.map(({ relativePath, role, bytes }) => ({ relativePath, role, bytes })),
    session: { inputFiles: staged.length, sourceFiles: sources.length },
  };
}

async function handleRepreview(body) {
  if (!lastBatch) throw new Error('请先生成批次预览。');
  const index = body.index;
  if (!Number.isInteger(index) || index < 0 || index >= lastBatch.entries.length) {
    throw new Error('请指定批次中的文件。');
  }
  const publishAttachments = body.publishAttachments ?? [];
  if (!Array.isArray(publishAttachments) || publishAttachments.some((value) => typeof value !== 'string')) {
    throw new Error('附件批准列表无效。');
  }
  const readOptional = (value, label) => {
    if (value === undefined || value === null || (typeof value === 'string' && !value.trim())) return undefined;
    if (typeof value !== 'string') throw new Error(`${label} 需要字符串。`);
    return value.trim();
  };
  const plan = await previewImport(lastSourcePaths[index], {
    workspace,
    publishAttachments,
    id: readOptional(body.id, '知识点 ID'),
    slug: readOptional(body.slug, '规范地址'),
    overwrite: body.overwrite === true,
  });
  reviewedPlans.set(plan.integrity, plan);
  return { plan };
}

async function handleApplyBatch(body) {
  if (!lastBatch) throw new Error('请先生成批次预览。');
  if (!body.batch || JSON.stringify(body.batch) !== JSON.stringify(lastBatch)) {
    throw new Error('批次预览已改变，请重新选择文件生成预览。');
  }
  const result = await applyImportBatch(lastBatch, body.decisions, { workspace });
  return { result };
}

async function handleApplyPlan(body) {
  const plan = body.plan;
  if (!plan || typeof body.confirm !== 'string') throw new Error('请提供已重新预览的计划与确认标识。');
  if (body.confirm !== plan.integrity || !reviewedPlans.has(body.confirm)) {
    throw new Error('确认标识不匹配，请重新预览该文件。');
  }
  const reviewed = reviewedPlans.get(body.confirm);
  if (JSON.stringify(reviewed) !== JSON.stringify(plan)) {
    throw new Error('计划已改变，请重新预览该文件。');
  }
  const result = await applyImport(reviewed, { workspace, confirm: body.confirm });
  reviewedPlans.delete(body.confirm);
  return { result };
}

const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (request.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      const html = await readFile(join(PUBLIC_DIR, 'index.html'));
      response.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'",
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      response.end(html);
      return;
    }
    if (request.method === 'GET' && (url.pathname === '/app.js' || url.pathname === '/styles.css')) {
      const name = url.pathname.slice(1);
      const content = await readFile(join(PUBLIC_DIR, name));
      response.writeHead(200, {
        'Content-Type': name.endsWith('.js') ? 'text/javascript; charset=utf-8' : 'text/css; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      response.end(content);
      return;
    }
    if (request.method === 'GET' && url.pathname === '/api/health') {
      send(response, 200, { ok: true, sharedCore: true, seededConflict: 'src/content/points/conflict-demo.md' });
      return;
    }
    if (request.method === 'POST' && url.pathname === '/api/select') {
      send(response, 200, await handleSelect(await readJson(request)));
      return;
    }
    if (request.method === 'POST' && url.pathname === '/api/repreview') {
      send(response, 200, await handleRepreview(await readJson(request)));
      return;
    }
    if (request.method === 'POST' && url.pathname === '/api/apply-batch') {
      send(response, 200, await handleApplyBatch(await readJson(request)));
      return;
    }
    if (request.method === 'POST' && url.pathname === '/api/apply-plan') {
      send(response, 200, await handleApplyPlan(await readJson(request)));
      return;
    }
    send(response, 404, { error: '未找到该本地原型路径。' });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    send(response, 400, { error: message });
  }
});

server.on('clientError', (_error, socket) => {
  socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
});

const host = '127.0.0.1';
const port = Number.parseInt(options.port ?? '0', 10);
if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('端口无效。');

await new Promise((resolvePromise, rejectPromise) => {
  server.once('error', rejectPromise);
  server.listen(port, host, resolvePromise);
});
const address = server.address();
const origin = `http://${host}:${address.port}`;
console.log(`PROTOTYPE_READY ${origin}`);
console.log(`PROTOTYPE_WORKSPACE ${workspace}`);

let shuttingDown = false;
async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  await new Promise((resolvePromise) => server.close(resolvePromise));
  await cleanup();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
