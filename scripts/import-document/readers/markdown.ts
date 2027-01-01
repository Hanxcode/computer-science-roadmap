import { realpath, stat } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { toString } from 'mdast-util-to-string';
import { visit } from 'unist-util-visit';
import type { Conversion, Diagnostic, Reference } from '../core/plan.ts';

function inside(directory: string, path: string): boolean {
  const local = relative(directory, path);
  return local !== '..' && !local.startsWith('..' + sep) && !isAbsolute(local);
}

export async function readMarkdown(bytes: Uint8Array, file: string): Promise<Conversion> {
  const source = basename(file);
  const markdown = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  const control = markdown.search(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/);
  if (control !== -1) {
    const title = basename(source, extname(source));
    return {
      markdown: '', title, summary: title, encoding: 'unknown', references: [],
      diagnostics: [{ severity: 'error', code: 'BINARY_CONTENT', source,
        line: markdown.slice(0, control).split(/\r\n?|\n/).length,
        message: 'Markdown 包含二进制控制字符，请提供 UTF-8 文本。' }],
    };
  }
  const tree = fromMarkdown(markdown);
  const heading = tree.children.find((node) => node.type === 'heading');
  const paragraph = tree.children.find((node) => node.type === 'paragraph');
  const title = (heading && toString(heading).trim()) || basename(source, extname(source));
  const summary = (paragraph && toString(paragraph).trim().replace(/\s+/g, ' ').slice(0, 150)) || title;
  const references: Reference[] = [];
  const diagnostics: Diagnostic[] = [];
  const definitions = new Map<string, string>();
  visit(tree, 'definition', (node) => {
    if (!definitions.has(node.identifier)) definitions.set(node.identifier, node.url);
  });
  visit(tree, (node) => {
    const line = node.position?.start.line ?? 1;
    if (node.type === 'html') {
      diagnostics.push({
        severity: 'error', code: 'HTML_UNSUPPORTED', source, line,
        message: '原始 HTML 需要转换为 Markdown 后再导入。',
      });
      return;
    }
    if (node.type !== 'image' && node.type !== 'imageReference' &&
        node.type !== 'link' && node.type !== 'linkReference') return;
    const reference = 'url' in node ? node.url : definitions.get(node.identifier);
    if (!reference || /^(?:https?:|mailto:|#)/i.test(reference)) return;
    if (/^(?:[a-z][\w+.-]*:|[/\\])/i.test(reference)) {
      diagnostics.push({
        severity: 'error', code: 'REFERENCE_UNSUPPORTED', source, line,
        message: '请使用相对文件引用或完整的网页链接。',
      });
      return;
    }
    const kind = node.type === 'image' || node.type === 'imageReference' ? 'image' : 'link';
    references.push({ reference, kind, line });
  });
  const directory = await realpath(dirname(file));
  for (const { reference, line } of references) {
    try {
      const path = decodeURIComponent(reference.split(/[?#]/)[0]);
      if (!/^[\\/]|[\\:\0]/.test(path) && inside(directory, resolve(directory, path))) {
        const resolved = await realpath(resolve(directory, path));
        if (inside(directory, resolved) && (await stat(resolved)).isFile()) continue;
      }
      diagnostics.push({
        severity: 'error', code: 'REFERENCE_UNSUPPORTED', source, line,
        message: '请引用原始文件所在目录或子目录中的文件。',
      });
      continue;
    } catch {
      // Unreadable or malformed local references must also be shown in the preview.
    }
    diagnostics.push({
      severity: 'warning', code: 'REFERENCE_MISSING', source, line,
      message: `无法找到引用文件 ${reference}`,
    });
  }
  return { title, summary, markdown, encoding: 'utf-8', references, diagnostics };
}
