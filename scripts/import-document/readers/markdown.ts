import { realpath, stat } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, relative, resolve, sep } from 'node:path';
import type { Definition } from 'mdast';
import { fromMarkdown, type Token } from 'mdast-util-from-markdown';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { gfm } from 'micromark-extension-gfm';
import { toString } from 'mdast-util-to-string';
import { visit } from 'unist-util-visit';
import { BASE_PATH } from '../../../site.config.mjs';
import { binaryDiagnostic, summarize, type Conversion, type Diagnostic, type Reference } from '../core/plan.ts';

function inside(directory: string, path: string): boolean {
  const local = relative(directory, path);
  return local !== '..' && !local.startsWith('..' + sep) && !isAbsolute(local);
}

function isLocal(url: string) {
  return !!url && !/^(?:https?:|mailto:|#)/i.test(url) && !url.startsWith(BASE_PATH + '/');
}

function relativeFile(reference: string) {
  const path = decodeURIComponent(reference.split(/[?#]/)[0]);
  if (!path || /^[/\\]|[\\:\x00-\x1f]/.test(path)) {
    throw new RangeError('请使用相对文件引用或完整的网页链接。');
  }
  return path;
}

export async function localReference(file: string, reference: string): Promise<string> {
  const path = relativeFile(reference);
  const directory = await realpath(dirname(file));
  const target = resolve(directory, path);
  const invalid = '请引用原始文件所在目录或子目录中的文件。';
  if (!inside(directory, target)) throw new RangeError(invalid);
  const resolved = await realpath(target);
  if (!inside(directory, resolved) || !(await stat(resolved)).isFile()) throw new RangeError(invalid);
  return resolved;
}

function parseMarkdown(markdown: string) {
  // mdast decodes escapes and entities in URLs. Keep the source spans for lossless edits.
  const destinations = new WeakMap<object, Token>();
  const imageLabels = new WeakMap<object, { end: number; nested: boolean }>();
  const tree = fromMarkdown(markdown, {
    extensions: [gfm()],
    mdastExtensions: [gfmFromMarkdown(), {
      beforeEnter(token) {
        if (token.type === 'resourceDestinationString' || token.type === 'definitionDestinationString') {
          destinations.set(this.stack.at(-1)!, token);
        }
        // Image descriptions flatten to alt text in mdast, hiding nested link destinations.
        if (token.type === 'label' || token.type === 'autolink') {
          const image = this.stack.find((node) => node.type === 'image');
          if (!image) return;
          if (image === this.stack.at(-1)) imageLabels.set(image, { end: token.end.offset, nested: false });
          else imageLabels.get(image)!.nested = true;
        }
      },
    }],
  });
  const definitions = new Map<string, Definition>();
  const used = new Set<string>();
  visit(tree, (node) => {
    if (node.type === 'definition' && !definitions.has(node.identifier)) definitions.set(node.identifier, node);
    if (node.type === 'imageReference' || node.type === 'linkReference') used.add(node.identifier);
  });
  return { tree, destinations, definitions, used, imageLabels };
}

function literalLabel(text: string) {
  return text.replace(/[\\`*_{}[\]()#+.!>=<~|:&@-]/g, '\\$&');
}

export function rewriteReferences(markdown: string, replacements: ReadonlyMap<string, string | null>): string {
  const { tree, destinations, definitions, used, imageLabels } = parseMarkdown(markdown);
  const edits: { start: number; end: number; text: string }[] = [];
  visit(tree, (node) => {
    if (node.type !== 'definition' && node.type !== 'image' && node.type !== 'imageReference' &&
        node.type !== 'link' && node.type !== 'linkReference') return;
    const url = 'url' in node ? node.url : definitions.get(node.identifier)?.url;
    const replacement = url && replacements.get(url);
    const start = node.position!.start.offset!;
    const end = node.position!.end.offset!;
    const label = imageLabels.get(node);
    if (label?.nested && replacement !== null) {
      edits.push({ start: start + 2, end: label.end - 1, text: literalLabel(toString(node)) });
    }
    if (!url) return;
    if (node.type === 'definition' && isLocal(url) &&
        (!used.has(node.identifier) || definitions.get(node.identifier) !== node)) {
      edits.push({ start, end, text: '' });
    } else if (replacement === null) {
      // Unwrap a private link around an image so the image keeps its own visibility decision.
      if (node.type === 'link' || node.type === 'linkReference') {
        let hasImage = false;
        visit(node, ['image', 'imageReference'], () => { hasImage = true; });
        if (hasImage) {
          edits.push({ start, end: start + 1, text: '' });
          edits.push({ start: node.children.at(-1)!.position!.end.offset!, end, text: '' });
          return;
        }
      }
      edits.push({ start, end, text: literalLabel(toString(node)) });
    } else if (replacement !== undefined && 'url' in node) {
      const span = destinations.get(node)!;
      const text = replacement.replace(/[\\()<>|]|&(?=#?\w+;)/g, '\\$&').replaceAll(' ', '%20');
      edits.push({ start: span.start.offset, end: span.end.offset, text });
    }
  });
  let cursor = 0;
  let result = '';
  for (const { start, end, text } of edits.sort((a, b) => a.start - b.start)) {
    result += markdown.slice(cursor, start) + text;
    cursor = end;
  }
  return result + markdown.slice(cursor);
}

export async function readMarkdown(bytes: Uint8Array, file: string): Promise<Conversion> {
  const source = basename(file);
  const markdown = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  const binary = binaryDiagnostic(markdown, source, basename(source, extname(source)));
  if (binary) return binary;
  const { tree, definitions, used } = parseMarkdown(markdown);
  const heading = tree.children.find((node) => node.type === 'heading');
  const paragraph = tree.children.find((node) => node.type === 'paragraph');
  const title = (heading && toString(heading).trim()) || basename(source, extname(source));
  const summary = summarize(paragraph ? toString(paragraph) : '', title);
  const references: Reference[] = [];
  const diagnostics: Diagnostic[] = [];
  visit(tree, (node) => {
    const line = node.position?.start.line ?? 1;
    if (node.type === 'html') {
      diagnostics.push({
        severity: 'error', code: 'HTML_UNSUPPORTED', source, line,
        message: '原始 HTML 需要转换为 Markdown 后再导入。',
      });
      return;
    }
    if (node.type !== 'definition' && node.type !== 'image' && node.type !== 'imageReference' &&
        node.type !== 'link' && node.type !== 'linkReference') return;
    if (node.type === 'definition' && used.has(node.identifier) && definitions.get(node.identifier) === node) return;
    const reference = 'url' in node ? node.url : definitions.get(node.identifier)?.url;
    if (!reference) return;
    try {
      // Astro decodes image URLs during the site build, including remote images.
      if (node.type === 'image' || node.type === 'imageReference') decodeURI(reference);
      if (!isLocal(reference)) return;
      relativeFile(reference);
    } catch {
      diagnostics.push({
        severity: 'error', code: 'REFERENCE_UNSUPPORTED', source, line,
        message: '请使用相对文件引用或完整的网页链接。',
      });
      return;
    }
    if (node.type === 'definition') return;
    const kind = node.type === 'image' || node.type === 'imageReference' ? 'image' : 'link';
    references.push({ reference, kind, line });
  });
  if (diagnostics.some((item) => item.code === 'REFERENCE_UNSUPPORTED')) {
    const fallback = basename(source, extname(source));
    return { title: fallback, summary: fallback, markdown: '', encoding: 'utf-8', references, diagnostics };
  }
  return { title, summary, markdown, encoding: 'utf-8', references, diagnostics };
}
