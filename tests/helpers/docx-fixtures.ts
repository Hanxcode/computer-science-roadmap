import { strToU8, zipSync } from 'fflate';

const NAMESPACES = [
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"',
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"',
  'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"',
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"',
  'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"',
  'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"',
  'xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"',
  'xmlns:v="urn:schemas-microsoft-com:vml"',
  'xmlns:o="urn:schemas-microsoft-com:office:office"',
  'xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"',
].join(' ');

const RELATIONSHIPS_NS = 'http://schemas.openxmlformats.org/package/2006/relationships';

export function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export function relationship(
  id: string,
  type: string,
  target: string,
  external = false,
): string {
  return `<Relationship Id="${escapeXml(id)}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${escapeXml(target)}"${external ? ' TargetMode="External"' : ''}/>`;
}

export function makeDocx(
  bodyXml: string,
  relationships = '',
  extraFiles: Record<string, string | Uint8Array> = {},
): Buffer {
  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '</Types>',
    ),
    'word/document.xml': strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      `<w:document ${NAMESPACES}><w:body>${bodyXml}</w:body></w:document>`,
    ),
    'word/_rels/document.xml.rels': strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      `<Relationships xmlns="${RELATIONSHIPS_NS}">${relationships}</Relationships>`,
    ),
    ...Object.fromEntries(Object.entries(extraFiles).map(([path, content]) => [
      path,
      typeof content === 'string' ? strToU8(content) : content,
    ])),
  };
  return Buffer.from(zipSync(files));
}

export function paragraph(inner: string): string {
  return `<w:p>${inner}</w:p>`;
}

export function textRun(text: string): string {
  return `<w:r><w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r>`;
}

export function inlineDrawingRun(graphic: string, alt = '图形'): string {
  return '<w:r><w:drawing><wp:inline>' +
    `<wp:docPr id="1" name="${escapeXml(alt)}" descr="${escapeXml(alt)}"/>` +
    `<a:graphic>${graphic}</a:graphic>` +
    '</wp:inline></w:drawing></w:r>';
}

export function pictureGraphic(relationshipId: string): string {
  return '<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
    '<pic:pic><pic:blipFill>' +
    `<a:blip r:embed="${escapeXml(relationshipId)}"/>` +
    '</pic:blipFill></pic:pic></a:graphicData>';
}
