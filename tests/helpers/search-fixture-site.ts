import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { BASE_PATH } from '../../site.config.mjs';
import type { ValidatedContent } from '../../src/lib/content-integrity.ts';
import { searchCorpusPointBodies } from '../fixtures/search-corpus-fixture.ts';

const execFileAsync = promisify(execFile);
const PROJECT_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const FIXTURE_PARENT = join(PROJECT_ROOT, '.astro');
const CONTENT_COLLECTIONS = [
  'paths',
  'stages',
  'modules',
  'points',
  'placements',
  'resources',
] as const;

interface FixtureSite {
  baseUrl: string;
  close(): Promise<void>;
}

function assertInsideFixtureParent(directory: string): void {
  const allowedParent = `${resolve(FIXTURE_PARENT)}${sep}`;
  const resolvedDirectory = resolve(directory);
  if (!resolvedDirectory.startsWith(allowedParent)) {
    throw new Error(`Refusing to clean a fixture directory outside ${FIXTURE_PARENT}.`);
  }
}

async function writeJsonFiles<T>(
  directory: string,
  entries: readonly T[],
  fileName: (entry: T, index: number) => string,
): Promise<void> {
  for (const [index, entry] of entries.entries()) {
    await writeFile(join(directory, fileName(entry, index)), JSON.stringify(entry, null, 2));
  }
}

function frontMatter(data: object): string {
  return Object.entries(data)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => `${key}: ${JSON.stringify(value)}`)
    .join('\n');
}

async function writeContent(
  sourceDirectory: string,
  content: ValidatedContent,
  pointBodies: ReadonlyMap<string, string>,
): Promise<void> {
  for (const collection of CONTENT_COLLECTIONS) {
    const directory = join(sourceDirectory, collection);
    await rm(directory, { recursive: true, force: true });
    await mkdir(directory, { recursive: true });
  }

  await writeJsonFiles(
    join(sourceDirectory, 'paths'),
    content.paths,
    (path) => `${path.slug}.json`,
  );
  await writeJsonFiles(
    join(sourceDirectory, 'stages'),
    content.stages,
    (stage) => `${stage.slug}.json`,
  );
  await writeJsonFiles(
    join(sourceDirectory, 'modules'),
    content.modules,
    (module) => `${module.slug}.json`,
  );
  await writeJsonFiles(
    join(sourceDirectory, 'placements'),
    content.placements,
    (_placement, index) => `placement-${index + 1}.json`,
  );
  await writeJsonFiles(
    join(sourceDirectory, 'resources'),
    content.resources,
    (resource) => `${resource.id.slice('resource:'.length)}.json`,
  );

  for (const point of content.points) {
    const body = pointBodies.get(point.id) ?? point.summary;
    await writeFile(
      join(sourceDirectory, 'points', `${point.slug}.md`),
      `---\n${frontMatter(point)}\n---\n\n${body}\n`,
    );
  }
}

function contentType(filePath: string): string {
  if (filePath.includes(`${sep}wasm.`)) return 'application/wasm';
  switch (extname(filePath)) {
    case '.css':
      return 'text/css; charset=utf-8';
    case '.html':
      return 'text/html; charset=utf-8';
    case '.js':
      return 'text/javascript; charset=utf-8';
    case '.json':
      return 'application/json; charset=utf-8';
    case '.png':
      return 'image/png';
    case '.svg':
      return 'image/svg+xml';
    case '.wasm':
      return 'application/wasm';
    default:
      return 'application/octet-stream';
  }
}

export async function createSearchFixtureSite(
  content: ValidatedContent,
  pointBodies: ReadonlyMap<string, string>,
): Promise<FixtureSite> {
  return createFixtureSite((workspace) =>
    writeContent(join(workspace, 'src', 'content'), content, pointBodies),
  );
}

export async function withSearchFixtureSite(
  content: ValidatedContent,
  visit: (site: FixtureSite) => Promise<void>,
  pointBodies = searchCorpusPointBodies,
): Promise<void> {
  const site = await createSearchFixtureSite(content, pointBodies);
  try {
    await visit(site);
  } finally {
    await site.close();
  }
}

export async function createFixtureSite(
  prepareWorkspace: (workspace: string) => Promise<void>,
): Promise<FixtureSite> {
  await mkdir(FIXTURE_PARENT, { recursive: true });
  const fixtureRoot = await mkdtemp(join(FIXTURE_PARENT, 'fixture-site-'));
  assertInsideFixtureParent(fixtureRoot);

  let closeServer: (() => Promise<void>) | null = null;
  try {
    for (const entry of [
      'src',
      'scripts',
      'astro.config.mjs',
      'site.config.mjs',
      'package.json',
      'tsconfig.json',
    ]) {
      await cp(join(PROJECT_ROOT, entry), join(fixtureRoot, entry), { recursive: true });
    }
    await prepareWorkspace(fixtureRoot);

    const environment = { ...process.env, ASTRO_TELEMETRY_DISABLED: '1' };
    const commandOptions = {
      cwd: fixtureRoot,
      env: environment,
      maxBuffer: 10 * 1024 * 1024,
      windowsHide: true,
    };
    const astroBin = join(PROJECT_ROOT, 'node_modules', 'astro', 'bin', 'astro.mjs');
    await execFileAsync(process.execPath, [astroBin, 'build'], commandOptions);
    await execFileAsync(
      process.execPath,
      [join(fixtureRoot, 'scripts', 'build-search-index.mjs')],
      commandOptions,
    );

    const distRoot = resolve(fixtureRoot, 'dist');
    const server = createServer(async (request, response) => {
      try {
        const pathname = decodeURIComponent(
          new URL(request.url ?? '/', 'http://127.0.0.1').pathname,
        );
        if (!pathname.startsWith(`${BASE_PATH}/`)) {
          response.writeHead(404).end();
          return;
        }

        let relativePath = pathname.slice(BASE_PATH.length).replace(/^\/+/, '');
        if (!relativePath || relativePath.endsWith('/')) relativePath += 'index.html';
        const filePath = resolve(distRoot, relativePath);
        if (filePath !== distRoot && !filePath.startsWith(`${distRoot}${sep}`)) {
          response.writeHead(404).end();
          return;
        }

        const body = await readFile(filePath);
        response.writeHead(200, { 'content-type': contentType(filePath) }).end(body);
      } catch {
        response.writeHead(404).end();
      }
    });
    await new Promise<void>((resolveListen, rejectListen) => {
      server.once('error', rejectListen);
      server.listen(0, '127.0.0.1', resolveListen);
    });
    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error('Unable to determine the fixture site server address.');
    }

    closeServer = async () => {
      await new Promise<void>((resolveClose, rejectClose) => {
        server.close((error) => (error ? rejectClose(error) : resolveClose()));
        server.closeAllConnections();
      });
    };

    return {
      baseUrl: `http://127.0.0.1:${address.port}${BASE_PATH}/`,
      async close() {
        try {
          await closeServer?.();
        } finally {
          closeServer = null;
          assertInsideFixtureParent(fixtureRoot);
          await rm(fixtureRoot, { recursive: true, force: true });
        }
      },
    };
  } catch (error) {
    await closeServer?.();
    assertInsideFixtureParent(fixtureRoot);
    await rm(fixtureRoot, { recursive: true, force: true });
    throw error;
  }
}
