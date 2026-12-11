// Minimal single-font PDF writer for the monthly report files stored in R2.
// No dependencies: builds a valid PDF 1.4 with Helvetica text lines only.

function escapePdfText(s: string): string {
  return s
    .replace(/₹/g, 'Rs.')
    .replace(/[\\()]/g, (c) => '\\' + c)
    // eslint-disable-next-line no-control-regex
    .replace(/[^\x20-\x7E]/g, '?');
}

interface PdfLine { text: string; bold?: boolean; size?: number; gap?: number }

export function buildPdf(title: string, lines: PdfLine[]): Uint8Array {
  const pageH = 842, pageW = 595, margin = 56, leading = 16;
  const pages: string[] = [];
  let cur: string[] = [];
  let y = pageH - margin;
  const pushPage = () => {
    if (cur.length) pages.push(cur.join('\n'));
    cur = []; y = pageH - margin;
  };
  const add = (l: PdfLine) => {
    const size = l.size ?? 10;
    const font = l.bold ? '/F2' : '/F1';
    if (y - leading < margin) pushPage();
    cur.push(`BT ${font} ${size} Tf ${margin} ${y} Td (${escapePdfText(l.text)}) Tj ET`);
    y -= (l.gap ?? leading);
  };
  add({ text: title, bold: true, size: 16, gap: 28 });
  for (const l of lines) add(l);
  pushPage();

  const objects: string[] = [];
  const pageCount = pages.length;
  const fontRegular = 3 + 2 * pageCount;
  const fontBold = fontRegular + 1;
  objects.push('<< /Type /Catalog /Pages 2 0 R >>');
  const kids = pages.map((_, i) => `${3 + 2 * i} 0 R`).join(' ');
  objects.push(`<< /Type /Pages /Kids [${kids}] /Count ${pageCount} >>`);
  pages.forEach((content, i) => {
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Resources << /Font << /F1 ${fontRegular} 0 R /F2 ${fontBold} 0 R >> >> /Contents ${4 + 2 * i} 0 R >>`);
    objects.push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  });
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefStart = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) pdf += `${String(off).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`;

  const out = new Uint8Array(pdf.length);
  for (let i = 0; i < pdf.length; i++) out[i] = pdf.charCodeAt(i) & 0xff;
  return out;
}
