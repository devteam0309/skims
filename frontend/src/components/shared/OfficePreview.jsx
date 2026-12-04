import { useEffect, useRef, useState } from 'react';
import { FileWarning } from 'lucide-react';
import { columnName, renderDocx, DOCX_FRAME_SHELL } from '../../utils/officePreview';

/*
 * Renders Word and Excel previews (utils/officePreview.js). A Word document is laid out by
 * docx-preview inside a sandboxed frame that can run nothing and load nothing; an Excel workbook is
 * cell values rendered as React text. Neither lets a file's contents act on the app.
 */

/** A Word document, laid out as pages inside its own sandboxed frame. */
export function DocxPreview({ data }) {
  const frameRef = useRef(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return undefined;
    let cancelled = false;
    setError(null);
    // Runs once the frame's own page — with its policy — has loaded; before that there is nothing
    // to render into, and rendering into the initial blank page would skip the policy.
    const render = () => {
      const doc = frame.contentDocument;
      const body = doc?.getElementById('docx-body');
      if (!body) return;
      renderDocx(data, { body, styles: doc.getElementById('docx-styles') })
        .catch((err) => { if (!cancelled) setError(err?.message || 'This document could not be read for preview'); });
    };
    frame.addEventListener('load', render);
    render();
    return () => { cancelled = true; frame.removeEventListener('load', render); };
  }, [data]);

  return (
    <div className="space-y-2">
      {error && (
        <p role="alert" className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-200">
          <FileWarning size={16} aria-hidden="true" className="shrink-0" />
          {error}. Download it to open it.
        </p>
      )}
      <iframe
        ref={frameRef}
        title="Document preview"
        // No allow-scripts: nothing in the document runs. allow-same-origin lets this page render
        // into the frame; allow-popups lets a real link open in a new tab, outside the sandbox.
        sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
        srcDoc={DOCX_FRAME_SHELL}
        className="h-[70vh] w-full rounded-lg border border-gray-200 bg-gray-200 dark:border-gray-700"
      />
    </div>
  );
}

/** An Excel workbook: one tab per sheet, cells under column letters and row numbers. */
export function XlsxPreview({ workbook }) {
  const [active, setActive] = useState(0);
  const sheet = workbook.sheets[active];
  if (!sheet) return <p className="text-sm text-gray-600 dark:text-gray-300">This workbook has no sheets to show.</p>;
  const columns = Array.from({ length: sheet.columns }, (_, i) => columnName(i));
  return (
    <div className="space-y-2">
      {workbook.sheets.length > 1 && (
        <div role="tablist" aria-label="Sheets" className="flex flex-wrap gap-1">
          {workbook.sheets.map((s, i) => (
            <button
              key={s.name}
              type="button"
              role="tab"
              aria-selected={i === active}
              onClick={() => setActive(i)}
              className={`rounded-lg px-3 py-1 text-xs font-medium ${i === active ? 'bg-navy-900 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-200'}`}
            >
              {s.name}
            </button>
          ))}
        </div>
      )}
      <div className="max-h-[65vh] overflow-auto rounded-lg border border-gray-200 dark:border-gray-700">
        <table className="border-collapse text-xs" aria-label={`Sheet ${sheet.name}`}>
          <thead className="sticky top-0 bg-gray-100 dark:bg-gray-800">
            <tr>
              <th scope="col" className="border border-gray-200 px-2 py-1 text-gray-500 dark:border-gray-700"><span className="sr-only">Row</span></th>
              {columns.map((c) => <th key={c} scope="col" className="border border-gray-200 px-2 py-1 font-medium text-gray-500 dark:border-gray-700">{c}</th>)}
            </tr>
          </thead>
          <tbody>
            {sheet.rows.map((row) => (
              <tr key={row.number}>
                <th scope="row" className="border border-gray-200 bg-gray-50 px-2 py-1 font-medium text-gray-500 dark:border-gray-700 dark:bg-gray-800">{row.number}</th>
                {columns.map((c, i) => (
                  <td key={c} className="whitespace-pre-wrap border border-gray-200 px-2 py-1 text-gray-900 dark:border-gray-700 dark:text-gray-100">{row.values[i] ?? ''}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {sheet.truncated && <p className="meta-text">Only the first part of this sheet is shown. Download the file to see all of it.</p>}
    </div>
  );
}
