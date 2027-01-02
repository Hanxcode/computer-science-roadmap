interface SyntheticPdfOptions {
  content: string;
  catalogExtra?: string;
  pageExtra?: string;
  extraObjects?: readonly string[];
}

function buildPdf({ content, catalogExtra = '', pageExtra = '', extraObjects = [] }: SyntheticPdfOptions): Buffer {
  const objects = [
    `<< /Type /Catalog /Pages 2 0 R ${catalogExtra} >>`,
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R ${pageExtra} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${Buffer.byteLength(content, 'ascii')} >>\nstream\n${content}\nendstream`,
    ...extraObjects,
  ];
  const chunks: Buffer[] = [Buffer.from('%PDF-1.7\n%\xE2\xE3\xCF\xD3\n', 'binary')];
  const offsets: number[] = [];
  let length = chunks[0].length;
  objects.forEach((body, index) => {
    offsets.push(length);
    const chunk = Buffer.from(`${index + 1} 0 obj\n${body}\nendobj\n`, 'utf8');
    chunks.push(chunk);
    length += chunk.length;
  });
  const xrefOffset = length;
  const xref = [
    `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`,
    ...offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`),
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`,
  ].join('');
  chunks.push(Buffer.from(xref, 'ascii'));
  return Buffer.concat(chunks);
}

function pdfString(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function textContent(...lines: readonly string[]): string {
  const positions = [760, 720, 690, 660];
  return lines.map((line, index) => {
    const size = index === 0 ? 24 : 12;
    return `BT /F1 ${size} Tf 50 ${positions[index]} Td (${line}) Tj ET`;
  }).join('\n');
}

const explanatory = [
  'Synthetic boundary sample for the PDF importer.',
  'The explanatory text establishes the body font size.',
  'Final line for text layout inspection.',
] as const;

export function vectorIllustrationPdf(): Buffer {
  return buildPdf({
    content: [
      textContent('Vector illustration sample', ...explanatory),
      '0.2 0.4 0.8 rg 50 500 180 80 re f',
      '0.1 0.1 0.1 RG 1 w 60 460 m 200 460 l 230 500 l s',
    ].join('\n'),
  });
}

export function richAnnotationPdf(): Buffer {
  return buildPdf({
    content: textContent('Rich annotation sample', ...explanatory),
    pageExtra: '/Annots [6 0 R]',
    extraObjects: [
      '<< /Type /Annot /Subtype /Text /Rect [50 500 70 520] /Contents (Review comment) /Name /Comment >>',
    ],
  });
}

export function formPdf(): Buffer {
  return buildPdf({
    content: textContent('Form sample', ...explanatory),
    catalogExtra: '/AcroForm << /Fields [6 0 R] >>',
    pageExtra: '/Annots [6 0 R]',
    extraObjects: [
      '<< /Type /Annot /Subtype /Widget /FT /Tx /T (name) /Rect [50 500 250 520] /V (Synthetic value) >>',
    ],
  });
}

export function linkAnnotationPdf(label: string, url: string): Buffer {
  return buildPdf({
    content: [
      `BT /F1 12 Tf 50 760 Td (${pdfString(label)}) Tj ET`,
      'BT /F1 12 Tf 50 720 Td (Explanatory body line for the link sample.) Tj ET',
      'BT /F1 12 Tf 50 690 Td (Second body line for the link sample.) Tj ET',
    ].join('\n'),
    pageExtra: '/Annots [6 0 R]',
    extraObjects: [
      `<< /Type /Annot /Subtype /Link /Rect [50 758 250 776] /Border [0 0 0] /A << /S /URI /URI (${pdfString(url)}) >> >>`,
    ],
  });
}

export function filledTableHeaderPdf(): Buffer {
  const content = [
    'BT /F1 24 Tf 50 760 Td (Filled table header) Tj ET',
    'BT /F1 12 Tf 50 720 Td (Introductory line establishes body height.) Tj ET',
    'BT /F1 12 Tf 50 690 Td (Second body line for font sizing.) Tj ET',
    '0.9 0.95 1 rg 50 560 300 30 re f',
    '0.5 0.5 0.5 RG 1 w',
    '50 590 m 350 590 l s',
    '50 560 m 350 560 l s',
    '50 530 m 350 530 l s',
    '50 500 m 350 500 l s',
    '50 500 m 50 590 l s',
    '200 500 m 200 590 l s',
    '350 500 m 350 590 l s',
    'BT /F1 12 Tf 58 578 Td (Name) Tj ET',
    'BT /F1 12 Tf 208 578 Td (Value) Tj ET',
    'BT /F1 12 Tf 58 548 Td (Row) Tj ET',
    'BT /F1 12 Tf 208 548 Td (One) Tj ET',
    'BT /F1 12 Tf 58 518 Td (Row) Tj ET',
    'BT /F1 12 Tf 208 518 Td (Two) Tj ET',
  ].join('\n');
  return buildPdf({ content });
}

export function xfaPdf(): Buffer {
  const xfa = '<xdp:xdp></xdp:xdp>';
  return buildPdf({
    content: textContent('XFA sample', ...explanatory),
    catalogExtra: '/AcroForm << /Fields [] /XFA 6 0 R >>',
    extraObjects: [
      `<< /Length ${Buffer.byteLength(xfa, 'ascii')} >>\nstream\n${xfa}\nendstream`,
    ],
  });
}
