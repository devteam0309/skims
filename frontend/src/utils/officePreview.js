/**
 * Word (.docx) and Excel (.xlsx) files previewed in the app (December 2026 panel round: "the
 * supporting documents and the Documents module should have an option to preview, before download").
 *
 *   Word   docx-preview lays the document out as pages — headings, fonts, tables, images.
 *   Excel  read-excel-file reads every sheet's cell values; the page renders them as text.
 *
 * Both libraries are loaded only when such a file is opened, so they cost the rest of the app
 * nothing. The older binary formats (.doc, .xls) are not previewed.
 *
 * ## A Word file is untrusted HTML
 *
 * docx-preview turns the document into HTML, and the document chooses some of it. Checked in its
 * source (0.4.1): a hyperlink's target is copied into `href` verbatim, so a `javascript:` link runs
 * in the page that renders it; and embedded HTML ("altChunks", on by default) is rendered into an
 * <iframe srcdoc>, which shares the page's origin. Rendered straight into the app, a crafted
 * receipt could act as whoever opened it.
 *
 * So a Word preview is rendered inside its own frame (DocxPreview in OfficePreview.jsx):
 *   - `sandbox` without `allow-scripts`: nothing in the frame — or in any frame inside it — can run;
 *   - a Content-Security-Policy that lets the document load nothing from the network, only the
 *     images and fonts it carries inside itself;
 *   - altChunks and comments turned off, and every link that is not http(s), mailto or an in-page
 *     anchor disarmed, as defence in depth behind the sandbox.
 */

/* ------------------------------------------------------------------------------------------ */
/* Word                                                                                        */
/* ------------------------------------------------------------------------------------------ */

export const DOCX_OPTIONS = {
  inWrapper: true,
  breakPages: true,
  ignoreLastRenderedPageBreak: true,
  // Images as data: URLs — the frame's policy allows those and nothing fetched from elsewhere.
  useBase64URL: true,
  renderAltChunks: false,
  renderComments: false,
  renderChanges: false,
  experimental: false,
};

/** The empty page a Word document is rendered into. Its policy is in force before anything is. */
export const DOCX_FRAME_SHELL = [
  '<!doctype html><html><head><meta charset="utf-8">',
  '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data: blob:; font-src data: blob:; style-src \'unsafe-inline\'">',
  '<style>html,body{margin:0;background:#e5e7eb}</style>',
  // Styles and body in containers of their own: docx-preview empties what it is given, and the
  // policy above must not be emptied with it.
  '</head><body><div id="docx-styles"></div><div id="docx-body"></div></body></html>',
].join('');

const SAFE_HREF = /^(https?:|mailto:|#)/i;
const ACTIVE_ELEMENTS = 'script, iframe, frame, object, embed, form, base, meta';

/**
 * Remove anything in a rendered document that could act rather than display: links other than
 * http(s), mailto and in-page anchors; script-capable elements; inline event handlers. Real links
 * open in a new tab without a reference back to the app.
 */
export const disarmDocument = (root) => {
  root.querySelectorAll(ACTIVE_ELEMENTS).forEach((el) => el.remove());
  root.querySelectorAll('*').forEach((el) => {
    [...el.attributes].forEach((attr) => {
      if (/^on/i.test(attr.name)) el.removeAttribute(attr.name);
    });
  });
  root.querySelectorAll('[href]').forEach((el) => {
    const href = (el.getAttribute('href') || '').trim();
    if (!SAFE_HREF.test(href)) {
      el.removeAttribute('href');
    } else if (!href.startsWith('#')) {
      el.setAttribute('target', '_blank');
      el.setAttribute('rel', 'noopener noreferrer');
    }
  });
};

/** Render a Word document into `body` (its styles into `styles`), then disarm it. */
export const renderDocx = async (data, { body, styles }) => {
  const { renderAsync } = await import('docx-preview');
  await renderAsync(data, body, styles, DOCX_OPTIONS);
  disarmDocument(body);
};

/* ------------------------------------------------------------------------------------------ */
/* Excel                                                                                       */
/* ------------------------------------------------------------------------------------------ */

export const columnName = (index) => {
  let n = index + 1;
  let name = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    name = String.fromCharCode(65 + r) + name;
    n = Math.floor((n - 1) / 26);
  }
  return name;
};

/** A cell as it reads: dates as dates, numbers grouped, booleans as Excel prints them. */
export const cellText = (value) => {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return '';
    const iso = value.toISOString();
    return iso.endsWith('T00:00:00.000Z') ? iso.slice(0, 10) : `${iso.slice(0, 10)} ${iso.slice(11, 16)}`;
  }
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (typeof value === 'number') return value.toLocaleString('en-PH', { maximumFractionDigits: 10 });
  return String(value);
};

/**
 * An Excel workbook as `{ sheets: [{ name, rows: [{ number, values }], columns, truncated }] }`,
 * every value already display text. Large sheets are cut at `maxRows` × `maxColumns`, and say so.
 * `read` is the reader to use — read-excel-file's browser build unless a test supplies another.
 */
export const readWorkbook = async (data, {
  maxRows = 500, maxColumns = 40, maxSheets = 20, read,
} = {}) => {
  const reader = read || (await import('read-excel-file/browser')).default;
  const sheets = await reader(data);
  return {
    sheets: sheets.slice(0, maxSheets).map(({ sheet, data: grid }) => {
      const rows = grid.slice(0, maxRows).map((row, i) => ({
        number: i + 1,
        values: row.slice(0, maxColumns).map(cellText),
      }));
      return {
        name: sheet,
        rows,
        columns: rows.reduce((n, r) => Math.max(n, r.values.length), 0),
        truncated: grid.length > maxRows || grid.some((row) => row.length > maxColumns),
      };
    }),
  };
};
