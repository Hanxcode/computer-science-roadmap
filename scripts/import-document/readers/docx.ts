import { basename, extname } from 'node:path';
import { DOMParser } from '@xmldom/xmldom';
import { strFromU8, unzipSync } from 'fflate';
import { IMPORT_LIMITS } from '../limits.ts';
import {
  failedConversion,
  lineForPlaceholder,
  summarize,
  type Conversion,
  type Diagnostic,
  type ExtractedReference,
  type PendingExtracted,
} from '../core/plan.ts';

const NS = {
  w: 'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
  r: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
  wp: 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing',
  a: 'http://schemas.openxmlformats.org/drawingml/2006/main',
  mc: 'http://schemas.openxmlformats.org/markup-compatibility/2006',
  m: 'http://schemas.openxmlformats.org/officeDocument/2006/math',
  v: 'urn:schemas-microsoft-com:vml',
};

const BLOCKING_CODES: Record<string, true> = {
  CORRUPT_DOCX: true,
  UNSUPPORTED_REVISION: true,
  UNSUPPORTED_EQUATION: true,
  UNSUPPORTED_FOOTNOTE: true,
  UNSUPPORTED_OBJECT: true,
  UNSUPPORTED_COMMENT: true,
  UNSUPPORTED_GRAPHIC: true,
};

interface XmlNode {
  nodeType: number;
  namespaceURI: string | null;
  localName: string | null;
  childNodes: ArrayLike<XmlNode>;
  textContent: string | null;
  parentNode?: XmlNode | null;
  getAttribute(name: string): string | null;
  getAttributeNS(namespace: string, localName: string): string | null;
  getElementsByTagNameNS(namespace: string, localName: string): ArrayLike<XmlNode>;
}

interface XmlDocument extends XmlNode {
  documentElement: XmlNode;
}

interface Location {
  paragraph?: number;
  table?: number;
}

interface Relationship {
  target: string;
  type: string;
}

interface Style {
  id: string;
  type: string;
  name: string;
  basedOn: string;
  isDefault: boolean;
  numId: string;
  ilvl: string;
}

interface StyleBook {
  styles: Map<string, Style>;
  defaultParagraphStyle: string | null;
}

interface Numbering {
  abstracts: Map<string, Map<number, { numFmt: string; start: number }>>;
  nums: Map<string, { abstractId: string; overrides: Map<number, number> }>;
}

interface ListInfo {
  numId: string;
  level: number;
  ordered: boolean;
  start: number;
}

interface RunFormat {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strikethrough: boolean;
}

interface TextEvent extends RunFormat {
  type: 'text';
  text: string;
  url: string | null;
}

interface ImageEvent {
  type: 'image';
  markdown: string;
}

interface Block {
  kind: 'heading' | 'list' | 'paragraph' | 'table' | 'textbox';
  markdown: string;
  text: string;
}

interface BlockEvent {
  type: 'block';
  block: Block;
}

type InlineEvent = TextEvent | ImageEvent | BlockEvent;

function parseXml(bytes: Uint8Array): XmlDocument {
  const errors: string[] = [];
  const document = new DOMParser({
    onError: (level: string, message: string) => {
      if (level !== 'warning') errors.push(message);
    },
  }).parseFromString(strFromU8(bytes), 'text/xml') as unknown as XmlDocument;
  if (errors.length > 0) throw new Error(errors[0]);
  return document;
}

function childElements(node: XmlNode | null): XmlNode[] {
  return Array.from(node?.childNodes ?? []).filter((child) => child.nodeType === 1);
}

function childNamed(node: XmlNode | null, namespace: string, localName: string): XmlNode[] {
  return childElements(node).filter(
    (element) => element.namespaceURI === namespace && element.localName === localName,
  );
}

function firstChild(node: XmlNode | null, namespace: string, localName: string): XmlNode | null {
  return childNamed(node, namespace, localName)[0] ?? null;
}

function descendants(node: XmlNode, namespace: string, localName: string): XmlNode[] {
  return Array.from(node.getElementsByTagNameNS(namespace, localName));
}

function alternateBranch(element: XmlNode): XmlNode | null {
  return childNamed(element, NS.mc, 'Choice')[0] ?? childNamed(element, NS.mc, 'Fallback')[0] ?? null;
}

function hasAncestorBetween(node: XmlNode, namespace: string, localName: string, stop: XmlNode): boolean {
  let current = node.parentNode ?? null;
  while (current && current !== stop) {
    if (current.namespaceURI === namespace && current.localName === localName) return true;
    current = current.parentNode ?? null;
  }
  return false;
}

function attribute(element: XmlNode | null, name: string): string {
  if (!element) return '';
  const value = element.getAttribute(name);
  return value === null || value === undefined ? '' : value;
}

function namespacedAttribute(element: XmlNode | null, namespace: string, localName: string): string {
  if (!element) return '';
  const value = element.getAttributeNS(namespace, localName);
  return value === null || value === undefined ? '' : value;
}

function onOffProperty(element: XmlNode | null): boolean {
  if (!element) return false;
  const value = namespacedAttribute(element, NS.w, 'val').toLowerCase();
  return value === '' || !['0', 'false', 'off'].includes(value);
}

function underlineProperty(element: XmlNode | null): boolean {
  if (!element) return false;
  return namespacedAttribute(element, NS.w, 'val').toLowerCase() !== 'none';
}

function readRunFormat(run: XmlNode): RunFormat {
  const properties = firstChild(run, NS.w, 'rPr');
  if (!properties) {
    return { bold: false, italic: false, underline: false, strikethrough: false };
  }
  return {
    bold: onOffProperty(firstChild(properties, NS.w, 'b')),
    italic: onOffProperty(firstChild(properties, NS.w, 'i')),
    underline: underlineProperty(firstChild(properties, NS.w, 'u')),
    strikethrough:
      onOffProperty(firstChild(properties, NS.w, 'strike')) ||
      onOffProperty(firstChild(properties, NS.w, 'dstrike')),
  };
}

function escapeMarkdownInline(text: string): string {
  return text
    .replaceAll('\\', '\\\\')
    .replaceAll('*', '\\*')
    .replaceAll('_', '\\_')
    .replaceAll('`', '\\`')
    .replaceAll('[', '\\[')
    .replaceAll(']', '\\]')
    .replaceAll('~', '\\~')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function escapeLinkLabel(text: string): string {
  return text.replaceAll('\\', '\\\\').replaceAll('[', '\\[').replaceAll(']', '\\]');
}

function escapeTableCell(value: string): string {
  return value.replaceAll('|', '\\|').replaceAll('\n', '<br>');
}

function markdownDestination(url: string): string {
  const safe = url.replaceAll('|', '%7C');
  return /[()]/.test(safe) ? `<${safe}>` : safe;
}

function partPathFromWordTarget(target: string): string {
  if (target.startsWith('/')) return target.slice(1);
  const parts = ['word'];
  for (const part of target.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') parts.pop();
    else parts.push(part);
  }
  return parts.join('/');
}

function readRelationships(zip: Record<string, Uint8Array>, path: string): Map<string, Relationship> {
  const relationships = new Map<string, Relationship>();
  const bytes = zip[path];
  if (!bytes) return relationships;
  const document = parseXml(bytes);
  for (const element of childElements(document.documentElement)) {
    if (element.localName !== 'Relationship') continue;
    relationships.set(attribute(element, 'Id'), {
      target: attribute(element, 'Target'),
      type: attribute(element, 'Type'),
    });
  }
  return relationships;
}

function findRelationship(relationships: Map<string, Relationship>, typeSuffix: string) {
  return [...relationships.values()].find((relationship) => relationship.type.endsWith(typeSuffix));
}

function readStyles(zip: Record<string, Uint8Array>, relationships: Map<string, Relationship>): StyleBook {
  const styleBook: StyleBook = { styles: new Map(), defaultParagraphStyle: null };
  const relationship = findRelationship(relationships, '/styles');
  const bytes = relationship
    ? zip[partPathFromWordTarget(relationship.target)]
    : zip['word/styles.xml'];
  if (!bytes) return styleBook;
  const document = parseXml(bytes);
  for (const element of descendants(document, NS.w, 'style')) {
    const id = namespacedAttribute(element, NS.w, 'styleId');
    if (!id) continue;
    const properties = firstChild(element, NS.w, 'pPr');
    const numPr = firstChild(properties, NS.w, 'numPr');
    const style: Style = {
      id,
      type: namespacedAttribute(element, NS.w, 'type'),
      name: namespacedAttribute(firstChild(element, NS.w, 'name'), NS.w, 'val'),
      basedOn: namespacedAttribute(firstChild(element, NS.w, 'basedOn'), NS.w, 'val'),
      isDefault:
        namespacedAttribute(element, NS.w, 'default') === '1' ||
        namespacedAttribute(element, NS.w, 'default') === 'true',
      numId: numPr ? namespacedAttribute(firstChild(numPr, NS.w, 'numId'), NS.w, 'val') : '',
      ilvl: numPr ? namespacedAttribute(firstChild(numPr, NS.w, 'ilvl'), NS.w, 'val') : '',
    };
    styleBook.styles.set(id, style);
    if (style.type === 'paragraph' && style.isDefault) styleBook.defaultParagraphStyle = id;
  }
  return styleBook;
}

function styleChain(styleBook: StyleBook, styleId: string): Style[] {
  const chain: Style[] = [];
  const seen = new Set<string>();
  let current = styleId || styleBook.defaultParagraphStyle || 'Normal';
  while (current && !seen.has(current)) {
    seen.add(current);
    const style = styleBook.styles.get(current);
    if (!style) break;
    chain.push(style);
    current = style.basedOn;
  }
  return chain;
}

function headingLevelFor(styleBook: StyleBook, styleId: string): number {
  for (const style of styleChain(styleBook, styleId)) {
    const nameMatch = /^heading ([1-6])$/i.exec(style.name.trim());
    if (nameMatch) return Number(nameMatch[1]);
    const idMatch = /^heading([1-6])$/i.exec(style.id);
    if (idMatch) return Number(idMatch[1]);
  }
  return 0;
}

function readNumbering(zip: Record<string, Uint8Array>, relationships: Map<string, Relationship>): Numbering {
  const numbering: Numbering = { abstracts: new Map(), nums: new Map() };
  const relationship = findRelationship(relationships, '/numbering');
  const bytes = relationship
    ? zip[partPathFromWordTarget(relationship.target)]
    : zip['word/numbering.xml'];
  if (!bytes) return numbering;
  const document = parseXml(bytes);
  for (const abstractElement of descendants(document, NS.w, 'abstractNum')) {
    const id = namespacedAttribute(abstractElement, NS.w, 'abstractNumId');
    const levels = new Map<number, { numFmt: string; start: number }>();
    for (const levelElement of childNamed(abstractElement, NS.w, 'lvl')) {
      const ilvl = Number(namespacedAttribute(levelElement, NS.w, 'ilvl') || 0);
      const startText = namespacedAttribute(firstChild(levelElement, NS.w, 'start'), NS.w, 'val');
      const start = startText === '' ? 1 : Number(startText);
      levels.set(ilvl, {
        numFmt: namespacedAttribute(firstChild(levelElement, NS.w, 'numFmt'), NS.w, 'val'),
        start: Number.isFinite(start) ? start : 1,
      });
    }
    numbering.abstracts.set(id, levels);
  }
  for (const numElement of descendants(document, NS.w, 'num')) {
    const id = namespacedAttribute(numElement, NS.w, 'numId');
    const overrides = new Map<number, number>();
    for (const override of childNamed(numElement, NS.w, 'lvlOverride')) {
      const ilvl = Number(namespacedAttribute(override, NS.w, 'ilvl') || 0);
      const startOverride = firstChild(override, NS.w, 'startOverride');
      if (startOverride) {
        overrides.set(ilvl, Number(namespacedAttribute(startOverride, NS.w, 'val') || 1));
      }
    }
    numbering.nums.set(id, {
      abstractId: namespacedAttribute(firstChild(numElement, NS.w, 'abstractNumId'), NS.w, 'val'),
      overrides,
    });
  }
  return numbering;
}

class DocxExtractor {
  private readonly zip: Record<string, Uint8Array>;
  private readonly relationships: Map<string, Relationship>;
  private readonly styleBook: StyleBook;
  private readonly numbering: Numbering;
  private readonly source: string;
  private readonly blocks: Block[] = [];
  readonly diagnostics: Diagnostic[] = [];
  readonly references: PendingExtracted[] = [];
  private readonly listCounters = new Map<string, number>();
  private paragraphIndex = 0;
  private tableIndex = 0;

  constructor(options: {
    zip: Record<string, Uint8Array>;
    relationships: Map<string, Relationship>;
    styleBook: StyleBook;
    numbering: Numbering;
    source: string;
  }) {
    this.zip = options.zip;
    this.relationships = options.relationships;
    this.styleBook = options.styleBook;
    this.numbering = options.numbering;
    this.source = options.source;
  }

  private diagnose(code: string, message: string, location?: Location) {
    const diagnostic: Diagnostic = {
      severity: BLOCKING_CODES[code] ? 'error' : 'warning',
      code,
      message,
      source: this.source,
    };
    if (location?.paragraph) diagnostic.paragraph = location.paragraph;
    if (location?.table) diagnostic.table = location.table;
    this.diagnostics.push(diagnostic);
  }

  private diagnoseEquation(context?: InlineContext) {
    this.diagnose(
      'UNSUPPORTED_EQUATION',
      '存在公式对象，首版不支持转换为 Markdown。',
      context ? this.locationFor(context) : undefined,
    );
  }

  private nextParagraph() {
    this.paragraphIndex += 1;
    return this.paragraphIndex;
  }

  private locationFor(context: { paragraphNumber?: number; tableNumber?: number }): Location | undefined {
    const location: Location = {};
    if (context.paragraphNumber) location.paragraph = context.paragraphNumber;
    if (context.tableNumber) location.table = context.tableNumber;
    return Object.keys(location).length > 0 ? location : undefined;
  }

  private appendText(
    events: InlineEvent[],
    text: string,
    format: RunFormat,
    context: { linkUrl?: string | null },
  ) {
    if (!text) return;
    events.push({ type: 'text', text, ...format, url: context.linkUrl ?? null });
  }

  private walkInlineChildren(parent: XmlNode, events: InlineEvent[], context: InlineContext) {
    for (const element of childElements(parent)) {
      this.walkInlineElement(element, events, context);
    }
  }

  private walkInlineElement(element: XmlNode, events: InlineEvent[], context: InlineContext) {
    if (element.namespaceURI === NS.w) {
      switch (element.localName) {
        case 'pPr':
        case 'bookmarkStart':
        case 'bookmarkEnd':
        case 'proofErr':
        case 'commentRangeStart':
        case 'commentRangeEnd':
          return;
        case 'r':
          this.walkRun(element, events, context);
          return;
        case 'hyperlink':
          this.walkHyperlink(element, events, context);
          return;
        case 'ins':
          this.diagnose(
            'UNSUPPORTED_REVISION',
            '存在修订插入内容，首版不支持转换修订记录。',
            this.locationFor(context),
          );
          this.walkInlineChildren(element, events, context);
          return;
        case 'del':
          this.diagnose(
            'UNSUPPORTED_REVISION',
            '存在修订删除内容，首版不支持转换修订记录。',
            this.locationFor(context),
          );
          return;
        case 'moveTo':
          this.diagnose(
            'UNSUPPORTED_REVISION',
            '存在移动修订内容，首版不支持转换修订记录。',
            this.locationFor(context),
          );
          this.walkInlineChildren(element, events, context);
          return;
        case 'moveFrom':
          this.diagnose(
            'UNSUPPORTED_REVISION',
            '存在移动修订内容，首版不支持转换修订记录。',
            this.locationFor(context),
          );
          return;
        case 'sdt': {
          const content = firstChild(element, NS.w, 'sdtContent');
          if (content) this.walkInlineChildren(content, events, context);
          return;
        }
        case 'smartTag':
        case 'customXml':
        case 'fldSimple':
          this.walkInlineChildren(element, events, context);
          return;
        default:
          return;
      }
    }
    if (element.namespaceURI === NS.mc && element.localName === 'AlternateContent') {
      const branch = alternateBranch(element);
      if (branch) this.walkInlineChildren(branch, events, context);
      return;
    }
    if (
      element.namespaceURI === NS.m &&
      (element.localName === 'oMath' || element.localName === 'oMathPara')
    ) {
      this.diagnoseEquation(context);
    }
  }

  private walkRun(run: XmlNode, events: InlineEvent[], context: InlineContext) {
    this.walkRunChildren(run, readRunFormat(run), events, context);
  }

  private walkRunChildren(
    container: XmlNode,
    format: RunFormat,
    events: InlineEvent[],
    context: InlineContext,
  ) {
    for (const element of childElements(container)) {
      this.walkRunChild(element, format, events, context);
    }
  }

  private walkRunChild(
    element: XmlNode,
    format: RunFormat,
    events: InlineEvent[],
    context: InlineContext,
  ) {
    if (element.namespaceURI === NS.w) {
      switch (element.localName) {
        case 'rPr':
        case 'fldChar':
        case 'instrText':
        case 'delText':
        case 'lastRenderedPageBreak':
        case 'bookmarkStart':
        case 'bookmarkEnd':
        case 'proofErr':
          return;
        case 't':
          this.appendText(events, element.textContent ?? '', format, context);
          return;
        case 'tab':
          this.appendText(events, ' ', format, context);
          return;
        case 'br':
        case 'cr':
          this.appendText(events, '\n', format, context);
          return;
        case 'noBreakHyphen':
          this.appendText(events, '-', format, context);
          return;
        case 'drawing':
          this.processDrawing(element, events, context);
          return;
        case 'pict':
          this.processPict(element, events, context);
          return;
        case 'object':
          this.diagnose(
            'UNSUPPORTED_OBJECT',
            '存在嵌入对象，首版不支持转换为 Markdown。',
            this.locationFor(context),
          );
          return;
        case 'footnoteReference':
        case 'endnoteReference':
          this.diagnose(
            'UNSUPPORTED_FOOTNOTE',
            '存在脚注或尾注引用，首版不支持转换。',
            this.locationFor(context),
          );
          return;
        case 'commentReference':
          this.diagnose(
            'UNSUPPORTED_COMMENT',
            '存在批注引用，首版不支持转换。',
            this.locationFor(context),
          );
          return;
        default:
          return;
      }
    }
    if (element.namespaceURI === NS.mc && element.localName === 'AlternateContent') {
      const branch = alternateBranch(element);
      if (branch) this.walkRunChildren(branch, format, events, context);
      return;
    }
    if (
      element.namespaceURI === NS.m &&
      (element.localName === 'oMath' || element.localName === 'oMathPara')
    ) {
      this.diagnoseEquation(context);
    }
  }

  private walkHyperlink(element: XmlNode, events: InlineEvent[], context: InlineContext) {
    const relationshipId = namespacedAttribute(element, NS.r, 'id');
    const anchor = namespacedAttribute(element, NS.w, 'anchor');
    let url: string | null = null;
    if (relationshipId) {
      const relationship = this.relationships.get(relationshipId);
      if (relationship?.target) url = relationship.target;
      else {
        this.diagnose(
          'LINK_UNCERTAIN',
          `无法解析超链接关系 ${relationshipId}。`,
          this.locationFor(context),
        );
      }
    } else if (anchor) {
      url = `#${anchor}`;
    }
    this.walkInlineChildren(element, events, { ...context, linkUrl: url });
  }

  private processDrawing(drawingElement: XmlNode, events: InlineEvent[], context: InlineContext) {
    const containers = childElements(drawingElement).filter(
      (element) =>
        element.namespaceURI === NS.wp &&
        (element.localName === 'inline' || element.localName === 'anchor'),
    );
    for (const container of containers) {
      const kind = container.localName === 'anchor' ? 'floating' : 'inline';
      const textBoxContents = descendants(container, NS.w, 'txbxContent').filter(
        (node) => !hasAncestorBetween(node, NS.w, 'txbxContent', container),
      );
      for (const textBoxContent of textBoxContents) {
        this.processTextBox(textBoxContent, events, context);
      }
      const blips = descendants(container, NS.a, 'blip').filter(
        (node) => !hasAncestorBetween(node, NS.w, 'txbxContent', container),
      );
      for (const blip of blips) {
        const relationshipId = namespacedAttribute(blip, NS.r, 'embed');
        if (!relationshipId) {
          this.diagnose('IMAGE_MISSING', '图片缺少嵌入关系标识。', this.locationFor(context));
          continue;
        }
        const relationship = this.relationships.get(relationshipId);
        if (!relationship) {
          this.diagnose(
            'IMAGE_MISSING',
            `无法解析图片关系 ${relationshipId}。`,
            this.locationFor(context),
          );
          continue;
        }
        const partPath = partPathFromWordTarget(relationship.target);
        const bytes = this.zip[partPath];
        if (!bytes) {
          this.diagnose('IMAGE_MISSING', `找不到图片文件 ${partPath}。`, this.locationFor(context));
          continue;
        }
        const name = basename(partPath);
        const docPr = firstChild(container, NS.wp, 'docPr');
        const alt = attribute(docPr, 'descr') || attribute(docPr, 'title');
        const placeholder = `__docx__/${name}`;
        this.references.push({ reference: name, placeholder, filename: name, kind: 'image', bytes });
        if (kind === 'floating') {
          this.diagnose(
            'FLOATING_IMAGE',
            `浮动图片 ${name} 已提取，但浮动位置与环绕方式降级为正文图片。`,
            this.locationFor(context),
          );
        }
        events.push({
          type: 'image',
          markdown: `![${escapeLinkLabel(alt)}](${placeholder})`,
        });
      }
      if (textBoxContents.length === 0 && blips.length === 0) {
        const graphicData = descendants(container, NS.a, 'graphicData')[0];
        this.diagnose(
          'UNSUPPORTED_GRAPHIC',
          `不支持的图形对象：${attribute(graphicData, 'uri') || '未知类型'}。`,
          this.locationFor(context),
        );
      }
    }
  }

  private processPict(pictElement: XmlNode, events: InlineEvent[], context: InlineContext) {
    const textBoxContents = descendants(pictElement, NS.w, 'txbxContent');
    for (const textBoxContent of textBoxContents) {
      this.processTextBox(textBoxContent, events, context);
    }
    if (textBoxContents.length === 0) {
      const imageData = descendants(pictElement, NS.v, 'imagedata');
      if (imageData.length > 0) {
        this.diagnose(
          'UNSUPPORTED_GRAPHIC',
          '存在未通过 DrawingML 表示的 VML 图片。',
          this.locationFor(context),
        );
      }
    }
  }

  private processTextBox(textBoxContent: XmlNode, events: InlineEvent[], context: InlineContext) {
    const depth = context.textBoxDepth ?? 0;
    if (depth > 1) {
      this.diagnose('TEXT_BOX', '嵌套文本框内容已忽略。', this.locationFor(context));
      return;
    }
    const lines: { text: string; markdown: string }[] = [];
    const collect = (container: XmlNode) => {
      for (const child of childElements(container)) {
        if (child.namespaceURI !== NS.w) continue;
        if (child.localName === 'p') {
          const paragraphEvents: InlineEvent[] = [];
          this.walkInlineChildren(child, paragraphEvents, {
            ...context,
            textBoxDepth: depth + 1,
          });
          const rendered = this.renderInlineEvents(paragraphEvents, { includeBlocksAsText: true });
          if (rendered.text.trim() !== '' || rendered.markdown.trim() !== '') {
            lines.push({ text: rendered.text.trim(), markdown: rendered.markdown.trim() });
          }
        } else if (child.localName === 'tbl') {
          const plain = this.collectPlainText(child);
          if (plain) lines.push({ text: plain, markdown: escapeMarkdownInline(plain) });
        } else if (child.localName === 'sdt') {
          const content = firstChild(child, NS.w, 'sdtContent');
          if (content) collect(content);
        }
      }
    };
    collect(textBoxContent);
    if (lines.length === 0) return;
    const text = lines.map((line) => line.text).join('\n');
    const markdown = lines
      .map((line) => `> ${line.markdown.replaceAll('\n', '\n> ')}`)
      .join('\n');
    this.diagnose(
      'TEXT_BOX',
      `文本框内容已按引用段落保留并标记降级：${text.slice(0, 24)}`,
      this.locationFor(context),
    );
    events.push({ type: 'block', block: { kind: 'textbox', markdown, text } });
  }

  private formatSegment(event: TextEvent): string {
    let value = escapeMarkdownInline(event.text);
    if (event.strikethrough) value = `~~${value}~~`;
    if (event.underline) value = `<u>${value}</u>`;
    if (event.italic) value = `*${value}*`;
    if (event.bold) value = `**${value}**`;
    return value;
  }

  private renderInlineEvents(events: readonly InlineEvent[], options: { includeBlocksAsText?: boolean } = {}) {
    let markdown = '';
    let text = '';
    let index = 0;
    while (index < events.length) {
      const event = events[index];
      if (event.type === 'text') {
        if (event.url) {
          let cursor = index;
          let labelMarkdown = '';
          let labelText = '';
          for (;;) {
            const candidate = events[cursor];
            if (!candidate || candidate.type !== 'text' || candidate.url !== event.url) break;
            labelMarkdown += this.formatSegment(candidate);
            labelText += candidate.text;
            cursor += 1;
          }
          markdown += `[${labelMarkdown}](${markdownDestination(event.url)})`;
          text += labelText;
          index = cursor;
        } else {
          markdown += this.formatSegment(event);
          text += event.text;
          index += 1;
        }
      } else if (event.type === 'image') {
        markdown += event.markdown;
        index += 1;
      } else if (event.type === 'block') {
        if (options.includeBlocksAsText) {
          text += (text ? '\n' : '') + event.block.text;
          markdown += (markdown ? '\n' : '') + event.block.markdown;
        }
        index += 1;
      } else {
        index += 1;
      }
    }
    return { markdown, text };
  }

  private listInfoFor(paragraphProperties: XmlNode | null, styleId: string): ListInfo | null {
    let numId = '';
    let ilvlText = '';
    const directNumPr = firstChild(paragraphProperties, NS.w, 'numPr');
    if (directNumPr) {
      numId = namespacedAttribute(firstChild(directNumPr, NS.w, 'numId'), NS.w, 'val');
      ilvlText = namespacedAttribute(firstChild(directNumPr, NS.w, 'ilvl'), NS.w, 'val');
    }
    if (!numId) {
      for (const style of styleChain(this.styleBook, styleId)) {
        if (style.numId) {
          numId = style.numId;
          ilvlText = style.ilvl;
          break;
        }
      }
    }
    if (!numId || numId === '0') return null;
    const ilvl = ilvlText === '' ? 0 : Number(ilvlText);
    const num = this.numbering.nums.get(numId);
    const abstractLevels = num ? this.numbering.abstracts.get(num.abstractId) : null;
    const definition = abstractLevels?.get(ilvl) ?? null;
    const numFmt = definition?.numFmt || 'bullet';
    const ordered = numFmt !== 'bullet' && numFmt !== 'none';
    const start = num?.overrides.get(ilvl) ?? definition?.start ?? 1;
    return { numId, level: Number.isFinite(ilvl) ? ilvl : 0, ordered, start };
  }

  private nextListMarker(listInfo: ListInfo): string {
    if (!listInfo.ordered) return '- ';
    const key = `${listInfo.numId}:${listInfo.level}`;
    let value = this.listCounters.get(key);
    value = value === undefined ? listInfo.start : value + 1;
    this.listCounters.set(key, value);
    for (const existingKey of [...this.listCounters.keys()]) {
      const [numId, ilvl] = existingKey.split(':');
      if (numId === listInfo.numId && Number(ilvl) > listInfo.level) {
        this.listCounters.delete(existingKey);
      }
    }
    return `${value}. `;
  }

  private processParagraphBlock(paragraph: XmlNode) {
    const paragraphNumber = this.nextParagraph();
    const properties = firstChild(paragraph, NS.w, 'pPr');
    const markProperties = firstChild(properties, NS.w, 'rPr');
    for (const revision of childElements(markProperties)) {
      if (
        revision.namespaceURI === NS.w &&
        ['ins', 'del', 'moveFrom', 'moveTo'].includes(revision.localName ?? '')
      ) {
        this.diagnose(
          'UNSUPPORTED_REVISION',
          '存在段落标记修订，首版不支持转换修订记录。',
          { paragraph: paragraphNumber },
        );
      }
    }
    const styleId = namespacedAttribute(firstChild(properties, NS.w, 'pStyle'), NS.w, 'val');
    const headingLevel = headingLevelFor(this.styleBook, styleId);
    const listInfo = headingLevel > 0 ? null : this.listInfoFor(properties, styleId);
    const events: InlineEvent[] = [];
    this.walkInlineChildren(paragraph, events, { paragraphNumber });
    const blocks: Block[] = [];
    let pending: InlineEvent[] = [];
    const flush = () => {
      if (pending.length === 0) return;
      const rendered = this.renderInlineEvents(pending);
      const hasText = rendered.text.trim() !== '';
      const hasImage = pending.some((event) => event.type === 'image');
      if (!hasText && !hasImage) {
        pending = [];
        return;
      }
      if (headingLevel > 0) {
        const headingText = rendered.text.trim();
        blocks.push({
          kind: 'heading',
          markdown: `${'#'.repeat(headingLevel)} ${rendered.markdown.trim()}`,
          text: headingText,
        });
      } else if (listInfo) {
        const marker = this.nextListMarker(listInfo);
        const indent = '  '.repeat(listInfo.level);
        const text = rendered.text.trim();
        blocks.push({
          kind: 'list',
          markdown: `${indent}${marker}${rendered.markdown.trim()}`,
          text,
        });
      } else {
        blocks.push({
          kind: 'paragraph',
          markdown: rendered.markdown.trim(),
          text: rendered.text,
        });
      }
      pending = [];
    };
    for (const event of events) {
      if (event.type === 'block') {
        flush();
        blocks.push(event.block);
      } else {
        pending.push(event);
      }
    }
    flush();
    this.blocks.push(...blocks);
  }

  private collectPlainText(element: XmlNode): string {
    return (element.textContent ?? '').replace(/\s+/g, ' ').trim();
  }

  private extractCellContent(cell: XmlNode, context: { paragraphNumber?: number; tableNumber?: number }) {
    const textParts: string[] = [];
    const markdownParts: string[] = [];
    let hasNestedTable = false;
    const visit = (element: XmlNode) => {
      for (const child of childElements(element)) {
        if (child.namespaceURI !== NS.w) continue;
        if (child.localName === 'p') {
          const paragraphNumber = this.nextParagraph();
          const events: InlineEvent[] = [];
          this.walkInlineChildren(child, events, { paragraphNumber, tableNumber: context.tableNumber });
          const rendered = this.renderInlineEvents(events);
          if (rendered.text.trim() !== '' || rendered.markdown.trim() !== '') {
            textParts.push(rendered.text.trim());
            markdownParts.push(rendered.markdown.trim());
          }
        } else if (child.localName === 'tbl') {
          hasNestedTable = true;
          const nestedText = this.collectPlainText(child);
          if (nestedText) {
            textParts.push(nestedText);
            markdownParts.push(nestedText);
          }
        } else if (child.localName === 'sdt') {
          const content = firstChild(child, NS.w, 'sdtContent');
          if (content) visit(content);
        }
      }
    };
    visit(cell);
    return { textParts, markdownParts, hasNestedTable };
  }

  private processTable(table: XmlNode, inheritedContext: InlineContext = {}) {
    const tableNumber = (this.tableIndex += 1);
    const context: InlineContext = { ...inheritedContext, tableNumber };
    const rows: Array<Array<{ text: string; markdown: string; gridSpan: number; vMerge: string | null }>> = [];
    let complex = false;
    let hasNestedTable = false;
    const mergeValues = new Map<number, { text: string; markdown: string }>();
    for (const rowElement of childNamed(table, NS.w, 'tr')) {
      const rowProperties = firstChild(rowElement, NS.w, 'trPr');
      for (const revision of childElements(rowProperties)) {
        if (
          revision.namespaceURI === NS.w &&
          ['ins', 'del', 'moveFrom', 'moveTo'].includes(revision.localName ?? '')
        ) {
          this.diagnose(
            'UNSUPPORTED_REVISION',
            '存在表格行修订，首版不支持转换修订记录。',
            { table: tableNumber },
          );
        }
      }
      const logicalCells: Array<{
        text: string; markdown: string; gridSpan: number; vMerge: string | null;
      }> = [];
      let gridColumn = 0;
      const cellElements = childNamed(rowElement, NS.w, 'tc');
      if (cellElements.length === 0) continue;
      for (const cellElement of cellElements) {
        const cellProperties = firstChild(cellElement, NS.w, 'tcPr');
        const spanText = namespacedAttribute(firstChild(cellProperties, NS.w, 'gridSpan'), NS.w, 'val');
        const gridSpan = spanText === '' ? 1 : Math.max(1, Number(spanText) || 1);
        if (gridSpan > 1) complex = true;
        const vMergeElement = firstChild(cellProperties, NS.w, 'vMerge');
        let vMerge: string | null = null;
        if (vMergeElement) {
          vMerge = namespacedAttribute(vMergeElement, NS.w, 'val') === 'restart' ? 'restart' : 'continue';
          complex = true;
        }
        const content = this.extractCellContent(cellElement, context);
        if (content.hasNestedTable) hasNestedTable = true;
        const cellText = content.textParts.join('\n').trim();
        const cellMarkdown = content.markdownParts.join('<br>').trim();
        let value = cellText;
        let markdownValue = cellMarkdown;
        if (vMerge === 'continue') {
          const previous = mergeValues.get(gridColumn) ?? { text: '', markdown: '' };
          value = cellText || previous.text;
          markdownValue = cellMarkdown || previous.markdown;
        } else {
          mergeValues.set(gridColumn, { text: value, markdown: markdownValue });
        }
        logicalCells.push({ text: value, markdown: markdownValue, gridSpan, vMerge });
        gridColumn += gridSpan;
      }
      rows.push(logicalCells);
    }
    if (hasNestedTable) complex = true;
    const cellCounts = new Set(rows.map((row) => row.length));
    const gridWidths = new Set(rows.map((row) => row.reduce((sum, cell) => sum + cell.gridSpan, 0)));
    if (cellCounts.size > 1 || gridWidths.size > 1) complex = true;

    const textRows = rows.map((row) => row.map((cell) => cell.text));
    const markdownRows = rows.map((row) => row.map((cell) => cell.markdown));
    let markdown = '';
    if (!complex && markdownRows.length > 0) {
      const header = markdownRows[0].map(escapeTableCell);
      const separator = markdownRows[0].map(() => '---');
      const bodyRows = markdownRows.slice(1).map((row) => `| ${row.map(escapeTableCell).join(' | ')} |`);
      markdown = [`| ${header.join(' | ')} |`, `| ${separator.join(' | ')} |`, ...bodyRows].join('\n');
    } else {
      markdown = markdownRows.map((row) => `- ${row.filter((cell) => cell !== '').join(' / ')}`).join('\n');
    }
    const text = textRows.flat().join('\n');
    this.blocks.push({ kind: 'table', markdown, text });
    if (complex) {
      this.diagnose(
        'COMPLEX_TABLE',
        '表格包含合并单元格、嵌套表格或不规则列，已按行降级为列表。',
        { table: tableNumber },
      );
    }
  }

  private processBlockElement(element: XmlNode) {
    if (element.namespaceURI === NS.w) {
      switch (element.localName) {
        case 'p':
          this.processParagraphBlock(element);
          return;
        case 'tbl':
          this.processTable(element);
          return;
        case 'sdt': {
          const content = firstChild(element, NS.w, 'sdtContent');
          if (content) {
            for (const child of childElements(content)) this.processBlockElement(child);
          }
          return;
        }
        case 'ins':
        case 'moveTo':
          this.diagnose('UNSUPPORTED_REVISION', '存在修订插入内容，首版不支持转换修订记录。');
          for (const child of childElements(element)) this.processBlockElement(child);
          return;
        case 'del':
        case 'moveFrom':
          this.diagnose('UNSUPPORTED_REVISION', '存在修订删除内容，首版不支持转换修订记录。');
          return;
        case 'sectPr':
        case 'bookmarkStart':
        case 'bookmarkEnd':
        case 'proofErr':
          return;
        default:
          return;
      }
    }
    if (
      element.namespaceURI === NS.m &&
      (element.localName === 'oMath' || element.localName === 'oMathPara')
    ) {
      this.diagnoseEquation();
      return;
    }
    if (element.namespaceURI === NS.mc && element.localName === 'AlternateContent') {
      const branch = alternateBranch(element);
      if (branch) {
        for (const child of childElements(branch)) this.processBlockElement(child);
      }
    }
  }

  walkBody(body: XmlNode) {
    for (const element of childElements(body)) this.processBlockElement(element);
  }

  documentTitle(fallback: string): string {
    return this.blocks.find((block) => block.kind === 'heading' && block.text.trim())?.text.trim() || fallback;
  }

  documentSummary(title: string): string {
    const paragraph = this.blocks.find((block) => block.kind === 'paragraph' && block.text.trim());
    return summarize(paragraph?.text.trim() ?? '', title);
  }

  documentMarkdown(): string {
    let markdown = '';
    for (const [index, block] of this.blocks.entries()) {
      if (index > 0) {
        const previous = this.blocks[index - 1];
        markdown += block.kind === 'list' && previous.kind === 'list' ? '\n' : '\n\n';
      }
      markdown += block.markdown;
    }
    return markdown;
  }
}

interface InlineContext {
  paragraphNumber?: number;
  tableNumber?: number;
  linkUrl?: string | null;
  textBoxDepth?: number;
}

export async function readDocx(bytes: Uint8Array, source: string): Promise<Conversion> {
  const fallback = basename(source, extname(source)) || source;
  let expandedBytes = 0;
  try {
    // Central-directory pass: sum every entry without decompressing any payload.
    unzipSync(new Uint8Array(bytes), {
      filter: (file) => {
        expandedBytes += file.originalSize;
        return false;
      },
    });
  } catch (error) {
    return failedConversion(
      source, 'docx', 'CORRUPT_DOCX',
      `无法作为 DOCX 压缩包打开：${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (expandedBytes > IMPORT_LIMITS.maxDocxExpandedBytes) {
    return failedConversion(
      source, 'docx', 'DOCX_EXPANDED_TOO_LARGE',
      `DOCX 解压后内容为 ${expandedBytes} 字节，超过上限 ${IMPORT_LIMITS.maxDocxExpandedBytes} 字节。`,
      { limitBytes: IMPORT_LIMITS.maxDocxExpandedBytes, actualBytes: expandedBytes },
    );
  }
  let zip: Record<string, Uint8Array>;
  try {
    zip = unzipSync(new Uint8Array(bytes));
  } catch (error) {
    return failedConversion(
      source, 'docx', 'CORRUPT_DOCX',
      `无法作为 DOCX 压缩包打开：${error instanceof Error ? error.message : String(error)}`,
    );
  }
  try {
    const documentBytes = zip['word/document.xml'];
    if (!documentBytes) throw new Error('缺少 word/document.xml');
    const document = parseXml(documentBytes);
    const body = firstChild(document.documentElement, NS.w, 'body');
    if (!body) throw new Error('缺少 w:body');
    const relationships = readRelationships(zip, 'word/_rels/document.xml.rels');
    const styleBook = readStyles(zip, relationships);
    const numbering = readNumbering(zip, relationships);
    const extractor = new DocxExtractor({ zip, relationships, styleBook, numbering, source });
    extractor.walkBody(body);
    const markdown = extractor.documentMarkdown();
    const title = extractor.documentTitle(fallback);
    const summary = extractor.documentSummary(title);
    const references: ExtractedReference[] = extractor.references
      .map((item) => ({ ...item, line: lineForPlaceholder(markdown, item.placeholder) }))
      .sort((left, right) => left.line - right.line);
    return {
      markdown,
      title,
      summary,
      encoding: 'docx',
      references,
      diagnostics: extractor.diagnostics,
    };
  } catch (error) {
    return failedConversion(
      source, 'docx', 'CORRUPT_DOCX',
      `无法解析 DOCX：${error instanceof Error ? error.message : String(error)}`,
    );
  }
}
