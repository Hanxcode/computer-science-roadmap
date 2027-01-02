// 工单 20 一次性可复现验证：比较轻量本地 Web UI 与桌面封装在同一共享导入核心、同一组合成样例上的表现。
// 仅使用隔离临时工作区；确认写入只发生在临时目录；原型依赖安装在本地隔离目录，不影响根项目 verify。
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { cpus, release, tmpdir, totalmem } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { _electron, chromium } from '@playwright/test';
import { readWorkspace } from '../../../scripts/import-document/core/workspace.ts';
import { validateContent } from '../../../src/lib/content-integrity.ts';
import serverProcess from './lib/server-process.cjs';
import { seedConflictWorkspace, SEEDED_CONFLICT_TARGET } from './lib/workspace.mjs';

const { startPrototypeServer } = serverProcess;

const PROTOTYPE_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const FIXTURES_DIR = join(PROTOTYPE_DIR, '..', 'fixtures');
const SELECTION_DIR = join(FIXTURES_DIR, 'selection');
const MANIFEST_PATH = join(FIXTURES_DIR, 'manifest.json');
const EVIDENCE_DIR = join(PROTOTYPE_DIR, 'evidence');
const EVIDENCE_PATH = join(EVIDENCE_DIR, 'results.json');
const SERVER_PATH = join(PROTOTYPE_DIR, 'web-server.mjs');
const DESKTOP_MAIN = join(PROTOTYPE_DIR, 'desktop', 'main.cjs');
const STARTUP_ITERATIONS = 5;

const SOURCES = [
  'blocked-docx.docx',
  'conflict-demo.md',
  'docx-demo.docx',
  'markdown-demo.md',
  'pdf-demo.pdf',
  'text-demo.txt',
];

const CONFIRMABLE = ['docx-demo.docx', 'markdown-demo.md', 'pdf-demo.pdf', 'text-demo.txt'];
const BLOCKED = ['blocked-docx.docx', 'conflict-demo.md'];
const DIAGNOSTIC_EXPECTATIONS = {
  'blocked-docx.docx': ['UNSUPPORTED_REVISION', 'UNSUPPORTED_REVISION', 'UNSUPPORTED_EQUATION', 'UNSUPPORTED_FOOTNOTE'],
  'conflict-demo.md': ['ID_DUPLICATE', 'SLUG_DUPLICATE', 'TARGET_CONFLICT'],
  'docx-demo.docx': ['ATTACHMENT_PRIVATE'],
  'markdown-demo.md': ['ATTACHMENT_PRIVATE'],
  'pdf-demo.pdf': ['ATTACHMENT_PRIVATE', 'ATTACHMENT_PRIVATE'],
  'text-demo.txt': [],
};

// ---------------------------------------------------------------- fixture manifest

const manifest = JSON.parse(await readFile(MANIFEST_PATH, 'utf8'));
assert.equal(manifest.synthetic, true);
assert.equal(manifest.generatedBy, 'docs/local-ui-proof/prototype/generate-fixtures.mjs');
assert.equal(manifest.files.length, 7);
const manifestFormats = new Set(manifest.files.filter(({ role }) => role === 'source').map(({ format }) => format));
for (const format of ['markdown', 'txt', 'pdf', 'docx']) assert.ok(manifestFormats.has(format), `missing fixture format ${format}`);
for (const entry of manifest.files) {
  const bytes = await readFile(join(FIXTURES_DIR, entry.path));
  assert.equal(bytes.length, entry.bytes, `${entry.path} byte length changed`);
  assert.equal(sha256(bytes), entry.sha256, `${entry.path} hash changed`);
}

// Ensure the pinned Electron runtime is present when npm ci ran without the prototype postinstall.
const electronEntry = join(PROTOTYPE_DIR, 'node_modules/electron');
if (!existsSync(join(electronEntry, 'path.txt'))) {
  execFileSync(process.execPath, [join(electronEntry, 'install.js')], { cwd: PROTOTYPE_DIR, stdio: 'inherit' });
}
const require = createRequire(import.meta.url);
const electronPath = require('./node_modules/electron');
assert.equal(typeof electronPath, 'string');
assert.ok(existsSync(electronPath), 'Electron binary missing');
const electronPackage = JSON.parse(await readFile(join(electronEntry, 'package.json'), 'utf8'));

// ---------------------------------------------------------------- utilities

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function round(value, digits = 2) {
  return Number(value.toFixed(digits));
}

function summarize(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  return {
    samples: samples.map((value) => round(value)),
    min: round(Math.min(...sorted)),
    median: round(median),
    max: round(Math.max(...sorted)),
  };
}

async function listFiles(dir, base = dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await listFiles(full, base)));
    else files.push(relative(base, full).replace(/\\/g, '/'));
  }
  return files.sort();
}

async function workspaceIsValid(workspace) {
  const snapshot = await readWorkspace(workspace);
  const result = validateContent(snapshot);
  return { ok: result.ok, diagnostics: result.diagnostics.map(({ code, message }) => ({ code, message })) };
}

async function createScenarioWorkspace(root, name) {
  const workspace = join(root, name);
  await mkdir(workspace, { recursive: true });
  const seeded = await seedConflictWorkspace(workspace);
  return { workspace, seeded };
}

async function startWebServer(workspace) {
  const started = performance.now();
  const { child, origin } = await startPrototypeServer({
    serverPath: SERVER_PATH,
    workspace,
    nodePath: process.execPath,
    cwd: ROOT,
  });
  return {
    child,
    url: origin,
    readyMs: performance.now() - started,
    stop: () => stopProcess(child),
  };
}

async function stopProcess(child) {
  if (child.exitCode !== null) return;
  const exited = new Promise((resolve) => child.once('exit', resolve));
  child.kill();
  await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 3000))]);
  if (child.exitCode === null) child.kill('SIGKILL');
}

async function launchWeb(workspace) {
  const started = performance.now();
  const server = await startWebServer(workspace);
  const serverReadyMs = performance.now() - started;
  const browserStarted = performance.now();
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
  const page = await context.newPage();
  await page.goto(server.url);
  await page.waitForSelector('#file-input', { timeout: 30000 });
  await page.waitForLoadState('load');
  const windowReadyMs = performance.now() - browserStarted;
  return {
    page,
    runtime: `Chromium ${browser.version()}`,
    serverReadyMs,
    windowReadyMs,
    totalReadyMs: performance.now() - started,
    close: async () => {
      await browser.close();
      await server.stop();
    },
  };
}

async function launchDesktop(workspace) {
  const started = performance.now();
  const app = await _electron.launch({
    executablePath: electronPath,
    args: [DESKTOP_MAIN],
    env: { ...process.env, PROTOTYPE_WORKSPACE: workspace },
    timeout: 30000,
  });
  const page = await app.firstWindow();
  await page.waitForSelector('#file-input', { timeout: 30000 });
  await page.waitForLoadState('load');
  let runtime = `Electron ${electronPackage.version}`;
  try {
    const versions = await app.evaluate(({ app: electronApp }) => ({
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node,
      version: electronApp.getVersion(),
    }));
    runtime = `Electron ${versions.electron} (Chromium ${versions.chrome}, Node ${versions.node})`;
  } catch {
    // Runtime string remains the pinned package version if the remote evaluation is unavailable.
  }
  return {
    page,
    runtime,
    totalReadyMs: performance.now() - started,
    close: () => app.close(),
  };
}

// ---------------------------------------------------------------- UI interaction helpers

async function uploadSelection(page) {
  await page.setInputFiles('#file-input', SELECTION_DIR);
  await page.waitForFunction(() => {
    const summary = document.querySelector('#batch-summary');
    return summary?.dataset.status === 'blocked' && document.querySelectorAll('#file-list > li').length === 6;
  }, undefined, { timeout: 30000 });
}

async function allCards(page) {
  return page.locator('#file-list > li').evaluateAll((nodes) => nodes.map((card) => ({
    index: Number(card.dataset.index),
    source: card.dataset.source,
    state: card.dataset.state,
    status: card.dataset.status,
    fidelity: card.dataset.fidelity,
    integrity: card.dataset.integrity,
    metadata: Object.fromEntries(Array.from(card.querySelectorAll('.metadata div')).map((row) => [
      row.querySelector('dt')?.textContent ?? '',
      row.querySelector('dd')?.textContent ?? '',
    ])),
    conflicts: card.querySelector('.conflict-target')?.dataset.conflicts?.split('|').filter(Boolean) ?? [],
    diagnostics: Array.from(card.querySelectorAll('.diagnostic')).map((node) => ({
      code: node.dataset.code,
      severity: node.dataset.severity,
      message: node.querySelector('.diag-message')?.textContent ?? '',
      location: node.querySelector('.diag-location')?.textContent ?? '',
    })),
    attachments: Array.from(card.querySelectorAll('input[type="checkbox"][data-attachment-id]')).map((input) => ({
      id: input.dataset.attachmentId,
      checked: input.checked,
      disabled: input.disabled,
      label: input.closest('label')?.innerText.replace(/\s+/g, ' ').trim() ?? '',
    })),
    preview: card.querySelector('.markdown-preview')?.textContent ?? '',
    confirmDisabled: card.querySelector('input[type="radio"][value="confirmed"]')?.disabled ?? null,
    skipDisabled: card.querySelector('input[type="radio"][value="skipped"]')?.disabled ?? null,
    applyPlanHidden: card.querySelector('button[id^="apply-plan-"]')?.hidden ?? null,
    fileResult: card.querySelector('[id^="file-result-"]')?.textContent ?? '',
  })));
}

async function cardBySource(page, source) {
  const cards = await allCards(page);
  const card = cards.find((item) => item.source === source);
  assert.ok(card, `card ${source} not found`);
  return card;
}

async function describeActive(page) {
  return page.evaluate(() => {
    const active = document.activeElement;
    if (!active || active === document.body) return { tag: 'body', id: '', label: '' };
    const label = active.getAttribute('aria-label') ||
      active.closest('label')?.innerText.replace(/\s+/g, ' ').trim().slice(0, 80) ||
      active.innerText?.replace(/\s+/g, ' ').trim().slice(0, 80) || '';
    return {
      tag: active.tagName.toLowerCase(),
      id: active.id || '',
      type: active.getAttribute('type') || '',
      name: active.getAttribute('name') || '',
      label,
    };
  });
}

async function focusOutline(page) {
  return page.evaluate(() => {
    const active = document.activeElement;
    if (!active || active === document.body) return null;
    const style = getComputedStyle(active);
    return {
      outlineStyle: style.outlineStyle,
      outlineWidth: style.outlineWidth,
      outlineColor: style.outlineColor,
      boxShadow: style.boxShadow,
    };
  });
}

function assertFocusVisible(style, context) {
  assert.ok(style, `${context}: no active focus style`);
  assert.notEqual(style.outlineStyle, 'none', `${context}: focus outline hidden`);
  assert.ok(parseFloat(style.outlineWidth) >= 2, `${context}: focus outline too thin (${style.outlineWidth})`);
}

async function keyboardTo(page, selector, { maxTabs = 320 } = {}) {
  let tabs = 0;
  for (; tabs <= maxTabs; tabs += 1) {
    const matches = await page.evaluate((target) => Boolean(document.activeElement?.matches(target)), selector);
    if (matches) {
      const style = await focusOutline(page);
      assertFocusVisible(style, selector);
      return { selector, tabs, focus: await describeActive(page), outline: style };
    }
    await page.keyboard.press('Tab');
  }
  throw new Error(`Keyboard could not reach ${selector} within ${maxTabs} tabs (active: ${JSON.stringify(await describeActive(page))})`);
}

async function activeId(page) {
  return page.evaluate(() => document.activeElement?.id ?? '');
}

async function cardIndex(page, source) {
  const cards = await allCards(page);
  const card = cards.find((item) => item.source === source);
  assert.ok(card, `card ${source} not found`);
  return card.index;
}

function serializeKeyboard(steps) {
  return steps.map(({ action, selector, tabs, focus, outline }) => ({
    action,
    selector,
    tabs,
    focus: focus.id || focus.label,
    outline: `${outline.outlineStyle} ${outline.outlineWidth}`,
  }));
}

async function captureInitialTabOrder(page) {
  const stops = [];
  for (let index = 0; index < 2; index += 1) {
    await page.keyboard.press('Tab');
    const style = await focusOutline(page);
    assertFocusVisible(style, `initial tab stop ${index + 1}`);
    stops.push({ focus: await describeActive(page), outline: style });
  }
  return stops;
}

// ---------------------------------------------------------------- interaction scenarios

async function runBatchScenario(page, workspace) {
  const before = await listFiles(workspace);
  const beforeSeededContent = await readFile(join(workspace, SEEDED_CONFLICT_TARGET), 'utf8');
  assert.deepEqual(before, [SEEDED_CONFLICT_TARGET]);
  const initialTabOrder = await captureInitialTabOrder(page);
  assert.ok(initialTabOrder[0].focus.label.includes('跳到导入审阅'));
  assert.equal(initialTabOrder[1].focus.id, 'file-input');

  await uploadSelection(page);
  assert.equal(await page.locator('#batch-summary').textContent(),
    '已阻断 · 共 6 个文件：4 个可确认，2 个阻断');
  assert.equal(await page.locator('#upload-status').textContent(),
    '已选择 7 个文件：6 个原始导入文件，1 个伴随文件（例如 Markdown 相对附件）。');

  const cards = await allCards(page);
  assert.deepEqual(cards.map(({ source }) => source), SOURCES);
  for (const card of cards) {
    assert.deepEqual(card.diagnostics.map(({ code }) => code), DIAGNOSTIC_EXPECTATIONS[card.source], card.source);
  }

  const blockedDocx = cards.find(({ source }) => source === 'blocked-docx.docx');
  assert.equal(blockedDocx.state, 'blocked');
  assert.equal(blockedDocx.status, 'blocked');
  assert.equal(blockedDocx.fidelity, 'unsupported');
  assert.equal(blockedDocx.confirmDisabled, true);
  assert.equal(blockedDocx.skipDisabled, false);

  const conflict = cards.find(({ source }) => source === 'conflict-demo.md');
  assert.equal(conflict.state, 'blocked');
  assert.equal(conflict.status, 'blocked');
  assert.equal(conflict.metadata['目标路径'], 'src/content/points/conflict-demo.md');
  assert.deepEqual(conflict.conflicts, ['src/content/points/conflict-demo.md']);
  assert.equal(conflict.confirmDisabled, true);

  const markdown = cards.find(({ source }) => source === 'markdown-demo.md');
  assert.equal(markdown.state, 'confirmable');
  assert.equal(markdown.status, 'warning');
  assert.equal(markdown.fidelity, 'degraded');
  assert.equal(markdown.metadata['知识点 ID'], 'point:markdown-demo');
  assert.equal(markdown.metadata['目标路径'], 'src/content/points/markdown-demo.md');
  assert.equal(markdown.attachments.length, 1);
  assert.equal(markdown.attachments[0].checked, false);
  assert.match(markdown.attachments[0].label, /diagram\.png/);
  assert.match(markdown.attachments[0].label, /仅本机，未公开/);
  assert.match(markdown.preview, /合成示意图/);
  assert.ok(!markdown.preview.includes('diagram.png'), 'private attachment path must not be published in preview');

  const pdf = cards.find(({ source }) => source === 'pdf-demo.pdf');
  assert.equal(pdf.attachments.length, 2);
  assert.ok(pdf.attachments.every(({ checked }) => !checked));
  const docx = cards.find(({ source }) => source === 'docx-demo.docx');
  assert.equal(docx.attachments.length, 1);
  assert.equal(cards.find(({ source }) => source === 'text-demo.txt').status, 'ready');

  assert.deepEqual(await listFiles(workspace), before, 'preview must not write the workspace');

  const keyboard = [];
  for (const source of CONFIRMABLE) {
    const index = await cardIndex(page, source);
    const step = await keyboardTo(page, `#decision-${index}-confirmed`);
    await page.keyboard.press('Space');
    assert.equal(await page.locator(`#decision-${index}-confirmed`).isChecked(), true);
    keyboard.push({ action: `confirm ${source}`, ...step });
  }
  for (const source of BLOCKED) {
    const index = await cardIndex(page, source);
    const step = await keyboardTo(page, `#decision-${index}-skipped`);
    await page.keyboard.press('Space');
    assert.equal(await page.locator(`#decision-${index}-skipped`).isChecked(), true);
    keyboard.push({ action: `skip ${source}`, ...step });
  }
  assert.equal(await page.locator('#apply-batch').isEnabled(), true);
  assert.equal(await page.locator('#batch-hint').textContent(), '已为全部文件明确选择决定，可以确认应用批次。');

  const applyStep = await keyboardTo(page, '#apply-batch');
  keyboard.push({ action: 'apply batch', ...applyStep });
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('#apply-result')?.dataset.status === 'applied', undefined, { timeout: 30000 });
  await page.waitForFunction(() => document.activeElement?.id === 'apply-result');
  const resultText = await page.locator('#apply-result').textContent();
  const writtenTargets = ['docx-demo', 'markdown-demo', 'pdf-demo', 'text-demo']
    .map((slug) => `src/content/points/${slug}.md`);
  assert.match(resultText, /批次已应用：写入 4 个文件/);
  for (const target of writtenTargets) assert.ok(resultText.includes(target), `result must list ${target}`);

  const after = await listFiles(workspace);
  assert.deepEqual(after, [
    SEEDED_CONFLICT_TARGET,
    ...writtenTargets,
  ].sort());
  assert.equal(await readFile(join(workspace, SEEDED_CONFLICT_TARGET), 'utf8'), beforeSeededContent);
  assert.equal(after.some((path) => path.startsWith('public/') || path.startsWith('originals/')), false,
    'private attachments and originals must not be written');
  const valid = await workspaceIsValid(workspace);
  assert.equal(valid.ok, true, JSON.stringify(valid.diagnostics));
  const markdownFile = await readFile(join(workspace, 'src/content/points/markdown-demo.md'), 'utf8');
  assert.match(markdownFile, /合成示意图/);
  assert.ok(!markdownFile.includes('attachmentIds'), 'unapproved attachment must not be linked');
  assert.ok(!JSON.stringify(cards).includes(workspace), 'evidence must not expose temp workspace paths');

  return {
    batch: {
      summary: '已阻断 · 共 6 个文件：4 个可确认，2 个阻断',
      sourceOrder: SOURCES,
      entries: cards.map(({ source, state, status, fidelity, metadata, conflicts, diagnostics, attachments, preview }) => ({
        source,
        state,
        status,
        fidelity,
        target: metadata['目标路径'],
        conflicts,
        diagnosticCodes: diagnostics.map(({ code }) => code),
        attachments: attachments.map(({ label, checked }) => ({ label, checked })),
        previewChars: preview.length,
      })),
    },
    keyboard: {
      initialTabOrder,
      steps: serializeKeyboard(keyboard),
      focusAfterApply: await activeId(page),
    },
    result: {
      status: 'applied',
      text: resultText,
      written: writtenTargets,
      workspaceFilesBefore: before,
      workspaceFilesAfter: after,
      contentValid: valid.ok,
      privateAttachmentsWritten: after.some((path) => path.startsWith('public/')),
      focusAfterApply: await activeId(page),
    },
  };
}

async function runApprovalScenario(page, workspace) {
  const before = await listFiles(workspace);
  assert.deepEqual(before, [SEEDED_CONFLICT_TARGET]);
  await uploadSelection(page);
  const index = await cardIndex(page, 'markdown-demo.md');
  const initial = await cardBySource(page, 'markdown-demo.md');
  const initialIntegrity = initial.integrity;
  assert.equal(initial.attachments[0].checked, false);
  const keyboard = [];

  const attachmentStep = await keyboardTo(page, `#attachment-${index}-0`);
  keyboard.push({ action: 'approve diagram.png attachment', ...attachmentStep });
  await page.keyboard.press('Space');
  assert.equal(await page.locator(`#attachment-${index}-0`).isChecked(), true);
  assert.match(await page.locator('#action-status').textContent(), /请点击“重新预览此文件”应用/);
  assert.deepEqual(await listFiles(workspace), before, 'approval alone must not write the workspace');

  const summaryStep = await keyboardTo(page, `#summary-${index}`);
  keyboard.push({ action: 'open per-file re-preview details', ...summaryStep });
  await page.keyboard.press('Enter');
  assert.equal(await page.locator(`#details-${index}`).getAttribute('open'), '');

  const repreviewStep = await keyboardTo(page, `#repreview-${index}`);
  keyboard.push({ action: 're-preview markdown with approved attachment', ...repreviewStep });
  await page.keyboard.press('Enter');
  await page.waitForFunction((cardIndexValue) => {
    const card = document.querySelector(`#file-${cardIndexValue}`);
    return card?.dataset.status === 'ready' && !document.querySelector(`#apply-plan-${cardIndexValue}`)?.hidden;
  }, index, { timeout: 30000 });
  await page.waitForFunction((cardIndexValue) => document.activeElement?.id === `repreview-${cardIndexValue}`, index);

  const updated = await cardBySource(page, 'markdown-demo.md');
  assert.equal(updated.state, 'confirmable');
  assert.equal(updated.status, 'ready');
  assert.equal(updated.fidelity, 'preserved');
  assert.notEqual(updated.integrity, initialIntegrity);
  assert.deepEqual(updated.diagnostics, []);
  assert.equal(updated.attachments.length, 1);
  assert.equal(updated.attachments[0].checked, true);
  assert.match(updated.attachments[0].label, /已批准公开/);
  assert.match(updated.preview, /\/computer-science-roadmap\/attachments\/file-[a-f0-9]+\.png/);
  assert.ok(!updated.preview.includes('./diagram.png'));
  assert.equal(await page.locator('#apply-batch').isDisabled(), true);
  assert.match(await page.locator('#batch-hint').textContent(), /共享批次预览接口目前只接收工作区/);
  assert.deepEqual(await listFiles(workspace), before, 're-preview must not write the workspace');
  const focusAfterRepreview = await activeId(page);
  assert.equal(focusAfterRepreview, `repreview-${index}`);

  const applyStep = await keyboardTo(page, `#apply-plan-${index}`);
  keyboard.push({ action: 'apply re-previewed markdown plan', ...applyStep });
  await page.keyboard.press('Enter');
  await page.waitForFunction((cardIndexValue) => {
    const result = document.querySelector(`#file-result-${cardIndexValue}`)?.textContent ?? '';
    return result.includes('已应用此文件');
  }, index, { timeout: 30000 });
  await page.waitForFunction((cardIndexValue) => document.activeElement?.id === `file-result-${cardIndexValue}`, index);
  const cardResult = await page.locator(`#file-result-${index}`).textContent();
  assert.match(cardResult, /已应用此文件，写入 3 个文件/);

  const after = await listFiles(workspace);
  const attachmentFile = after.find((path) => path.startsWith('public/attachments/file-'));
  const metadataFile = after.find((path) => path.startsWith('src/content/attachments/'));
  assert.ok(attachmentFile, 'approved attachment must be published');
  assert.ok(metadataFile, 'approved attachment metadata must be written');
  assert.ok(after.includes('src/content/points/markdown-demo.md'));
  assert.ok(after.includes(SEEDED_CONFLICT_TARGET));
  assert.equal(after.some((path) => path.startsWith('originals/') || path.startsWith('public/attachments/originals/')), false);
  const pointFile = await readFile(join(workspace, 'src/content/points/markdown-demo.md'), 'utf8');
  const attachmentId = updated.attachments[0].id;
  assert.ok(pointFile.includes(`"${attachmentId}"`));
  assert.ok(pointFile.includes('/computer-science-roadmap/attachments/'));
  assert.equal(sha256(await readFile(join(workspace, attachmentFile))), manifest.files.find(({ file }) => file === 'diagram.png').sha256);
  const metadata = JSON.parse(await readFile(join(workspace, metadataFile), 'utf8'));
  assert.equal(metadata.id, attachmentId);
  assert.equal(metadata.filename, 'diagram.png');
  const valid = await workspaceIsValid(workspace);
  assert.equal(valid.ok, true, JSON.stringify(valid.diagnostics));
  const focusAfterApply = await activeId(page);
  assert.equal(focusAfterApply, `file-result-${index}`);

  return {
    keyboard: {
      steps: serializeKeyboard(keyboard),
      focusAfterRepreview,
      focusAfterApply,
    },
    approval: {
      initialIntegrity,
      updatedIntegrity: updated.integrity,
      statusBefore: initial.status,
      statusAfter: updated.status,
      diagnosticsBefore: initial.diagnostics.map(({ code }) => code),
      diagnosticsAfter: updated.diagnostics.map(({ code }) => code),
      attachmentLabelAfter: updated.attachments[0].label,
      previewUrlRewritten: /\/computer-science-roadmap\/attachments\/file-[a-f0-9]+\.png/.test(updated.preview),
      batchApplyDisabledAfterRepreview: true,
      batchStaleHint: await page.locator('#batch-hint').textContent(),
      resultText: cardResult,
      workspaceFilesBefore: before,
      workspaceFilesAfter: after,
      attachmentSha256MatchesFixture: true,
      contentValid: valid.ok,
      originalsWritten: after.some((path) => path.startsWith('originals/') || path.startsWith('public/attachments/originals/')),
    },
  };
}

async function runConflictScenario(page, workspace) {
  const before = await listFiles(workspace);
  assert.deepEqual(before, [SEEDED_CONFLICT_TARGET]);
  const beforeContent = await readFile(join(workspace, SEEDED_CONFLICT_TARGET), 'utf8');
  await uploadSelection(page);
  const index = await cardIndex(page, 'conflict-demo.md');
  const initial = await cardBySource(page, 'conflict-demo.md');
  assert.equal(initial.state, 'blocked');
  assert.ok(initial.diagnostics.some(({ code }) => code === 'TARGET_CONFLICT'));
  assert.equal(initial.confirmDisabled, true);
  const keyboard = [];

  const summaryStep = await keyboardTo(page, `#summary-${index}`);
  keyboard.push({ action: 'open per-file re-preview details for conflict', ...summaryStep });
  await page.keyboard.press('Enter');

  const idStep = await keyboardTo(page, `#id-${index}`);
  keyboard.push({ action: 'enter replacement point id', ...idStep });
  await page.keyboard.type('point:conflict-resolved');
  const slugStep = await keyboardTo(page, `#slug-${index}`);
  keyboard.push({ action: 'enter replacement slug', ...slugStep });
  await page.keyboard.type('conflict-resolved');

  const repreviewStep = await keyboardTo(page, `#repreview-${index}`);
  keyboard.push({ action: 're-preview conflict with new id and slug', ...repreviewStep });
  await page.keyboard.press('Enter');
  await page.waitForFunction((cardIndexValue) => document.querySelector(`#file-${cardIndexValue}`)?.dataset.status === 'ready', index, { timeout: 30000 });
  await page.waitForFunction((cardIndexValue) => document.activeElement?.id === `repreview-${cardIndexValue}`, index);

  const updated = await cardBySource(page, 'conflict-demo.md');
  assert.equal(updated.state, 'confirmable');
  assert.equal(updated.status, 'ready');
  assert.equal(updated.fidelity, 'preserved');
  assert.notEqual(updated.integrity, initial.integrity);
  assert.deepEqual(updated.conflicts, []);
  assert.deepEqual(updated.diagnostics, []);
  assert.equal(updated.metadata['知识点 ID'], 'point:conflict-resolved');
  assert.equal(updated.metadata['规范地址'], 'conflict-resolved');
  assert.equal(updated.metadata['目标路径'], 'src/content/points/conflict-resolved.md');
  assert.deepEqual(await listFiles(workspace), before, 'conflict re-preview must not write the workspace');

  const applyStep = await keyboardTo(page, `#apply-plan-${index}`);
  keyboard.push({ action: 'apply resolved conflict plan', ...applyStep });
  await page.keyboard.press('Enter');
  await page.waitForFunction((cardIndexValue) => {
    const result = document.querySelector(`#file-result-${cardIndexValue}`)?.textContent ?? '';
    return result.includes('已应用此文件');
  }, index, { timeout: 30000 });
  await page.waitForFunction((cardIndexValue) => document.activeElement?.id === `file-result-${cardIndexValue}`, index);
  const cardResult = await page.locator(`#file-result-${index}`).textContent();
  assert.match(cardResult, /已应用此文件，写入 1 个文件/);

  const after = await listFiles(workspace);
  assert.deepEqual(after, [SEEDED_CONFLICT_TARGET, 'src/content/points/conflict-resolved.md']);
  assert.equal(await readFile(join(workspace, SEEDED_CONFLICT_TARGET), 'utf8'), beforeContent,
    'existing seeded point must stay unchanged');
  const resolvedFile = await readFile(join(workspace, 'src/content/points/conflict-resolved.md'), 'utf8');
  assert.ok(resolvedFile.includes('id: "point:conflict-resolved"'));
  assert.ok(resolvedFile.includes('slug: "conflict-resolved"'));
  const valid = await workspaceIsValid(workspace);
  assert.equal(valid.ok, true, JSON.stringify(valid.diagnostics));
  const focusAfterApply = await activeId(page);
  assert.equal(focusAfterApply, `file-result-${index}`);

  return {
    keyboard: {
      steps: serializeKeyboard(keyboard),
      focusAfterApply,
    },
    conflict: {
      initialIntegrity: initial.integrity,
      updatedIntegrity: updated.integrity,
      initialDiagnostics: initial.diagnostics.map(({ code }) => code),
      initialConflicts: initial.conflicts,
      statusBefore: initial.status,
      statusAfter: updated.status,
      targetAfter: updated.metadata['目标路径'],
      conflictsAfter: updated.conflicts,
      resultText: cardResult,
      workspaceFilesBefore: before,
      workspaceFilesAfter: after,
      seededPointUnchanged: true,
      contentValid: valid.ok,
      focusAfterApply,
    },
  };
}

async function runOverwriteScenario(page, workspace) {
  const before = await listFiles(workspace);
  assert.deepEqual(before, [SEEDED_CONFLICT_TARGET]);
  const beforeContent = await readFile(join(workspace, SEEDED_CONFLICT_TARGET), 'utf8');
  await uploadSelection(page);
  const index = await cardIndex(page, 'conflict-demo.md');
  const initial = await cardBySource(page, 'conflict-demo.md');
  assert.equal(initial.state, 'blocked');
  assert.ok(initial.diagnostics.some(({ code }) => code === 'TARGET_CONFLICT'));
  const keyboard = [];

  const summaryStep = await keyboardTo(page, `#summary-${index}`);
  keyboard.push({ action: 'open per-file re-preview details for overwrite', ...summaryStep });
  await page.keyboard.press('Enter');

  const idStep = await keyboardTo(page, `#id-${index}`);
  keyboard.push({ action: 'enter existing point id', ...idStep });
  await page.keyboard.type('point:conflict-demo');
  const slugStep = await keyboardTo(page, `#slug-${index}`);
  keyboard.push({ action: 'enter existing slug', ...slugStep });
  await page.keyboard.type('conflict-demo');
  const overwriteStep = await keyboardTo(page, `#overwrite-${index}`);
  keyboard.push({ action: 'explicitly check overwrite', ...overwriteStep });
  await page.keyboard.press('Space');
  assert.equal(await page.locator(`#overwrite-${index}`).isChecked(), true);

  const repreviewStep = await keyboardTo(page, `#repreview-${index}`);
  keyboard.push({ action: 're-preview conflict with explicit overwrite', ...repreviewStep });
  await page.keyboard.press('Enter');
  await page.waitForFunction((cardIndexValue) => document.querySelector(`#file-${cardIndexValue}`)?.dataset.status === 'ready', index, { timeout: 30000 });
  await page.waitForFunction((cardIndexValue) => document.activeElement?.id === `repreview-${cardIndexValue}`, index);

  const updated = await cardBySource(page, 'conflict-demo.md');
  assert.equal(updated.state, 'confirmable');
  assert.equal(updated.status, 'ready');
  assert.equal(updated.fidelity, 'preserved');
  assert.notEqual(updated.integrity, initial.integrity);
  assert.deepEqual(updated.diagnostics, []);
  assert.equal(updated.metadata['知识点 ID'], 'point:conflict-demo');
  assert.equal(updated.metadata['目标路径'], SEEDED_CONFLICT_TARGET);
  assert.deepEqual(await listFiles(workspace), before, 'overwrite re-preview must not write the workspace');
  assert.equal(await readFile(join(workspace, SEEDED_CONFLICT_TARGET), 'utf8'), beforeContent);

  const applyStep = await keyboardTo(page, `#apply-plan-${index}`);
  keyboard.push({ action: 'apply explicitly overwritten plan', ...applyStep });
  await page.keyboard.press('Enter');
  await page.waitForFunction((cardIndexValue) => {
    const result = document.querySelector(`#file-result-${cardIndexValue}`)?.textContent ?? '';
    return result.includes('已应用此文件');
  }, index, { timeout: 30000 });
  await page.waitForFunction((cardIndexValue) => document.activeElement?.id === `file-result-${cardIndexValue}`, index);
  const cardResult = await page.locator(`#file-result-${index}`).textContent();
  assert.match(cardResult, /已应用此文件，写入 1 个文件/);
  assert.ok(cardResult.includes(SEEDED_CONFLICT_TARGET));

  const after = await listFiles(workspace);
  assert.deepEqual(after, [SEEDED_CONFLICT_TARGET]);
  const overwritten = await readFile(join(workspace, SEEDED_CONFLICT_TARGET), 'utf8');
  assert.notEqual(overwritten, beforeContent);
  assert.ok(overwritten.includes('id: "point:conflict-demo"'));
  assert.ok(overwritten.includes('该文件与隔离工作区中已有知识点使用相同的规范地址'));
  const valid = await workspaceIsValid(workspace);
  assert.equal(valid.ok, true, JSON.stringify(valid.diagnostics));
  const focusAfterApply = await activeId(page);
  assert.equal(focusAfterApply, `file-result-${index}`);

  return {
    keyboard: {
      steps: serializeKeyboard(keyboard),
      focusAfterApply,
    },
    overwrite: {
      initialIntegrity: initial.integrity,
      updatedIntegrity: updated.integrity,
      statusBefore: initial.status,
      statusAfter: updated.status,
      initialDiagnostics: initial.diagnostics.map(({ code }) => code),
      diagnosticsAfter: updated.diagnostics.map(({ code }) => code),
      resultText: cardResult,
      workspaceFilesBefore: before,
      workspaceFilesAfter: after,
      seededPointOverwritten: true,
      contentValid: valid.ok,
      focusAfterApply,
    },
  };
}

async function runCandidateFlows(name, launch, root) {
  const results = {};
  for (const [scenario, run] of [
    ['batch', runBatchScenario],
    ['approval', runApprovalScenario],
    ['conflict', runConflictScenario],
    ['overwrite', runOverwriteScenario],
  ]) {
    const { workspace } = await createScenarioWorkspace(root, `${name}-${scenario}`);
    const session = await launch(workspace);
    try {
      results[scenario] = await run(session.page, workspace);
    } finally {
      await session.close();
    }
  }
  return results;
}

// ---------------------------------------------------------------- startup, footprint, maintenance

async function measureStartup(root, launch) {
  const { workspace } = await createScenarioWorkspace(root, 'startup-workspace');
  const samples = { totalReadyMs: [] };
  for (let iteration = 0; iteration < STARTUP_ITERATIONS; iteration += 1) {
    const session = await launch(workspace);
    samples.totalReadyMs.push(session.totalReadyMs);
    if (typeof session.serverReadyMs === 'number') {
      samples.serverReadyMs ??= [];
      samples.serverReadyMs.push(session.serverReadyMs);
    }
    if (typeof session.windowReadyMs === 'number') {
      samples.windowReadyMs ??= [];
      samples.windowReadyMs.push(session.windowReadyMs);
    }
    await session.close();
  }
  return Object.fromEntries(Object.entries(samples).map(([key, values]) => [key, summarize(values)]));
}

async function directorySize(dir) {
  let bytes = 0;
  let files = 0;
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      const child = await directorySize(full);
      bytes += child.bytes;
      files += child.files;
    } else {
      bytes += (await stat(full)).size;
      files += 1;
    }
  }
  return { bytes, files };
}

async function sourceStats(files) {
  let bytes = 0;
  let lines = 0;
  for (const file of files) {
    const text = await readFile(join(PROTOTYPE_DIR, file), 'utf8');
    bytes += Buffer.byteLength(text);
    lines += text.split('\n').length - 1;
  }
  return { files: files.length, bytes, lines };
}

async function measureDistributionAndMaintenance() {
  const electronStats = await directorySize(join(PROTOTYPE_DIR, 'node_modules/electron'));
  const nodeModulesStats = await directorySize(join(PROTOTYPE_DIR, 'node_modules'));
  const lock = JSON.parse(await readFile(join(PROTOTYPE_DIR, 'package-lock.json'), 'utf8'));
  const dependencyPackages = Object.keys(lock.packages).filter((key) => key.startsWith('node_modules/'));
  const testHarnessPackages = dependencyPackages.filter((key) =>
    key === 'node_modules/playwright' || key === 'node_modules/playwright-core' || key.startsWith('node_modules/@playwright/'));
  const runtimePackages = dependencyPackages.filter((key) => !testHarnessPackages.includes(key));
  const webSource = await sourceStats([
    'public/index.html',
    'public/app.js',
    'public/styles.css',
    'web-server.mjs',
    'lib/workspace.mjs',
  ]);
  const desktopSource = await sourceStats(['desktop/main.cjs']);
  const rootPackage = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'));
  return {
    web: {
      runtimeDependenciesAdded: [],
      addedRuntimePackages: 0,
      usesExistingRootNodeModules: true,
      rootDependencyManifest: {
        dependencies: Object.keys(rootPackage.dependencies ?? {}).length,
        devDependencies: Object.keys(rootPackage.devDependencies ?? {}).length,
      },
      source: webSource,
      installedFootprintBytes: 0,
    },
    desktop: {
      runtimeDependenciesAdded: ['electron@' + electronPackage.version],
      runtimePackageCount: runtimePackages.length,
      transitiveRuntimePackageCount: runtimePackages.length - 1,
      testHarnessPackages: testHarnessPackages.map((key) => key.replace('node_modules/', '')),
      electronBinary: { version: electronPackage.version, ...electronStats },
      prototypeNodeModules: nodeModulesStats,
      source: desktopSource,
      extraSourceLines: desktopSource.lines,
    },
  };
}

// ---------------------------------------------------------------- main

const root = await mkdtemp(join(tmpdir(), 'local-ui-proof-verify-'));
let evidence;
try {
  const webLaunch = (workspace) => launchWeb(workspace);
  const desktopLaunch = (workspace) => launchDesktop(workspace);

  const webFlows = await runCandidateFlows('web', webLaunch, root);
  const desktopFlows = await runCandidateFlows('desktop', desktopLaunch, root);
  const webStartup = await measureStartup(root, webLaunch);
  const desktopStartup = await measureStartup(root, desktopLaunch);
  const distribution = await measureDistributionAndMaintenance();

  // Both candidates must exercise the same review contract.
  for (const [candidate, flows] of [['web', webFlows], ['desktop', desktopFlows]]) {
    assert.equal(flows.batch.result.status, 'applied', `${candidate} batch apply`);
    assert.equal(flows.batch.result.contentValid, true, `${candidate} batch content valid`);
    assert.equal(flows.batch.result.privateAttachmentsWritten, false, `${candidate} private attachments`);
    assert.equal(flows.approval.approval.statusAfter, 'ready', `${candidate} approval status`);
    assert.equal(flows.approval.approval.previewUrlRewritten, true, `${candidate} approval rewrite`);
    assert.equal(flows.approval.approval.contentValid, true, `${candidate} approval content valid`);
    assert.equal(flows.approval.approval.originalsWritten, false, `${candidate} originals`);
    assert.equal(flows.conflict.conflict.statusAfter, 'ready', `${candidate} conflict status`);
    assert.equal(flows.conflict.conflict.contentValid, true, `${candidate} conflict content valid`);
    assert.equal(flows.conflict.conflict.seededPointUnchanged, true, `${candidate} seeded point`);
    assert.equal(flows.overwrite.overwrite.statusAfter, 'ready', `${candidate} overwrite status`);
    assert.equal(flows.overwrite.overwrite.contentValid, true, `${candidate} overwrite content valid`);
    assert.equal(flows.overwrite.overwrite.seededPointOverwritten, true, `${candidate} overwrite seeded point`);
    assert.equal(flows.batch.keyboard.focusAfterApply, 'apply-result', `${candidate} batch focus after apply`);
    assert.ok(flows.batch.keyboard.steps.length >= 7, `${candidate} keyboard steps`);
    assert.ok(flows.approval.keyboard.steps.length >= 4, `${candidate} approval keyboard steps`);
    assert.match(flows.conflict.keyboard.focusAfterApply, /^file-result-\d+$/, `${candidate} conflict focus`);
  }

  const webDescriptorWorkspace = (await createScenarioWorkspace(root, 'web-descriptor')).workspace;
  const webDescriptor = await webLaunch(webDescriptorWorkspace);
  const webRuntime = webDescriptor.runtime;
  await webDescriptor.close();
  const desktopDescriptorWorkspace = (await createScenarioWorkspace(root, 'desktop-descriptor')).workspace;
  const desktopDescriptor = await desktopLaunch(desktopDescriptorWorkspace);
  const desktopRuntime = desktopDescriptor.runtime;
  await desktopDescriptor.close();

  evidence = {
    version: 1,
    generatedAt: new Date().toISOString(),
    environment: {
      node: process.version,
      platform: process.platform,
      release: release(),
      arch: process.arch,
      cpu: cpus()[0]?.model,
      totalMemoryBytes: totalmem(),
    },
    fixtures: {
      synthetic: true,
      manifestSha256: sha256(await readFile(MANIFEST_PATH)),
      count: manifest.files.length,
      files: manifest.files.map(({ file, role, format, features, bytes, sha256: hash }) => ({
        file, role, format, features, bytes, sha256: hash,
      })),
    },
    proof: {
      baselineCommit: 'b1ec705f64912390f9779bf5198c1de41e7f6856',
      sharedCoreEntryPoints: [
        'previewImportBatch(files, { workspace })',
        'applyImportBatch(batch, decisions, { workspace })',
        'previewImport(file, { workspace, publishAttachments, id, slug })',
        'applyImport(plan, { workspace, confirm })',
      ],
      confirmedWritesOnlyInIsolatedTempWorkspace: true,
      sharedCoreConstraint: {
        previewImportBatchAcceptsOnly: ['workspace'],
        unsupportedBatchOptions: ['publishAttachments', 'id', 'slug', 'overwrite', 'original', 'per-entry options'],
        observedImpact: '逐项审批附件或解决目标冲突必须改用单文件 previewImport 重新预览，并以 applyImport 单独应用；批次 applyImportBatch 只能应用重新调用 previewImportBatch 生成的批次。',
        formalUiImpact: '工单 22 需在不复制解析/写入逻辑的前提下扩展共享核心批次契约（例如允许逐项 PreviewOptions 或从独立计划组合批次），并补充相应核心测试。',
      },
    },
    candidates: {
      web: {
        shape: 'lightweight local web UI served on 127.0.0.1 with ephemeral port, opened in Chromium',
        runtime: webRuntime,
        startup: webStartup,
        distribution: distribution.web,
        maintenance: {
          wrapperSource: distribution.web.source,
          addedRuntimeDependencies: 0,
          notes: '重用户已安装的 Node.js 24 与浏览器；共享核心及解析依赖沿用根项目锁文件。',
        },
        flows: webFlows,
      },
      desktop: {
        shape: 'Electron desktop wrapper loading the same local web UI and shared core server',
        runtime: desktopRuntime,
        startup: desktopStartup,
        distribution: distribution.desktop,
        maintenance: {
          wrapperSource: distribution.desktop.source,
          addedRuntimeDependencies: 1,
          runtimePackageCount: distribution.desktop.runtimePackageCount,
          transitiveRuntimePackageCount: distribution.desktop.transitiveRuntimePackageCount,
          notes: '仅增加桌面壳与同一服务复用；Electron 二进制体积与升级维护由原型目录承担。原型目录另含仅用于验证的 Playwright 测试依赖。',
        },
        flows: desktopFlows,
      },
    },
  };

  await mkdir(EVIDENCE_DIR, { recursive: true });
  await writeFile(EVIDENCE_PATH, JSON.stringify(evidence, null, 2) + '\n');
  console.log(`Evidence written to ${EVIDENCE_PATH}`);
  console.log(`Web startup median: ${webStartup.totalReadyMs.median} ms (server ready ${webStartup.serverReadyMs.median} ms)`);
  console.log(`Desktop startup median: ${desktopStartup.totalReadyMs.median} ms`);
  console.log(`Web source: ${distribution.web.source.lines} lines / ${distribution.web.source.bytes} bytes, added runtime deps 0`);
  console.log(`Desktop source: ${distribution.desktop.source.lines} lines / ${distribution.desktop.source.bytes} bytes, Electron binary ${distribution.desktop.electronBinary.bytes} bytes, runtime packages ${distribution.desktop.runtimePackageCount} (incl. Electron)`);
  for (const [candidate, flows] of [['web', webFlows], ['desktop', desktopFlows]]) {
    console.log(`${candidate}: batch written ${flows.batch.result.written.length}, approval ${flows.approval.approval.resultText}, conflict ${flows.conflict.conflict.resultText}, overwrite ${flows.overwrite.overwrite.resultText}`);
  }
} finally {
  await rm(root, { recursive: true, force: true });
}
