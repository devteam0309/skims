/**
 * Fiscal years (December 2026 panel round).
 *
 * The panel asked for every module to be filterable by fiscal year, and for last year's budget to
 * stop being offered once a new year is in use. A Philippine local-government fiscal year is the
 * calendar year, so a record's fiscal year is read from the record itself:
 *
 *   budget       its `fiscalYear`
 *   program      its `fiscalYear` — the year of the budget it is funded from (set on create since
 *                this round); programmes written before that fall back to the year they start
 *   expense      the year of its transaction date
 *   liquidation  the fiscal year of the programme it accounts for
 *   document     its `fiscalYear` when the uploader gave one, else the year it was uploaded
 *
 * Never the clock of whoever is asking. The panel tested by moving a laptop's date to 2027 while
 * the server kept the real one; a rule tied to the record's own dates behaves the same for both.
 *
 * Date-only values (a transaction date, a programme start) are stored as UTC midnight by the
 * forms, so year boundaries are taken in UTC.
 */

const MIN_YEAR = 2000;
const MAX_YEAR = 2100;

/** A fiscal year from a query or body value, or null when absent or not a plausible year. */
const parseFiscalYear = (value) => {
  if (value === undefined || value === null || value === '') return null;
  const year = Number.parseInt(String(value), 10);
  if (!Number.isInteger(year) || year < MIN_YEAR || year > MAX_YEAR) return null;
  return year;
};

/** `{ $gte, $lt }` covering one calendar year, for a date field. */
const yearRange = (year) => ({
  $gte: new Date(Date.UTC(year, 0, 1)),
  $lt: new Date(Date.UTC(year + 1, 0, 1)),
});

/** The fiscal year a date belongs to. */
const yearOf = (date) => {
  const d = date instanceof Date ? date : new Date(date);
  return Number.isNaN(d.getTime()) ? null : d.getUTCFullYear();
};

/**
 * Add a clause to a filter without disturbing an `$or` already there (a search term's, or the
 * scope helper's). Same convention as utils/scope.js.
 */
const andClause = (filter, clause) => {
  filter.$and = [...(filter.$and || []), clause];
  return filter;
};

/** Programmes of one fiscal year: their own `fiscalYear`, or — for older ones — the year they start. */
const programYearClause = (year) => ({
  $or: [
    { fiscalYear: year },
    { fiscalYear: null, startDate: yearRange(year) },
  ],
});

/** Documents of one fiscal year: the year given at upload, or the year they were uploaded. */
const documentYearClause = (year) => ({
  $or: [
    { fiscalYear: year },
    { fiscalYear: null, createdAt: yearRange(year) },
  ],
});

module.exports = {
  parseFiscalYear, yearRange, yearOf, andClause, programYearClause, documentYearClause,
};
