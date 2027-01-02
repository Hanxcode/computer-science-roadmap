import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateConfig } from 'astro/config';
import { escapeHTML } from 'astro/runtime/server/index.js';
import { z } from 'astro/zod';
import { Parser } from 'htmlparser2';
import siteConfig from '../../../astro.config.mjs';
import { BASE_PATH } from '../../../site.config.mjs';
import { previewImportBatch, type BatchPreviewEntry } from '../core/batch.ts';
import type { ImportPlan } from '../core/plan.ts';
import { resolveTarget } from '../core/workspace.ts';

const previewOptions = z.record(z.string(), z.strictObject({
  id: z.string().optional(),
  slug: z.string().optional(),
  overwrite: z.boolean().optional(),
  publishAttachments: z.array(z.string()).optional(),
}));

const project = fileURLToPath(new URL('../../../', import.meta.url));
const { markdown, image } = await validateConfig(siteConfig, project, 'build');
const renderer = await markdown.processor.createRenderer({ ...markdown, image });
const textTags = new Set([
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'blockquote', 'pre', 'code', 'span',
  'strong', 'em', 'u', 'del', 'sup', 'sub', 'section', 'ul', 'ol', 'li', 'a',
  'table', 'thead', 'tbody', 'tr', 'th', 'td',
]);

async function renderPreview(plan: ImportPlan) {
  const { code } = await renderer.render(plan.markdown, { frontmatter: plan.draft });
  const images = new Map<string, string>();
  for (const asset of plan.attachments) {
    if (asset.approved && asset.base64 && asset.mimeType.startsWith('image/')) {
      images.set(BASE_PATH + asset.path.slice('public'.length), 'data:' + asset.mimeType + ';base64,' + asset.base64);
    }
  }
  // Keep the site's rendered structure, but never navigate or load remote media
  // during review. Only approved images from the sealed plan have a source.
  let html = '';
  const parser = new Parser({
    onopentag(name, attributes) {
      if (name === 'a') {
        html += '<a title="' + escapeHTML(attributes.href ?? '') + '">';
      } else if (name === 'img') {
        const src = images.get(attributes.src?.split('#')[0]);
        const alt = escapeHTML(attributes.alt ?? '');
        html += src ? '<img src="' + src + '" alt="' + alt + '">' : alt;
      } else if (name === 'input' && attributes.type === 'checkbox') {
        html += 'checked' in attributes ? '<input type="checkbox" disabled checked>' : '<input type="checkbox" disabled>';
      } else if (name === 'ol' && attributes.start) {
        html += '<ol start="' + escapeHTML(attributes.start) + '">';
      } else if (textTags.has(name) || name === 'br' || name === 'hr') {
        html += '<' + name + '>';
      }
    },
    ontext(text) { html += escapeHTML(text); },
    onclosetag(name) {
      if (textTags.has(name)) html += '</' + name + '>';
    },
  });
  parser.end(code);
  return html;
}

export function relativeMessage(message: string, ...directories: string[]) {
  return directories.reduce((text, root) => text.replaceAll(root + sep, ''), message);
}

function reviewPlan(plan: ImportPlan, workspace: string, directory: string) {
  return {
    integrity: plan.integrity,
    status: plan.status,
    draft: plan.draft,
    target: plan.target,
    overwrite: plan.overwrite,
    conflicts: plan.conflicts,
    attachments: plan.attachments.map(({ base64: _bytes, ...metadata }) => metadata),
    original: { visibility: plan.original.visibility },
    format: plan.format,
    encoding: plan.encoding,
    fidelity: plan.fidelity,
    diagnostics: plan.diagnostics.map(({ message, ...details }) => ({
      ...details,
      message: relativeMessage(message, directory, workspace),
    })),
    markdown: plan.markdown,
  };
}

export async function previewSelection(form: FormData, workspace: string) {
  const raw = form.get('options');
  if (typeof raw !== 'string' || form.getAll('options').length !== 1) throw new Error('请提供一组预览选项。');
  const options = previewOptions.safeParse(JSON.parse(raw));
  if (!options.success) throw new Error('预览选项无效。');

  // Keep the selected relative paths so the core can resolve companion files.
  const directory = await mkdtemp(join(tmpdir(), 'roadmap-selection-'));
  try {
    const inputs: BatchPreviewEntry[] = [];
    const paths: string[] = [];
    for (const [key, upload] of form) {
      if (key === 'options') continue;
      if (!key.startsWith('file:') || typeof upload === 'string') throw new Error('请选择有效文件。');
      const path = key.slice('file:'.length);
      const file = await resolveTarget(directory, path);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, await upload.bytes(), { flag: 'wx' });
      if (/\.(md|markdown|txt|pdf|docx)$/i.test(path)) {
        inputs.push({ file, options: options.data[path] });
        paths.push(path);
      }
    }
    const batch = await previewImportBatch(inputs, { workspace });
    const entries = [];
    for (const { index, source, state, plan } of batch.entries) {
      entries.push({
        index, source, state, path: paths[index],
        plan: reviewPlan(plan, workspace, directory),
        html: await renderPreview(plan),
      });
    }
    return { batch, review: { integrity: batch.integrity, entries } };
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 2 });
  }
}
