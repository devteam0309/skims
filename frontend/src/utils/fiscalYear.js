/**
 * Fiscal years on the client (December 2026 panel round). A Philippine LGU fiscal year is the
 * calendar year. Which records belong to a year is decided by the server (backend
 * utils/fiscalYear.js); this only supplies the choices and the default.
 */

/** The first fiscal year SKIMS holds records for. */
export const FIRST_FISCAL_YEAR = 2022;

/** This year, by this computer's clock — the default the lists open on. */
export const currentFiscalYear = () => new Date().getFullYear();

/** Every selectable year, newest first: from the first year SKIMS holds through next year. */
export const fiscalYearOptions = () => {
  const years = [];
  for (let y = currentFiscalYear() + 1; y >= FIRST_FISCAL_YEAR; y -= 1) years.push(y);
  return years;
};

/** The fiscal year of a `YYYY-MM-DD` form value, or null. */
export const yearOfDateInput = (value) => {
  const year = Number.parseInt(String(value || '').slice(0, 4), 10);
  return Number.isInteger(year) && year >= FIRST_FISCAL_YEAR ? year : null;
};

/**
 * The canonical form the server stores a typed category in (backend utils/labels.js), so a category
 * typed as "Peace & Order" is matched to the budget's `peace_and_order` allocation the same way here.
 */
export const normalizeLabel = (value) => String(value || '')
  .trim()
  .toLowerCase()
  .replace(/&/g, ' and ')
  .replace(/[^a-z0-9]+/g, '_')
  .replace(/^_+|_+$/g, '');

/** The allocation a budget makes to a programme category, or null. */
export const allocationFor = (budget, category) => {
  const key = normalizeLabel(category);
  if (!key) return null;
  return (budget?.allocations || []).find((a) => !a.program && normalizeLabel(a.category) === key) || null;
};

/** `{ fiscalYear }` for a query when one is chosen; nothing for "all years". */
export const fiscalYearParam = (fiscalYear) => (fiscalYear ? { fiscalYear } : {});
