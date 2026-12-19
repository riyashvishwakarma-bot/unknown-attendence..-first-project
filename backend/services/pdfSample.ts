/**
 * Generates a valid, self-contained multi-page PDF document using standard Helvetica font
 * and accurate byte-offset xref table so PDF.js and native viewers render every page cleanly.
 */
function escapePdfText(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')
    .replace(/[^\x20-\x7E]/g, ' ');
}

export function buildMultiPagePdf(title: string, subtitle: string, pages: string[][]): Buffer {
  const objects: string[] = [];

  // 1: Catalog, 2: Pages (filled later), 3: Font Helvetica, 4: Font Helvetica-Bold
  objects.push('<< /Type /Catalog /Pages 2 0 R >>');
  objects.push(''); // placeholder for Pages object
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');

  const pageObjectIds: number[] = [];

  pages.forEach((lines, pageIndex) => {
    const contentLines: string[] = [];
    // Soft blue header bar
    contentLines.push('0.114 0.306 0.847 rg');
    contentLines.push('36 742 540 50 re f');

    // Header title
    contentLines.push('1 1 1 rg');
    contentLines.push('BT');
    contentLines.push('/F2 18 Tf');
    contentLines.push('50 768 Td');
    contentLines.push(`(${escapePdfText(title)}) Tj`);
    contentLines.push('ET');

    contentLines.push('0.86 0.92 1 rg');
    contentLines.push('BT');
    contentLines.push('/F1 10 Tf');
    contentLines.push('50 752 Td');
    contentLines.push(`(${escapePdfText(subtitle)}) Tj`);
    contentLines.push('ET');

    // Divider line
    contentLines.push('0.82 0.86 0.92 RG');
    contentLines.push('0.75 w');
    contentLines.push('36 720 m 576 720 l S');

    // Body lines
    let y = 694;
    for (const line of lines) {
      if (y < 70) break;
      const isHeading = line.startsWith('# ');
      const text = isHeading ? line.slice(2) : line;
      contentLines.push(isHeading ? '0.06 0.09 0.16 rg' : '0.2 0.25 0.33 rg');
      contentLines.push('BT');
      contentLines.push(isHeading ? '/F2 13 Tf' : '/F1 11 Tf');
      contentLines.push(`44 ${y} Td`);
      contentLines.push(`(${escapePdfText(text)}) Tj`);
      contentLines.push('ET');
      y -= isHeading ? 24 : 18;
    }

    // Footer
    contentLines.push('0.45 0.5 0.58 rg');
    contentLines.push('BT');
    contentLines.push('/F1 9 Tf');
    contentLines.push(`44 36 Td`);
    contentLines.push(`(Unknown Attendance  |  Page ${pageIndex + 1} of ${pages.length}) Tj`);
    contentLines.push('ET');

    const stream = contentLines.join('\n');
    const contentId = objects.length + 1;
    objects.push(`<< /Length ${Buffer.byteLength(stream, 'utf8')} >>\nstream\n${stream}\nendstream`);

    const pageId = objects.length + 1;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>`
    );
    pageObjectIds.push(pageId);
  });

  objects[1] = `<< /Type /Pages /Kids [${pageObjectIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageObjectIds.length} >>`;

  let pdf = '%PDF-1.4\n%\xFF\xFF\xFF\xFF\n';
  const offsets: number[] = [0];

  objects.forEach((body, idx) => {
    offsets.push(Buffer.byteLength(pdf, 'binary'));
    pdf += `${idx + 1} 0 obj\n${body}\nendobj\n`;
  });

  const xrefOffset = Buffer.byteLength(pdf, 'binary');
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  return Buffer.from(pdf, 'binary');
}
