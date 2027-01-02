import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import { z } from 'astro/zod';
import { marked, Renderer } from 'marked';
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

function escapeHtml(text: string) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

function renderPreview(plan: ImportPlan) {
  const images = new Map<string, string>();
  for (const asset of plan.attachments) {
    if (asset.approved && asset.base64 && asset.mimeType.startsWith('image/')) {
      images.set(BASE_PATH + asset.path.slice('public'.length), 'data:' + asset.mimeType + ';base64,' + asset.base64);
    }
  }
  const renderer = new Renderer();
  // Show link destinations without navigating or fetching user-provided URLs.
  renderer.link = ({ href, tokens }) =>
    '<a title="' + escapeHtml(href) + '">' + renderer.parser.parseInline(tokens) + '</a>';
  renderer.image = ({ href, text }) => {
    const source = images.get(href.split('#')[0]);
    if (!source) return escapeHtml(text);
    return '<img src="' + source + '" alt="' + escapeHtml(text) + '">';
  };
  renderer.html = ({ text }) => /^(?:<\/?u>|<br>)$/.test(text) ? text : escapeHtml(text);
  const renderText = renderer.text.bind(renderer);
  renderer.text = (token) => 'escaped' in token && token.escaped ? escapeHtml(token.text) : renderText(token);
  return marked.parse(plan.markdown, { async: false, renderer });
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
      message: message.replaceAll(directory + sep, '').replaceAll(workspace + sep, ''),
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
    const entries = batch.entries.map(({ index, source, state, plan }) => ({
      index, source, state, path: paths[index],
      plan: reviewPlan(plan, workspace, directory),
      html: renderPreview(plan),
    }));
    return { batch, review: { integrity: batch.integrity, entries } };
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 2 });
  }
}
