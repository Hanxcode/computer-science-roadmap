// 一次性验证原型的重复执行入口：构建生产站点、生成候选索引、在子路径浏览器中查询并留存证据。
// 仅使用本地临时副本，不修改生产 dist/，不向生产站点引入搜索库。
import { createReadStream, existsSync, statSync } from 'node:fs';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { chromium } from '@playwright/test';

import { buildCandidates } from './build-candidates.mjs';
import { BASE_PATH } from '../../../site.config.mjs';

const PROTOTYPE_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const EVIDENCE = join(PROTOTYPE_DIR, 'evidence');
const CANDIDATES = ['pagefind-plain', 'pagefind-entities', 'minisearch', 'fuse'];

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.pf_fragment': 'application/octet-stream',
  '.pf_index': 'application/octet-stream',
  '.pf_meta': 'application/octet-stream',
  '.pagefind': 'application/wasm',
};

async function listFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await listFiles(full)));
    else files.push(full);
  }
  return files;
}

function isPagefindRuntime(relativePath) {
  return (
    !relativePath.includes('pagefind-ui') &&
    !relativePath.includes('pagefind-component-ui') &&
    !relativePath.includes('pagefind-modular-ui') &&
    !relativePath.includes('pagefind-highlight')
  );
}

async function measureCandidate(proofDir, key) {
  const dir = join(proofDir, key);
  const files = await listFiles(dir);
  let totalBytes = 0;
  let browserBytes = 0;
  let browserGzipBytes = 0;

  for (const file of files) {
    const bytes = statSync(file).size;
    totalBytes += bytes;
    const rel = relative(dir, file).replace(/\\/g, '/');
    if (key.startsWith('pagefind-') && !isPagefindRuntime(rel)) continue;
    browserBytes += bytes;
    browserGzipBytes += gzipSync(await readFile(file)).length;
  }

  return { totalBytes, browserBytes, browserGzipBytes, fileCount: files.length };
}

async function startStaticServer(siteDir) {
  const server = createServer((request, response) => {
    const pathname = decodeURIComponent((request.url ?? '/').split('?')[0]);
    if (!pathname.startsWith(`${BASE_PATH}/`)) {
      response.writeHead(404).end('Outside base path');
      return;
    }

    const relativePath = pathname.slice(BASE_PATH.length);
    const candidatePath = join(siteDir, relativePath);
    if (!candidatePath.startsWith(siteDir) || !existsSync(candidatePath)) {
      response.writeHead(404).end('Not found');
      return;
    }

    const target = statSync(candidatePath).isDirectory()
      ? join(candidatePath, 'index.html')
      : candidatePath;
    if (!existsSync(target)) {
      response.writeHead(404).end('Not found');
      return;
    }

    response.writeHead(200, {
      'Content-Type': MIME[extname(target)] ?? 'application/octet-stream',
    });
    createReadStream(target).pipe(response);
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, origin: `http://127.0.0.1:${server.address().port}` };
}

function rankOf(hits, entityId) {
  const index = hits.findIndex((hit) => hit.id === entityId);
  return index < 0 ? null : index + 1;
}

const COMPARABLE_CANDIDATES = ['pagefind-entities', 'minisearch', 'fuse'];

function assertEvidence(runs, candidate) {
  const failures = [];
  const byQuery = new Map(runs.map((run) => [run.query, run.hits]));

  const types = new Set(runs.flatMap((run) => run.hits.map((hit) => hit.type)));
  for (const required of ['学习路径', '学习阶段', '知识模块', '知识点', '学习资源']) {
    if (!types.has(required)) failures.push(`${candidate} missed entity type: ${required}`);
  }

  const mysqlHits = byQuery.get('MySQL 索引') ?? [];
  if (!mysqlHits[0]?.title.includes('MySQL') || !mysqlHits[0]?.title.includes('索引')) {
    failures.push(`${candidate}: "MySQL 索引" should rank a title match first`);
  }
  const sqlBasicsRank = rankOf(mysqlHits, 'point:sql-basics');
  const mysqlPointRank = rankOf(mysqlHits, 'point:mysql-indexes');
  if (sqlBasicsRank !== null && mysqlPointRank !== null && sqlBasicsRank <= mysqlPointRank) {
    failures.push(`${candidate}: body-only point:sql-basics should rank below title match`);
  }

  const concurrencyHits = byQuery.get('Java 并发') ?? [];
  if (!concurrencyHits[0]?.title.includes('Java') || !concurrencyHits[0]?.title.includes('并发')) {
    failures.push(`${candidate}: "Java 并发" should rank a title match first`);
  }
  const collectionsRank = rankOf(concurrencyHits, 'point:collections-generics');
  const javaConcurrencyRank = rankOf(concurrencyHits, 'point:java-concurrency');
  if (collectionsRank !== null && javaConcurrencyRank !== null && collectionsRank <= javaConcurrencyRank) {
    failures.push(`${candidate}: body-only point:collections-generics should rank below title match`);
  }

  const bodySnippet = (byQuery.get('联合索引') ?? []).find((hit) => hit.id === 'point:mysql-indexes');
  if (!bodySnippet?.snippet.includes('联合索引')) {
    failures.push(`${candidate}: body query "联合索引" should return a matching snippet`);
  }

  const resourceHits = byQuery.get('廖雪峰') ?? [];
  if (!resourceHits.some((hit) => hit.id === 'resource:liaoxuefeng-java' && hit.type === '学习资源')) {
    failures.push(`${candidate}: Chinese resource query "廖雪峰" should find resource:liaoxuefeng-java`);
  }

  return failures;
}

async function main() {
  if (!existsSync(join(ROOT, 'dist/index.html'))) {
    throw new Error('Production dist/ is missing; run npm run build first.');
  }

  const { corpus, proof } = await buildCandidates();
  const sizes = {};
  for (const key of CANDIDATES) {
    sizes[key] = await measureCandidate(proof, key);
  }
  await writeFile(
    join(proof, 'manifest.json'),
    JSON.stringify({ base: `${BASE_PATH}/`, queries: [], candidates: sizes }, null, 2),
    'utf8',
  );

  const { server, origin } = await startStaticServer(proof.split('__search-proof')[0]);
  const browser = await chromium.launch();
  let evidence;

  try {
    const page = await browser.newPage();
    await page.goto(`${origin}${BASE_PATH}/__search-proof/index.html`);
    await page.waitForFunction(() => window.__searchProofReady === true);

    const queries = await page.evaluate(() => window.__searchProof.QUERIES);
    const runs = [];
    const linkMap = new Map();

    for (const candidate of CANDIDATES) {
      for (const query of queries) {
        const hits = await page.evaluate(
          async ({ candidateName, queryText }) =>
            window.__searchProof.adapters[candidateName].search(queryText),
          { candidateName: candidate, queryText: query },
        );
        runs.push({ candidate, query, hits });
        for (const hit of hits) {
          linkMap.set(hit.url, { url: hit.url, ok: false });
        }
      }
    }

    // 通过浏览器在 /computer-science-roadmap/ 子路径下校验所有结果链接和模块锚点。
    const linkChecks = await page.evaluate(async (urls) => {
      return Promise.all(
        urls.map(async (url) => {
          const [path, fragment] = url.split('#');
          try {
            const response = await fetch(path);
            if (!response.ok) return { url, ok: false, reason: `HTTP ${response.status}` };
            if (fragment) {
              const html = await response.text();
              if (!html.includes(`id="${fragment}"`)) {
                return { url, ok: false, reason: `missing #${fragment}` };
              }
            }
            return { url, ok: true, reason: '' };
          } catch (error) {
            return { url, ok: false, reason: String(error) };
          }
        }),
      );
    }, [...linkMap.keys()]);

    const counts = {};
    for (const record of corpus) counts[record.typeKey] = (counts[record.typeKey] ?? 0) + 1;

    const failures = [];
    for (const check of linkChecks) {
      if (!check.ok) failures.push(`Invalid result link: ${check.url} (${check.reason})`);
      if (!check.url.startsWith(`${BASE_PATH}/`)) {
        failures.push(`Result link outside base path: ${check.url}`);
      }
    }
    for (const candidate of COMPARABLE_CANDIDATES) {
      failures.push(
        ...assertEvidence(
          runs.filter((run) => run.candidate === candidate),
          candidate,
        ),
      );
    }

    evidence = {
      base: `${BASE_PATH}/`,
      corpusCount: corpus.length,
      corpusCounts: counts,
      queries,
      sizes,
      runs,
      linkChecks,
      failures,
    };

    await mkdir(EVIDENCE, { recursive: true });
    await writeFile(join(EVIDENCE, 'results.json'), `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }

  console.log(`Corpus: ${evidence.corpusCount} entities (${JSON.stringify(evidence.corpusCounts)})`);
  console.log(`Verified ${evidence.linkChecks.length} distinct result links under ${BASE_PATH}/`);
  for (const [key, size] of Object.entries(evidence.sizes)) {
    console.log(
      `${key}: total=${size.totalBytes}B browser=${size.browserBytes}B gzip=${size.browserGzipBytes}B`,
    );
  }
  if (evidence.failures.length > 0) {
    console.error('Prototype evidence assertions failed:');
    for (const failure of evidence.failures) console.error(`- ${failure}`);
    process.exitCode = 1;
  } else {
    console.log('All prototype evidence assertions passed.');
  }
}

await main();
