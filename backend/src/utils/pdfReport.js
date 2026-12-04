/**
 * PDF and spreadsheet building blocks shared by every generated document — the Reports module and,
 * since December 2026, the printable budget proposal — so they look like one system and page alike.
 *
 * Moved out of reportController unchanged, plus the signature block the panel asked for.
 */
const PDFDocument = require('pdfkit');

/*
 * Amounts inside a PDF are written "PHP 1,234.00", not with the peso sign.
 *
 * PDFKit's built-in fonts use WinAnsi encoding, which has no ₱: the sign was written as the two
 * bytes 0x20 0xB1 and every programme report printed its budgets as " ±150,000.00". No TrueType font
 * with the glyph ships with the backend, and embedding one would add a binary asset for a single
 * character, so the PDF uses the ISO code. Spreadsheets and the web UI keep ₱, which they render.
 */
const pdfPHP = (amount) =>
  `PHP ${new Intl.NumberFormat('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount || 0)}`;

const label = (v) => (typeof v === 'string' ? v.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) : (v ?? ''));
const ascii = (v) => String(v ?? '').replace(/[—–]/g, '-').replace(/[^\x20-\x7e]/g, (c) => (c === 'ñ' ? 'n' : c === 'Ñ' ? 'N' : '?'));
const dateText = (d) => (d ? new Date(d).toLocaleDateString('en-PH', { year: 'numeric', month: 'short', day: 'numeric' }) : '—');

/**
 * Start a PDF streamed to `res`. `disposition` is `attachment` for the Reports downloads and
 * `inline` for a document the app previews before it is saved or printed.
 */
const startPdf = (res, filename, title, subtitle, { layout = 'landscape', disposition = 'attachment', header = null } = {}) => {
  const doc = new PDFDocument({ margin: 40, size: 'A4', layout, bufferPages: true });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `${disposition}; filename=${filename}`);
  doc.pipe(res);
  if (header?.length) {
    // The letterhead of a government document: republic, province, municipality, barangay, office.
    doc.font('Helvetica').fontSize(9).fillColor('#333333');
    header.forEach((h, i) => {
      doc.font(i === header.length - 1 ? 'Helvetica-Bold' : 'Helvetica').text(ascii(h), { align: 'center' });
    });
    doc.moveDown(0.8);
  }
  doc.font('Helvetica-Bold').fontSize(16).fillColor('#000000').text(ascii(title), { align: 'center' });
  doc.moveDown(0.3);
  doc.font('Helvetica').fontSize(9).fillColor('#555555')
    .text(ascii(subtitle), { align: 'center' })
    .text(`Generated ${ascii(dateText(new Date()))}`, { align: 'center' });
  doc.fillColor('#000000').moveDown(1);
  return doc;
};

const sectionHeading = (doc, text) => {
  if (doc.y > doc.page.height - 120) doc.addPage();
  doc.moveDown(0.6).font('Helvetica-Bold').fontSize(11).fillColor('#1e3a5f').text(ascii(text), doc.page.margins.left);
  doc.fillColor('#000000').moveDown(0.3);
};

/**
 * Draw a table. `columns` = [{ header, width (fraction of the page), align, value(row) }]. Rows wrap
 * and break across pages, repeating the header. `bold` rows (totals) are passed as `{ __bold: true }`.
 */
const drawTable = (doc, columns, rows, { emptyText = 'No records.' } = {}) => {
  const left = doc.page.margins.left;
  const usable = doc.page.width - doc.page.margins.left - doc.page.margins.right;
  const widths = columns.map((c) => c.width * usable);
  const padding = 3;

  const drawRow = (cells, { bold = false, fill = null, header = false } = {}) => {
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8);
    const heights = cells.map((text, i) => doc.heightOfString(ascii(text), { width: widths[i] - padding * 2 }));
    const height = Math.max(...heights, 10) + padding * 2;
    if (doc.y + height > doc.page.height - doc.page.margins.bottom) {
      doc.addPage();
      if (!header) drawRow(columns.map((c) => c.header), { bold: true, fill: '#e8eef5', header: true });
    }
    const top = doc.y;
    let x = left;
    if (fill) doc.rect(left, top, usable, height).fill(fill).fillColor('#000000');
    cells.forEach((text, i) => {
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8)
        .text(ascii(text), x + padding, top + padding, { width: widths[i] - padding * 2, align: columns[i].align || 'left' });
      x += widths[i];
    });
    doc.moveTo(left, top + height).lineTo(left + usable, top + height).strokeColor('#d0d7e0').lineWidth(0.5).stroke();
    doc.y = top + height;
    doc.x = left;
  };

  drawRow(columns.map((c) => c.header), { bold: true, fill: '#e8eef5', header: true });
  if (!rows.length) {
    doc.font('Helvetica-Oblique').fontSize(8).text(emptyText, left + padding, doc.y + padding);
    doc.moveDown(0.5);
    return;
  }
  rows.forEach((row) => drawRow(columns.map((c) => String(c.value(row) ?? '')), { bold: Boolean(row?.__bold) }));
};

const keyValues = (doc, pairs) => {
  pairs.forEach(([k, v]) => {
    doc.font('Helvetica-Bold').fontSize(9).text(`${ascii(k)}: `, { continued: true });
    doc.font('Helvetica').text(ascii(v));
  });
};

/**
 * Signature lines side by side: the label ("Prepared by:"), a line with the name above it and the
 * position and place below. A signatory with no name leaves the line blank to be signed by hand.
 * Kept together on one page.
 */
const signatureBlock = (doc, signatories = []) => {
  if (!signatories.length) return;
  const left = doc.page.margins.left;
  const usable = doc.page.width - left - doc.page.margins.right;
  if (doc.y + 110 > doc.page.height - doc.page.margins.bottom) doc.addPage();
  doc.moveDown(2);
  const top = doc.y;
  const colWidth = usable / signatories.length;
  const lineWidth = Math.min(colWidth - 20, 210);
  signatories.forEach((s, i) => {
    const x = left + i * colWidth;
    const lineY = top + 44;
    doc.font('Helvetica').fontSize(9).fillColor('#000000').text(`${ascii(s.label)}:`, x, top, { width: colWidth - 10 });
    if (s.name) {
      doc.font('Helvetica-Bold').fontSize(9).text(ascii(s.name.toUpperCase()), x, lineY - 13, { width: lineWidth, align: 'center' });
    }
    doc.moveTo(x, lineY).lineTo(x + lineWidth, lineY).strokeColor('#000000').lineWidth(0.6).stroke();
    doc.font('Helvetica').fontSize(8).fillColor('#000000').text(ascii(s.position), x, lineY + 4, { width: lineWidth, align: 'center' });
    if (s.place) doc.fillColor('#555555').text(ascii(s.place), x, doc.y, { width: lineWidth, align: 'center' });
  });
  doc.fillColor('#000000');
  doc.x = left;
  doc.y = top + 90;
};

/**
 * Number the pages and close the document.
 *
 * The footer sits inside the bottom margin, and PDFKit starts a NEW page for any text placed below
 * the margin — so every generated report used to end with an extra page holding nothing but
 * "SKIMS - page 1 of 1". The margin is lifted while the footer is written, then put back.
 */
const finishPdf = (doc) => {
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i += 1) {
    doc.switchToPage(i);
    const { bottom } = doc.page.margins;
    doc.page.margins.bottom = 0;
    doc.font('Helvetica').fontSize(7).fillColor('#888888')
      .text(`SKIMS - page ${i + 1} of ${range.count}`, doc.page.margins.left, doc.page.height - 30, { align: 'right', width: doc.page.width - doc.page.margins.left - doc.page.margins.right, lineBreak: false });
    doc.page.margins.bottom = bottom;
  }
  doc.end();
};

/**
 * The same signature block at the foot of a worksheet: each signatory in its own pair of columns,
 * label, then the name (bold, over a rule), then position and place.
 */
const addSignatureRows = (sheet, signatories = []) => {
  if (!signatories.length) return;
  const colOf = (i) => 1 + i * 3;
  const addRow = (valueOf) => {
    const values = [];
    signatories.forEach((s, i) => { values[colOf(i) - 1] = valueOf(s); });
    return sheet.addRow(values);
  };
  sheet.addRow([]);
  sheet.addRow([]);
  addRow((s) => `${s.label}:`);
  sheet.addRow([]);
  const names = addRow((s) => (s.name ? s.name.toUpperCase() : ''));
  signatories.forEach((_, i) => {
    const cell = names.getCell(colOf(i));
    cell.font = { bold: true };
    cell.border = { bottom: { style: 'thin' } };
  });
  addRow((s) => s.position);
  addRow((s) => s.place);
};

module.exports = {
  pdfPHP, label, ascii, dateText,
  startPdf, sectionHeading, drawTable, keyValues, signatureBlock, finishPdf, addSignatureRows,
};
