import { spawn } from 'node:child_process';
import { once } from 'node:events';
import process from 'node:process';
import { check } from 'linkinator';
import { BASE_PATH } from '../site.config.mjs';

const host = '127.0.0.1';
const port = 4322;
const origin = `http://${host}:${port}`;
const baseUrl = `${origin}${BASE_PATH}/`;
const previewEntry = 'node_modules/astro/bin/astro.mjs';

let previewOutput = '';
const preview = spawn(
  process.execPath,
  [previewEntry, 'preview', '--host', host, '--port', String(port)],
  {
    env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  },
);

preview.stdout.on('data', (chunk) => {
  previewOutput += chunk;
});
preview.stderr.on('data', (chunk) => {
  previewOutput += chunk;
});

const delay = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

function getOrigin(link) {
  try {
    return new URL(link).origin;
  } catch {
    return null;
  }
}

async function waitForPreview() {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (preview.exitCode !== null) {
      throw new Error(`Astro preview exited early.\n${previewOutput}`);
    }

    try {
      const response = await fetch(baseUrl);
      if (response.ok) {
        return;
      }
    } catch {
      // The preview server is still starting.
    }

    await delay(500);
  }

  throw new Error(`Timed out waiting for ${baseUrl}.\n${previewOutput}`);
}

async function stopPreview() {
  if (preview.exitCode !== null) {
    return;
  }

  preview.kill();
  await Promise.race([once(preview, 'exit'), delay(5_000)]);
}

try {
  await waitForPreview();

  const result = await check({
    path: baseUrl,
    recurse: true,
    checkFragments: true,
    checkCss: true,
    timeout: 10_000,
    linksToSkip: async (link) => getOrigin(link) !== origin,
  });

  const internalLinks = result.links.filter((link) => getOrigin(link.url) === origin);
  const brokenLinks = internalLinks.filter((link) => link.state === 'BROKEN');
  const outsideBasePath = internalLinks.filter((link) => !link.url.startsWith(baseUrl));

  if (!result.passed || brokenLinks.length > 0 || outsideBasePath.length > 0) {
    for (const link of brokenLinks) {
      console.error(`Broken link: ${link.url} (found on ${link.parent ?? 'unknown page'})`);
    }
    for (const link of outsideBasePath) {
      console.error(`Link outside ${baseUrl}: ${link.url} (found on ${link.parent ?? 'unknown page'})`);
    }
    process.exitCode = 1;
  } else {
    console.log(`Checked ${internalLinks.length} internal links under ${baseUrl}`);
  }
} finally {
  await stopPreview();
}
