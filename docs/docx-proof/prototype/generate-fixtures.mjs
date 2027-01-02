import { deflateSync } from 'node:zlib';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { strToU8, zipSync } from 'fflate';
import { sha256 } from './lib/shared.mjs';

const PROTOTYPE_DIR = dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = join(PROTOTYPE_DIR, '..', 'fixtures');
const FIXED_DATE = new Date('2027-01-01T00:00:00.000Z');
const FIXED_ISO = '2027-01-01T00:00:00Z';

const NS = {
  w: 'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
  r: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
  wp: 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing',
  a: 'http://schemas.openxmlformats.org/drawingml/2006/main',
  pic: 'http://schemas.openxmlformats.org/drawingml/2006/picture',
  mc: 'http://schemas.openxmlformats.org/markup-compatibility/2006',
  wps: 'http://schemas.microsoft.com/office/word/2010/wordprocessingShape',
  v: 'urn:schemas-microsoft-com:vml',
  o: 'urn:schemas-microsoft-com:office:office',
  m: 'http://schemas.openxmlformats.org/officeDocument/2006/math',
};

const REL_TYPES = {
  styles: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles',
  numbering: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering',
  settings: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings',
  footnotes: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/footnotes',
  image: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image',
  hyperlink: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink',
};

function xmlEscape(value) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

// ---------------------------------------------------------------- PNG images

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[index] = value >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let value = 0xffffffff;
  for (const byte of bytes) value = CRC_TABLE[(value ^ byte) & 0xff] ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
}

function concatBytes(parts) {
  const result = new Uint8Array(parts.reduce((total, part) => total + part.byteLength, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.byteLength;
  }
  return result;
}

function pngChunk(type, data) {
  const typeBytes = strToU8(type);
  const length = new Uint8Array(4);
  new DataView(length.buffer).setUint32(0, data.byteLength);
  const checksum = new Uint8Array(4);
  new DataView(checksum.buffer).setUint32(0, crc32(concatBytes([typeBytes, data])));
  return concatBytes([length, typeBytes, data, checksum]);
}

function createPng(width, height, paint) {
  const stride = 1 + width * 3;
  const pixels = new Uint8Array(stride * height);
  const setPixel = (x, y, color) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const offset = y * stride + 1 + x * 3;
    pixels[offset] = color[0];
    pixels[offset + 1] = color[1];
    pixels[offset + 2] = color[2];
  };
  const fillRect = (x, y, rectWidth, rectHeight, color) => {
    for (let row = y; row < y + rectHeight; row += 1) {
      for (let column = x; column < x + rectWidth; column += 1) setPixel(column, row, color);
    }
  };
  const strokeRect = (x, y, rectWidth, rectHeight, color, thickness = 2) => {
    fillRect(x, y, rectWidth, thickness, color);
    fillRect(x, y + rectHeight - thickness, rectWidth, thickness, color);
    fillRect(x, y, thickness, rectHeight, color);
    fillRect(x + rectWidth - thickness, y, thickness, rectHeight, color);
  };
  paint({ setPixel, fillRect, strokeRect });
  const header = new Uint8Array(13);
  const headerView = new DataView(header.buffer);
  headerView.setUint32(0, width);
  headerView.setUint32(4, height);
  header[8] = 8;
  header[9] = 2;
  return Buffer.from(
    concatBytes([
      new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      pngChunk('IHDR', header),
      pngChunk('IDAT', deflateSync(pixels, { level: 9 })),
      pngChunk('IEND', new Uint8Array(0)),
    ]),
  );
}

function arrayListDiagram() {
  return createPng(360, 110, ({ fillRect, strokeRect }) => {
    fillRect(0, 0, 360, 110, [255, 255, 255]);
    fillRect(18, 20, 130, 66, [232, 241, 248]);
    strokeRect(18, 20, 130, 66, [22, 50, 79]);
    fillRect(212, 20, 130, 66, [248, 239, 232]);
    strokeRect(212, 20, 130, 66, [138, 75, 24]);
    for (let y = 48; y <= 56; y += 1) fillRect(154, y, 48, 1, [75, 85, 99]);
    for (const [offset, halfHeight] of [[0, 10], [10, 7], [20, 4], [30, 2]]) {
      fillRect(202 + offset - 2, 52 - halfHeight, 4, halfHeight * 2 + 1, [75, 85, 99]);
    }
  });
}

function sortingDiagram() {
  return createPng(320, 120, ({ fillRect }) => {
    fillRect(0, 0, 320, 120, [255, 255, 255]);
    fillRect(20, 101, 280, 2, [75, 85, 99]);
    const bars = [26, 54, 38, 74, 62];
    bars.forEach((barHeight, index) => {
      const color = index % 2 === 0 ? [22, 50, 79] : [138, 75, 24];
      fillRect(44 + index * 48, 101 - barHeight, 26, barHeight, color);
    });
  });
}

// ---------------------------------------------------------------- Word XML

function run(text, format = {}) {
  const properties = [];
  if (format.style) properties.push(`<w:rStyle w:val="${format.style}"/>`);
  if (format.bold) properties.push('<w:b/>');
  if (format.italic) properties.push('<w:i/>');
  if (format.strike) properties.push('<w:strike/>');
  if (format.underline) properties.push('<w:u w:val="single"/>');
  const rPr = properties.length > 0 ? `<w:rPr>${properties.join('')}</w:rPr>` : '';
  return `<w:r>${rPr}<w:t xml:space="preserve">${xmlEscape(text)}</w:t></w:r>`;
}

function hyperlinkRun(rid, text) {
  return `<w:hyperlink r:id="${rid}" w:history="1">${run(text, { style: 'Hyperlink' })}</w:hyperlink>`;
}

function paragraph(content = '', options = {}) {
  const properties = [];
  if (options.style) properties.push(`<w:pStyle w:val="${options.style}"/>`);
  if (options.keepNext) properties.push('<w:keepNext/>');
  if (options.numId) {
    properties.push(
      `<w:numPr><w:ilvl w:val="${options.ilvl ?? 0}"/><w:numId w:val="${options.numId}"/></w:numPr>`,
    );
  }
  if (options.jc) properties.push(`<w:jc w:val="${options.jc}"/>`);
  const pPr = properties.length > 0 ? `<w:pPr>${properties.join('')}</w:pPr>` : '';
  return `<w:p>${pPr}${content}</w:p>`;
}

function bullet(text, ilvl = 0) {
  return paragraph(run(text), { style: 'ListParagraph', numId: 1, ilvl });
}

function ordered(text, ilvl = 0) {
  return paragraph(run(text), { style: 'ListParagraph', numId: 2, ilvl });
}

function pictureGraphic({ rid, id, name, descr, cx, cy }) {
  return `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="${xmlEscape(name)}" descr="${xmlEscape(descr)}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic>`;
}

function inlineImageRun({ rid, id, name, descr, cx, cy }) {
  return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:docPr id="${id}" name="${xmlEscape(name)}" descr="${xmlEscape(descr)}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>${pictureGraphic({ rid, id, name, descr, cx, cy })}</wp:inline></w:drawing></w:r>`;
}

function floatingImageRun({ rid, id, name, descr, cx, cy }) {
  return `<w:r><w:drawing><wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="251659264" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="column"><wp:posOffset>0</wp:posOffset></wp:positionH><wp:positionV relativeFrom="paragraph"><wp:posOffset>0</wp:posOffset></wp:positionV><wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapTopAndBottom/><wp:docPr id="${id}" name="${xmlEscape(name)}" descr="${xmlEscape(descr)}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>${pictureGraphic({ rid, id, name, descr, cx, cy })}</wp:anchor></w:drawing></w:r>`;
}

function textBoxParagraph(text) {
  return `<w:p><w:pPr><w:pStyle w:val="Normal"/><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr>${run(text)}</w:p>`;
}

// Word stores drawing text boxes twice: a DrawingML choice and a VML fallback.
// Parsers must select one branch or they will duplicate the text.
function textBoxRun({ id, text }) {
  const width = 3060000;
  const height = 860000;
  const content = textBoxParagraph(text);
  return `<w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing><wp:anchor distT="0" distB="0" distL="114300" distR="114300" simplePos="0" relativeHeight="251660288" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="column"><wp:posOffset>457200</wp:posOffset></wp:positionH><wp:positionV relativeFrom="paragraph"><wp:posOffset>0</wp:posOffset></wp:positionV><wp:extent cx="${width}" cy="${height}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapTopAndBottom/><wp:docPr id="${id}" name="文本框 ${id}"/><wp:cNvGraphicFramePr/><a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"><wps:wsp><wps:cNvSpPr txBox="1"/><wps:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${width}" cy="${height}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="FFF4E5"/></a:solidFill><a:ln w="12700"><a:solidFill><a:srgbClr val="B45309"/></a:solidFill></a:ln></wps:spPr><wps:txbx><w:txbxContent>${content}</w:txbxContent></wps:txbx><wps:bodyPr rot="0" vert="horz" wrap="square" lIns="91440" tIns="45720" rIns="91440" bIns="45720" anchor="t" anchorCtr="0"><a:noAutofit/></wps:bodyPr></wps:wsp></a:graphicData></a:graphic></wp:anchor></w:drawing></mc:Choice><mc:Fallback><w:pict><v:shapetype id="_x0000_t202" coordsize="21600,21600" o:spt="202" path="m,l,21600r21600,l21600,xe"><v:stroke joinstyle="miter"/><v:path gradientshapeok="t" o:connecttype="rect"/></v:shapetype><v:shape id="TextBox${id}" o:spid="_x0000_s${1026 + id}" type="#_x0000_t202" style="position:absolute;margin-left:36pt;margin-top:0;width:240pt;height:68pt;z-index:251660288" filled="f" stroked="f"><v:textbox><w:txbxContent>${content}</w:txbxContent></v:textbox></v:shape></w:pict></mc:Fallback></mc:AlternateContent></w:r>`;
}

function tableXml(rows, { widths, headerRow = false }) {
  const totalWidth = widths.reduce((sum, width) => sum + width, 0);
  const borders = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
    .map((side) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="808080"/>`)
    .join('');
  const rowXml = rows
    .map((cells, rowIndex) => {
      const isHeaderRow = headerRow && rowIndex === 0;
      const cellsXml = cells
        .map((cell) => {
          const cellWidth = widths.slice(cell.column, cell.column + (cell.colSpan ?? 1)).reduce((sum, width) => sum + width, 0);
          const properties = [`<w:tcW w:w="${cellWidth}" w:type="dxa"/>`];
          if ((cell.colSpan ?? 1) > 1) properties.push(`<w:gridSpan w:val="${cell.colSpan}"/>`);
          if (cell.vMerge) properties.push(`<w:vMerge w:val="${cell.vMerge}"/>`);
          const cellParagraph = cell.text
            ? paragraph(run(cell.text), { style: 'Normal', keepNext: isHeaderRow })
            : paragraph('', { style: 'Normal', keepNext: isHeaderRow });
          return `<w:tc><w:tcPr>${properties.join('')}</w:tcPr>${cellParagraph}</w:tc>`;
        })
        .join('');
      const rowProperties = `<w:cantSplit/>${isHeaderRow ? '<w:tblHeader/>' : ''}`;
      return `<w:tr><w:trPr>${rowProperties}</w:trPr>${cellsXml}</w:tr>`;
    })
    .join('');
  return `<w:tbl><w:tblPr><w:tblStyle w:val="TableNormal"/><w:tblW w:w="${totalWidth}" w:type="dxa"/><w:jc w:val="center"/><w:tblBorders>${borders}</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar><w:top w:w="60" w:type="dxa"/><w:left w:w="120" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/><w:right w:w="120" w:type="dxa"/></w:tblCellMar><w:tblLook w:val="04A0" w:firstRow="1" w:lastRow="0" w:firstColumn="1" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/></w:tblPr><w:tblGrid>${widths.map((width) => `<w:gridCol w:w="${width}"/>`).join('')}</w:tblGrid>${rowXml}</w:tbl>`;
}

function simpleCell(text, column) {
  return { text, column };
}

function stylesXml() {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="${NS.w}" xmlns:r="${NS.r}">
 <w:docDefaults>
  <w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Microsoft YaHei" w:cs="Calibri"/><w:sz w:val="24"/><w:szCs w:val="24"/><w:lang w:val="en-US" w:eastAsia="zh-CN"/></w:rPr></w:rPrDefault>
  <w:pPrDefault><w:pPr><w:spacing w:after="60" w:line="240" w:lineRule="auto"/></w:pPr></w:pPrDefault>
 </w:docDefaults>
 <w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/><w:pPr><w:widowControl w:val="0"/><w:jc w:val="both"/></w:pPr><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Microsoft YaHei" w:cs="Calibri"/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr></w:style>
 <w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:jc w:val="center"/><w:spacing w:after="140"/></w:pPr><w:rPr><w:b/><w:bCs/><w:color w:val="1F3864"/><w:sz w:val="40"/><w:szCs w:val="40"/></w:rPr></w:style>
 <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="200" w:after="60"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:bCs/><w:color w:val="16324F"/><w:sz w:val="36"/><w:szCs w:val="36"/></w:rPr></w:style>
 <w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="140" w:after="60"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:bCs/><w:color w:val="16324F"/><w:sz w:val="30"/><w:szCs w:val="30"/></w:rPr></w:style>
 <w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="140" w:after="60"/><w:outlineLvl w:val="2"/></w:pPr><w:rPr><w:b/><w:bCs/><w:color w:val="374151"/><w:sz w:val="26"/><w:szCs w:val="26"/></w:rPr></w:style>
 <w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="20"/></w:pPr></w:style>
 <w:style w:type="paragraph" w:styleId="Caption"><w:name w:val="caption"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:jc w:val="center"/><w:spacing w:before="40" w:after="80"/></w:pPr><w:rPr><w:i/><w:color w:val="4B5563"/><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr></w:style>
 <w:style w:type="character" w:default="1" w:styleId="DefaultParagraphFont"><w:name w:val="Default Paragraph Font"/><w:uiPriority w:val="1"/><w:semiHidden/><w:unhideWhenUsed/></w:style>
 <w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:basedOn w:val="DefaultParagraphFont"/><w:uiPriority w:val="99"/><w:unhideWhenUsed/><w:rPr><w:color w:val="0563C1"/><w:u w:val="single"/></w:rPr></w:style>
 <w:style w:type="character" w:styleId="FootnoteReference"><w:name w:val="footnote reference"/><w:basedOn w:val="DefaultParagraphFont"/><w:uiPriority w:val="99"/><w:semiHidden/><w:unhideWhenUsed/><w:rPr><w:vertAlign w:val="superscript"/></w:rPr></w:style>
 <w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:uiPriority w:val="99"/><w:semiHidden/><w:unhideWhenUsed/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>
</w:styles>`;
}

function numberingXml() {
  const bulletLevels = ['•', '◦', '▪'];
  const orderedLevels = [
    ['decimal', '%1.'],
    ['lowerLetter', '%2)'],
    ['lowerRoman', '%3.'],
    ['decimal', '(%4)'],
    ['lowerLetter', '(%5)'],
    ['lowerRoman', '(%6)'],
    ['decimal', '%7.'],
    ['lowerLetter', '%8)'],
    ['lowerRoman', '%9.'],
  ];
  const levelXml = (index, definition, bullet) => {
    const [numFmt, lvlText] = definition;
    const left = 720 * (index + 1);
    const font = bullet
      ? '<w:rPr><w:rFonts w:ascii="Microsoft YaHei" w:hAnsi="Microsoft YaHei" w:eastAsia="Microsoft YaHei" w:hint="eastAsia"/></w:rPr>'
      : '';
    return `<w:lvl w:ilvl="${index}"><w:start w:val="1"/><w:numFmt w:val="${numFmt}"/><w:lvlText w:val="${xmlEscape(lvlText)}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${left}" w:hanging="360"/></w:pPr>${font}</w:lvl>`;
  };
  const abstractNum = (id, levels, bullet) => {
    const levelsXml = levels.map((definition, index) => levelXml(index, definition, bullet)).join('');
    return `<w:abstractNum w:abstractNumId="${id}"><w:multiLevelType w:val="hybridMultilevel"/>${levelsXml}</w:abstractNum>`;
  };
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:numbering xmlns:w="${NS.w}" xmlns:r="${NS.r}">
 ${abstractNum(0, bulletLevels.map((symbol) => ['bullet', symbol]), true)}
 ${abstractNum(1, orderedLevels, false)}
 <w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>
 <w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>
</w:numbering>`;
}

function settingsXml() {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:settings xmlns:w="${NS.w}" xmlns:r="${NS.r}"><w:zoom w:percent="100"/><w:defaultTabStop w:val="720"/><w:characterSpacingControl w:val="doNotCompress"/><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>`;
}

function footnotesXml() {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:footnotes xmlns:w="${NS.w}" xmlns:r="${NS.r}">
 <w:footnote w:type="separator" w:id="-1"><w:p><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:r><w:separator/></w:r></w:p></w:footnote>
 <w:footnote w:type="continuationSeparator" w:id="0"><w:p><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:r><w:continuationSeparator/></w:r></w:p></w:footnote>
 <w:footnote w:id="1"><w:p><w:pPr><w:pStyle w:val="Normal"/><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteRef/></w:r><w:r><w:t xml:space="preserve"> 合成脚注：脚注不在首版转换范围内。</w:t></w:r></w:p></w:footnote>
</w:footnotes>`;
}

function contentTypesXml({ hasFootnotes }) {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
 <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
 <Default Extension="xml" ContentType="application/xml"/>
 <Default Extension="png" ContentType="image/png"/>
 <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
 <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
 <Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>
 <Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>
 ${hasFootnotes ? '<Override PartName="/word/footnotes.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml"/>' : ''}
 <Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
 <Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>
</Types>`;
}

function packageRelationshipsXml() {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
 <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
 <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
 <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>
</Relationships>`;
}

function corePropertiesXml(title) {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xmlEscape(title)}</dc:title><dc:creator>合成 DOCX 解析样例</dc:creator><cp:lastModifiedBy>合成 DOCX 解析样例</cp:lastModifiedBy><dcterms:created xsi:type="dcterms:W3CDTF">${FIXED_ISO}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${FIXED_ISO}</dcterms:modified></cp:coreProperties>`;
}

function appPropertiesXml() {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Application>synthetic-docx-proof</Application></Properties>`;
}

class DocxPackage {
  constructor(title) {
    this.title = title;
    this.relationships = [
      { id: 'rId1', type: REL_TYPES.styles, target: 'styles.xml' },
      { id: 'rId2', type: REL_TYPES.numbering, target: 'numbering.xml' },
      { id: 'rId3', type: REL_TYPES.settings, target: 'settings.xml' },
    ];
    this.media = [];
    this.nextRelationshipId = 4;
    this.footnotes = null;
  }

  addImage(name, bytes) {
    this.media.push({ name, bytes });
    const id = `rId${this.nextRelationshipId}`;
    this.nextRelationshipId += 1;
    this.relationships.push({ id, type: REL_TYPES.image, target: `media/${name}` });
    return id;
  }

  addHyperlink(url) {
    const id = `rId${this.nextRelationshipId}`;
    this.nextRelationshipId += 1;
    this.relationships.push({ id, type: REL_TYPES.hyperlink, target: url, external: true });
    return id;
  }

  enableFootnotes() {
    const id = `rId${this.nextRelationshipId}`;
    this.nextRelationshipId += 1;
    this.relationships.push({ id, type: REL_TYPES.footnotes, target: 'footnotes.xml' });
    this.footnotes = footnotesXml();
  }

  build(bodyXml) {
    const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="${NS.w}" xmlns:r="${NS.r}" xmlns:wp="${NS.wp}" xmlns:a="${NS.a}" xmlns:pic="${NS.pic}" xmlns:mc="${NS.mc}" xmlns:wps="${NS.wps}" xmlns:v="${NS.v}" xmlns:o="${NS.o}" xmlns:m="${NS.m}"><w:body>${bodyXml}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`;
    const relationshipsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${this.relationships
      .map(({ id, type, target, external }) => `<Relationship Id="${id}" Type="${type}" Target="${xmlEscape(target)}"${external ? ' TargetMode="External"' : ''}/>`)
      .join('')}</Relationships>`;
    const entries = {
      '[Content_Types].xml': strToU8(contentTypesXml({ hasFootnotes: this.footnotes !== null })),
      '_rels/.rels': strToU8(packageRelationshipsXml()),
      'docProps/core.xml': strToU8(corePropertiesXml(this.title)),
      'docProps/app.xml': strToU8(appPropertiesXml()),
      'word/document.xml': strToU8(documentXml),
      'word/styles.xml': strToU8(stylesXml()),
      'word/numbering.xml': strToU8(numberingXml()),
      'word/settings.xml': strToU8(settingsXml()),
      'word/_rels/document.xml.rels': strToU8(relationshipsXml),
    };
    if (this.footnotes !== null) entries['word/footnotes.xml'] = strToU8(this.footnotes);
    for (const media of this.media) entries[`word/media/${media.name}`] = new Uint8Array(media.bytes);
    return Buffer.from(zipSync(entries, { level: 6, mtime: FIXED_DATE, os: 0 }));
  }
}

// ---------------------------------------------------------------- fixtures

function preservedBasic() {
  const pkg = new DocxPackage('数据结构与算法导论');
  const imageRid = pkg.addImage('image1.png', arrayListDiagram());
  const algorithmsLink = pkg.addHyperlink('https://example.com/algorithms');
  const complexityLink = pkg.addHyperlink('https://example.com/complexity');
  const table = [
    [simpleCell('数据结构', 0), simpleCell('查找', 1), simpleCell('插入', 2)],
    [simpleCell('数组', 0), simpleCell('O(1)', 1), simpleCell('O(n)', 2)],
    [simpleCell('链表', 0), simpleCell('O(n)', 1), simpleCell('O(1)', 2)],
  ];
  const body = [
    paragraph(run('数据结构与算法导论'), { style: 'Heading1' }),
    paragraph(run('算法是解决问题的明确步骤。分析时间复杂度时，需要同时考虑输入规模和增长趋势。')),
    paragraph(
      run('分析算法时，需要关注') +
        run('输入规模', { bold: true }) +
        run('、') +
        run('增长趋势', { italic: true }) +
        run('、') +
        run('最坏情况', { underline: true }) +
        run('和') +
        run('平均情况', { strike: true }) +
        run('。'),
    ),
    paragraph(run('常见数据结构'), { style: 'Heading2' }),
    bullet('数组：连续内存，支持随机访问。'),
    bullet('扩容时通常按倍数申请新空间。', 1),
    bullet('链表：节点通过指针连接，适合频繁插入。'),
    bullet('哈希表：通过键值映射实现平均常数时间查询。'),
    paragraph(run('复杂度示例'), { style: 'Heading2' }),
    ordered('明确问题与输入规模。'),
    ordered('写出递推关系或操作计数。'),
    ordered('比较增长阶并解释结论。'),
    paragraph(run('下图展示数组与链表的存储方式。')),
    paragraph(
      inlineImageRun({
        rid: imageRid,
        id: 1,
        name: 'image1.png',
        descr: '数组与链表的存储方式',
        cx: 3429000,
        cy: 900000,
      }),
      { jc: 'center' },
    ),
    paragraph(run('图一：数组与链表的存储方式'), { style: 'Caption' }),
    paragraph(
      run('更多内容请访问') +
        hyperlinkRun(algorithmsLink, '访问算法参考示例') +
        run('，并查看') +
        hyperlinkRun(complexityLink, '复杂度说明') +
        run('。'),
    ),
    paragraph(run('常见数据结构操作复杂度如下：')),
    tableXml(table, { widths: [2880, 2880, 2880], headerRow: true }),
    paragraph(run('合成样例，仅用于解析验证。')),
  ].join('');
  return pkg.build(body);
}

function degradedLayout() {
  const pkg = new DocxPackage('浮动图片与文本框');
  const imageRid = pkg.addImage('image1.png', sortingDiagram());
  const textBoxText = '文本框提示：注意区分稳定排序与非稳定排序。';
  const body = [
    paragraph(run('浮动图片与文本框'), { style: 'Heading1' }),
    paragraph(run('本样例包含一幅浮动图片和一个文本框，用于验证降级诊断。')),
    paragraph(
      floatingImageRun({
        rid: imageRid,
        id: 2,
        name: 'image1.png',
        descr: '浮动的排序示意图',
        cx: 3048000,
        cy: 1143000,
      }),
    ),
    paragraph(run('图二：浮动的排序示意图'), { style: 'Caption' }),
    paragraph(run('文本框内外文字都应保留，且不能重复。')),
    paragraph(textBoxRun({ id: 3, text: textBoxText })),
    paragraph(run('文本框外正文：归并排序与快速排序的平均复杂度均为 O(n log n)。')),
  ].join('');
  return pkg.build(body);
}

function degradedComplexTable() {
  const pkg = new DocxPackage('复杂表格样例');
  const table = [
    [
      { text: '延迟指标', column: 0, colSpan: 2 },
      { text: '备注', column: 2 },
    ],
    [
      { text: '服务', column: 0, vMerge: 'restart' },
      { text: 'P99', column: 1 },
      { text: '200毫秒', column: 2 },
    ],
    [
      { text: '', column: 0, vMerge: 'continue' },
      { text: 'QPS', column: 1 },
      { text: '1200次/秒', column: 2 },
    ],
  ];
  const body = [
    paragraph(run('复杂表格样例'), { style: 'Heading1' }),
    paragraph(run('下表包含合并单元格，用于验证复杂表格降级。')),
    tableXml(table, { widths: [2880, 2880, 2880], headerRow: true }),
    paragraph(run('说明：合并单元格无法用普通 Markdown 表格无损表达。')),
  ].join('');
  return pkg.build(body);
}

function unsupportedContent() {
  const pkg = new DocxPackage('导入不支持内容示例');
  pkg.enableFootnotes();
  const body = [
    paragraph(run('导入不支持内容示例'), { style: 'Heading1' }),
    paragraph(run('正文段落保留用于排查，但包含不支持结构时整份导入应被阻断。')),
    paragraph(
      run('修订记录：') +
        '<w:ins w:id="1" w:author="合成作者" w:date="2027-01-01T00:00:00Z">' +
        run('新增的说明。') +
        '</w:ins>' +
        '<w:del w:id="2" w:author="合成作者" w:date="2027-01-01T00:00:00Z">' +
        '<w:r><w:delText xml:space="preserve">删除的说明。</w:delText></w:r>' +
        '</w:del>',
    ),
    paragraph(
      '<m:oMathPara><m:oMath><m:r><m:rPr><m:sty m:val="p"/></m:rPr><m:t>E=mc²</m:t></m:r></m:oMath></m:oMathPara>',
    ),
    paragraph(
      run('脚注示例') +
        '<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteReference w:id="1"/></w:r>' +
        run('，脚注内容不在首版转换范围内。'),
    ),
    paragraph(run('合成样例，仅用于解析验证。')),
  ].join('');
  return pkg.build(body);
}

function corruptContent() {
  return Buffer.from('这不是一个有效的 DOCX 压缩包。\n', 'utf8');
}

const FIXTURES = [
  {
    id: 'basic',
    file: 'preserved-basic.docx',
    openable: true,
    features: [
      'chinese-heading',
      'paragraph',
      'unordered-list',
      'ordered-list',
      'nested-list',
      'simple-table',
      'inline-image',
      'image-caption',
      'hyperlink',
      'basic-formatting',
    ],
    build: preservedBasic,
  },
  {
    id: 'layout',
    file: 'degraded-layout.docx',
    openable: true,
    features: ['chinese-heading', 'paragraph', 'floating-image', 'image-caption', 'text-box', 'alternate-content-fallback'],
    build: degradedLayout,
  },
  {
    id: 'complexTable',
    file: 'degraded-complex-table.docx',
    openable: true,
    features: ['chinese-heading', 'paragraph', 'complex-table', 'merged-cells'],
    build: degradedComplexTable,
  },
  {
    id: 'unsupported',
    file: 'unsupported-content.docx',
    openable: true,
    features: ['chinese-heading', 'paragraph', 'tracked-changes', 'equation', 'footnote'],
    build: unsupportedContent,
  },
  {
    id: 'corrupt',
    file: 'corrupt-not-docx.docx',
    openable: false,
    features: ['corrupt-file'],
    build: corruptContent,
  },
];

await mkdir(FIXTURES_DIR, { recursive: true });
const manifestFixtures = [];
for (const fixture of FIXTURES) {
  const bytes = fixture.build();
  await writeFile(join(FIXTURES_DIR, fixture.file), bytes);
  manifestFixtures.push({
    id: fixture.id,
    file: fixture.file,
    features: fixture.features,
    openable: fixture.openable,
    bytes: bytes.byteLength,
    sha256: sha256(bytes),
  });
}
const manifest = {
  version: 1,
  synthetic: true,
  generatedBy: 'docs/docx-proof/prototype/generate-fixtures.mjs',
  fixedTimestamp: FIXED_ISO,
  fixtures: manifestFixtures,
};
await writeFile(join(FIXTURES_DIR, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

console.log(`Generated ${manifestFixtures.length} synthetic DOCX fixtures in ${FIXTURES_DIR}`);
for (const fixture of manifestFixtures) {
  console.log(`${fixture.file} ${fixture.bytes} bytes ${fixture.sha256}`);
}
