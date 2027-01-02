import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { DOMParser } from '@xmldom/xmldom';
import { emptyStructure, imageProfile } from '../lib/shared.mjs';

const NS = {
  w: 'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
  r: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
  wp: 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing',
  a: 'http://schemas.openxmlformats.org/drawingml/2006/main',
  mc: 'http://schemas.openxmlformats.org/markup-compatibility/2006',
  m: 'http://schemas.openxmlformats.org/officeDocument/2006/math',
  v: 'urn:schemas-microsoft-com:vml',
};

function parseXml(bytes) {
  const errors = [];
  const document = new DOMParser({
    onError: (level, message) => {
      if (level !== 'warning') errors.push(message);
    },
  }).parseFromString(strFromU8(bytes), 'text/xml');
  if (errors.length > 0) throw new Error(errors[0]);
  return document;
}

function isElement(node) {
  return node?.nodeType === 1;
}

function childElements(node) {
  return Array.from(node?.childNodes ?? []).filter(isElement);
}

function childNamed(node, namespace, localName) {
  return childElements(node).filter(
    (element) => element.namespaceURI === namespace && element.localName === localName,
  );
}

function firstChild(node, namespace, localName) {
  return childNamed(node, namespace, localName)[0] ?? null;
}

function descendants(node, namespace, localName) {
  return Array.from(node.getElementsByTagNameNS(namespace, localName));
}

function attribute(element, name) {
  if (!element) return '';
  const value = element.getAttribute(name);
  return value === null || value === undefined ? '' : value;
}

function namespacedAttribute(element, namespace, localName) {
  if (!element) return '';
  const value = element.getAttributeNS(namespace, localName);
  return value === null || value === undefined ? '' : value;
}

function onOffProperty(element) {
  if (!element) return false;
  const value = namespacedAttribute(element, NS.w, 'val').toLowerCase();
  return value === '' || !['0', 'false', 'off'].includes(value);
}

function underlineProperty(element) {
  if (!element) return false;
  return namespacedAttribute(element, NS.w, 'val').toLowerCase() !== 'none';
}

function readRunFormat(run) {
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

function escapeMarkdownInline(text) {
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

function escapeLinkLabel(text) {
  return text.replaceAll('\\', '\\\\').replaceAll('[', '\\[').replaceAll(']', '\\]');
}

function escapeTableCell(value) {
  return value.replaceAll('|', '\\|').replaceAll('\n', '<br>');
}

function partPathFromWordTarget(target) {
  if (target.startsWith('/')) return target.slice(1);
  const parts = ['word'];
  for (const part of target.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') parts.pop();
    else parts.push(part);
  }
  return parts.join('/');
}

function readRelationships(zip, path) {
  const relationships = new Map();
  const bytes = zip[path];
  if (!bytes) return relationships;
  const document = parseXml(bytes);
  for (const element of childElements(document.documentElement)) {
    if (element.localName !== 'Relationship') continue;
    relationships.set(attribute(element, 'Id'), {
      target: attribute(element, 'Target'),
      type: attribute(element, 'Type'),
      external: attribute(element, 'TargetMode') === 'External',
    });
  }
  return relationships;
}

function findRelationship(relationships, typeSuffix) {
  return [...relationships.values()].find((relationship) => relationship.type.endsWith(typeSuffix));
}

function readStyles(zip, relationships) {
  const styleBook = { styles: new Map(), defaultParagraphStyle: null };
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
    const outlineLevelText = namespacedAttribute(
      firstChild(properties, NS.w, 'outlineLvl'),
      NS.w,
      'val',
    );
    const style = {
      id,
      type: namespacedAttribute(element, NS.w, 'type'),
      name: namespacedAttribute(firstChild(element, NS.w, 'name'), NS.w, 'val'),
      basedOn: namespacedAttribute(firstChild(element, NS.w, 'basedOn'), NS.w, 'val'),
      isDefault:
        namespacedAttribute(element, NS.w, 'default') === '1' ||
        namespacedAttribute(element, NS.w, 'default') === 'true',
      outlineLevel: outlineLevelText === '' ? null : Number(outlineLevelText),
      numId: numPr ? namespacedAttribute(firstChild(numPr, NS.w, 'numId'), NS.w, 'val') : '',
      ilvl: numPr ? namespacedAttribute(firstChild(numPr, NS.w, 'ilvl'), NS.w, 'val') : '',
    };
    styleBook.styles.set(id, style);
    if (style.type === 'paragraph' && style.isDefault) styleBook.defaultParagraphStyle = id;
  }
  return styleBook;
}

function styleChain(styleBook, styleId) {
  const chain = [];
  const seen = new Set();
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

function headingLevelFor(styleBook, styleId) {
  for (const style of styleChain(styleBook, styleId)) {
    const nameMatch = /^heading ([1-6])$/i.exec(style.name.trim());
    if (nameMatch) return Number(nameMatch[1]);
    const idMatch = /^heading([1-6])$/i.exec(style.id);
    if (idMatch) return Number(idMatch[1]);
  }
  return 0;
}

function readNumbering(zip, relationships) {
  const numbering = { abstracts: new Map(), nums: new Map() };
  const relationship = findRelationship(relationships, '/numbering');
  const bytes = relationship
    ? zip[partPathFromWordTarget(relationship.target)]
    : zip['word/numbering.xml'];
  if (!bytes) return numbering;
  const document = parseXml(bytes);
  for (const abstractElement of descendants(document, NS.w, 'abstractNum')) {
    const id = namespacedAttribute(abstractElement, NS.w, 'abstractNumId');
    const levels = new Map();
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
    const overrides = new Map();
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
  constructor({ zip, relationships, styleBook, numbering, source }) {
    this.zip = zip;
    this.relationships = relationships;
    this.styleBook = styleBook;
    this.numbering = numbering;
    this.source = source;
    this.blocks = [];
    this.diagnostics = [];
    this.structure = emptyStructure();
    this.listCounters = new Map();
    this.paragraphIndex = 0;
    this.tableIndex = 0;
  }

  diagnose(code, message, location) {
    this.diagnostics.push({ code, message, ...(location ? { location } : {}) });
  }

  nextParagraph() {
    this.paragraphIndex += 1;
    return this.paragraphIndex;
  }

  locationFor(context) {
    const location = {};
    if (context.paragraphNumber) location.paragraph = context.paragraphNumber;
    if (context.tableNumber) location.table = context.tableNumber;
    return Object.keys(location).length > 0 ? location : undefined;
  }

  recordFormatting(text, format) {
    if (!text || text.trim() === '') return;
    for (const key of ['bold', 'italic', 'underline', 'strikethrough']) {
      if (format[key]) this.structure.formatting[key].push(text);
    }
  }

  appendText(events, text, format, context) {
    if (!text) return;
    events.push({ type: 'text', text, ...format, url: context.linkUrl ?? null });
    if (format.bold || format.italic || format.underline || format.strikethrough) {
      this.recordFormatting(text, format);
    }
  }

  walkInlineChildren(parent, events, context) {
    for (const element of childElements(parent)) {
      this.walkInlineElement(element, events, context);
    }
  }

  walkInlineElement(element, events, context) {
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
      const branch =
        childNamed(element, NS.mc, 'Choice')[0] ?? childNamed(element, NS.mc, 'Fallback')[0];
      if (branch) this.walkInlineChildren(branch, events, context);
      return;
    }
    if (
      element.namespaceURI === NS.m &&
      (element.localName === 'oMath' || element.localName === 'oMathPara')
    ) {
      this.diagnose(
        'UNSUPPORTED_EQUATION',
        '存在公式对象，首版不支持转换为 Markdown。',
        this.locationFor(context),
      );
    }
  }

  walkRun(run, events, context) {
    const format = readRunFormat(run);
    this.walkRunChildren(run, format, events, context);
  }

  walkRunChildren(container, format, events, context) {
    for (const element of childElements(container)) {
      this.walkRunChild(element, format, events, context);
    }
  }

  walkRunChild(element, format, events, context) {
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
      const branch =
        childNamed(element, NS.mc, 'Choice')[0] ?? childNamed(element, NS.mc, 'Fallback')[0];
      if (branch) this.walkRunChildren(branch, format, events, context);
      return;
    }
    if (
      element.namespaceURI === NS.m &&
      (element.localName === 'oMath' || element.localName === 'oMathPara')
    ) {
      this.diagnose(
        'UNSUPPORTED_EQUATION',
        '存在公式对象，首版不支持转换为 Markdown。',
        this.locationFor(context),
      );
    }
  }

  walkHyperlink(element, events, context) {
    const relationshipId = namespacedAttribute(element, NS.r, 'id');
    const anchor = namespacedAttribute(element, NS.w, 'anchor');
    let url = null;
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
    const start = events.length;
    this.walkInlineChildren(element, events, { ...context, linkUrl: url });
    const label = events
      .slice(start)
      .filter((event) => event.type === 'text')
      .map((event) => event.text)
      .join('');
    if (url) this.structure.links.push({ text: label, url });
  }

  processDrawing(drawingElement, events, context) {
    const containers = childElements(drawingElement).filter(
      (element) =>
        element.namespaceURI === NS.wp &&
        (element.localName === 'inline' || element.localName === 'anchor'),
    );
    for (const container of containers) {
      const kind = container.localName === 'anchor' ? 'floating' : 'inline';
      const textBoxContents = descendants(container, NS.w, 'txbxContent');
      for (const textBoxContent of textBoxContents) {
        this.processTextBox(textBoxContent, events, context);
      }
      const blips = descendants(container, NS.a, 'blip');
      for (const blip of blips) {
        const relationshipId = namespacedAttribute(blip, NS.r, 'embed');
        if (!relationshipId) {
          this.diagnose(
            'IMAGE_MISSING',
            '图片缺少嵌入关系标识。',
            this.locationFor(context),
          );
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
          this.diagnose(
            'IMAGE_MISSING',
            `找不到图片文件 ${partPath}。`,
            this.locationFor(context),
          );
          continue;
        }
        const name = basename(partPath);
        const profile = imageProfile(bytes, name);
        const docPr = firstChild(container, NS.wp, 'docPr');
        const alt = attribute(docPr, 'descr') || attribute(docPr, 'title');
        const placeholder = `__docx__/${name}`;
        this.structure.images.push({ ...profile, kind, alt, placeholder });
        if (kind === 'floating') {
          this.diagnose(
            'FLOATING_IMAGE',
            `浮动图片 ${name} 已提取，但浮动位置与环绕方式降级为正文图片。`,
            this.locationFor(context),
          );
        }
        events.push({
          type: 'image',
          name,
          alt,
          placeholder,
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

  processPict(pictElement, events, context) {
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

  processTextBox(textBoxContent, events, context) {
    const depth = context.textBoxDepth ?? 0;
    if (depth > 1) {
      this.diagnose(
        'TEXT_BOX',
        '嵌套文本框内容已忽略。',
        this.locationFor(context),
      );
      return;
    }
    const lines = [];
    for (const paragraph of childNamed(textBoxContent, NS.w, 'p')) {
      const paragraphEvents = [];
      this.walkInlineChildren(paragraph, paragraphEvents, {
        ...context,
        textBoxDepth: depth + 1,
      });
      const rendered = this.renderInlineEvents(paragraphEvents, { includeBlocksAsText: true });
      if (rendered.text.trim() !== '' || rendered.markdown.trim() !== '') {
        lines.push({ text: rendered.text.trim(), markdown: rendered.markdown.trim() });
      }
    }
    if (lines.length === 0) return;
    const text = lines.map((line) => line.text).join('\n');
    const markdown = lines
      .map((line) => `> ${line.markdown.replaceAll('\n', '\n> ')}`)
      .join('\n');
    this.structure.textBoxes.push({ text });
    this.diagnose(
      'TEXT_BOX',
      `文本框内容已按引用段落保留并标记降级：${text.slice(0, 24)}`,
      this.locationFor(context),
    );
    events.push({ type: 'block', block: { kind: 'textbox', markdown, text } });
  }

  formatSegment(event) {
    let value = escapeMarkdownInline(event.text);
    if (event.strikethrough) value = `~~${value}~~`;
    if (event.underline) value = `<u>${value}</u>`;
    if (event.italic) value = `*${value}*`;
    if (event.bold) value = `**${value}**`;
    return value;
  }

  renderInlineEvents(events, options = {}) {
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
          while (
            cursor < events.length &&
            events[cursor].type === 'text' &&
            events[cursor].url === event.url
          ) {
            labelMarkdown += this.formatSegment(events[cursor]);
            labelText += events[cursor].text;
            cursor += 1;
          }
          markdown += `[${labelMarkdown}](${event.url})`;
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

  listInfoFor(paragraphProperties, styleId) {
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
    return { numId, level: Number.isFinite(ilvl) ? ilvl : 0, ordered, numFmt, start };
  }

  nextListMarker(listInfo) {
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

  processParagraphBlock(paragraph) {
    const paragraphNumber = this.nextParagraph();
    const properties = firstChild(paragraph, NS.w, 'pPr');
    const styleId = namespacedAttribute(
      firstChild(properties, NS.w, 'pStyle'),
      NS.w,
      'val',
    );
    const headingLevel = headingLevelFor(this.styleBook, styleId);
    const listInfo = headingLevel > 0 ? null : this.listInfoFor(properties, styleId);
    const events = [];
    this.walkInlineChildren(paragraph, events, { paragraphNumber });
    const blocks = [];
    let pending = [];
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
        this.structure.headings.push({ level: headingLevel, text: headingText });
        blocks.push({
          kind: 'heading',
          markdown: `${'#'.repeat(headingLevel)} ${headingText}`,
          text: headingText,
        });
      } else if (listInfo) {
        const marker = this.nextListMarker(listInfo);
        const indent = '  '.repeat(listInfo.level);
        const text = rendered.text.trim();
        this.structure.lists.push({
          ordered: listInfo.ordered,
          level: listInfo.level,
          text,
        });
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

  collectPlainText(element) {
    return (element.textContent ?? '').replace(/\s+/g, ' ').trim();
  }

  extractCellContent(cell, context) {
    const textParts = [];
    const markdownParts = [];
    let hasNestedTable = false;
    const visit = (element) => {
      for (const child of childElements(element)) {
        if (child.namespaceURI !== NS.w) continue;
        if (child.localName === 'p') {
          const paragraphNumber = this.nextParagraph();
          const events = [];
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

  processTable(table, inheritedContext = {}) {
    const tableNumber = (this.tableIndex += 1);
    const context = { ...inheritedContext, tableNumber };
    const rows = [];
    let complex = false;
    let hasNestedTable = false;
    const mergeValues = new Map();
    for (const rowElement of childNamed(table, NS.w, 'tr')) {
      const logicalCells = [];
      let gridColumn = 0;
      const cellElements = childNamed(rowElement, NS.w, 'tc');
      if (cellElements.length === 0) continue;
      for (const cellElement of cellElements) {
        const cellProperties = firstChild(cellElement, NS.w, 'tcPr');
        const spanText = namespacedAttribute(
          firstChild(cellProperties, NS.w, 'gridSpan'),
          NS.w,
          'val',
        );
        const gridSpan = spanText === '' ? 1 : Math.max(1, Number(spanText) || 1);
        if (gridSpan > 1) complex = true;
        const vMergeElement = firstChild(cellProperties, NS.w, 'vMerge');
        let vMerge = null;
        if (vMergeElement) {
          vMerge =
            namespacedAttribute(vMergeElement, NS.w, 'val') === 'restart' ? 'restart' : 'continue';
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
        logicalCells.push({ text: value, markdown: markdownValue, gridSpan, vMerge, gridColumn });
        gridColumn += gridSpan;
      }
      rows.push(logicalCells);
    }
    if (hasNestedTable) complex = true;
    const cellCounts = new Set(rows.map((row) => row.length));
    const gridWidths = new Set(
      rows.map((row) => row.reduce((sum, cell) => sum + cell.gridSpan, 0)),
    );
    if (cellCounts.size > 1 || gridWidths.size > 1) complex = true;

    const textRows = rows.map((row) => row.map((cell) => cell.text));
    const markdownRows = rows.map((row) => row.map((cell) => cell.markdown));
    let markdown = '';
    if (!complex && markdownRows.length > 0) {
      const header = markdownRows[0].map(escapeTableCell);
      const separator = markdownRows[0].map(() => '---');
      const bodyRows = markdownRows
        .slice(1)
        .map((row) => `| ${row.map(escapeTableCell).join(' | ')} |`);
      markdown = [`| ${header.join(' | ')} |`, `| ${separator.join(' | ')} |`, ...bodyRows].join(
        '\n',
      );
    } else {
      markdown = textRows
        .map((row) => `- ${row.filter((cell) => cell !== '').join(' / ')}`)
        .join('\n');
    }
    const text = textRows.flat().join('\n');
    this.blocks.push({ kind: 'table', markdown, text });
    this.structure.tables.push({ rows: textRows, complex });
    if (complex) {
      this.diagnose(
        'COMPLEX_TABLE',
        '表格包含合并单元格、嵌套表格或不规则列，已按行降级为列表。',
        { table: tableNumber },
      );
    }
  }

  processBlockElement(element) {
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
      this.diagnose('UNSUPPORTED_EQUATION', '存在公式对象，首版不支持转换为 Markdown。');
      return;
    }
    if (element.namespaceURI === NS.mc && element.localName === 'AlternateContent') {
      const branch =
        childNamed(element, NS.mc, 'Choice')[0] ?? childNamed(element, NS.mc, 'Fallback')[0];
      if (branch) {
        for (const child of childElements(branch)) this.processBlockElement(child);
      }
    }
  }

  documentText() {
    return this.blocks
      .map((block) => block.text)
      .filter((value) => value !== '')
      .join('\n');
  }

  documentMarkdown() {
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

  result() {
    const hasUnsupported = this.diagnostics.some(
      (diagnostic) =>
        diagnostic.code.startsWith('UNSUPPORTED_') || diagnostic.code === 'CORRUPT_DOCX',
    );
    const hasDegraded = this.diagnostics.some((diagnostic) =>
      ['FLOATING_IMAGE', 'TEXT_BOX', 'COMPLEX_TABLE', 'IMAGE_MISSING', 'LINK_UNCERTAIN'].includes(
        diagnostic.code,
      ),
    );
    return {
      source: this.source,
      fidelity: hasUnsupported ? 'unsupported' : hasDegraded ? 'degraded' : 'preserved',
      text: this.documentText(),
      markdown: this.documentMarkdown(),
      diagnostics: this.diagnostics,
      structure: this.structure,
    };
  }
}

export async function extractDocument(file) {
  const bytes = await readFile(file);
  const source = basename(file);
  let zip;
  try {
    zip = unzipSync(new Uint8Array(bytes));
  } catch (error) {
    return {
      source,
      fidelity: 'unsupported',
      text: '',
      markdown: '',
      diagnostics: [
        { code: 'CORRUPT_DOCX', message: `无法作为 DOCX 压缩包打开：${error.message}` },
      ],
      structure: emptyStructure(),
    };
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
    const extractor = new DocxExtractor({
      zip,
      relationships,
      styleBook,
      numbering,
      source,
    });
    for (const element of childElements(body)) extractor.processBlockElement(element);
    return extractor.result();
  } catch (error) {
    return {
      source,
      fidelity: 'unsupported',
      text: '',
      markdown: '',
      diagnostics: [{ code: 'CORRUPT_DOCX', message: `无法解析 DOCX：${error.message}` }],
      structure: emptyStructure(),
    };
  }
}
