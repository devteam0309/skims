import useFiscalYearStore from '../../store/fiscalYearStore';
import { fiscalYearOptions } from '../../utils/fiscalYear';

/**
 * The fiscal-year filter on every module's toolbar. All of them share the one choice
 * (store/fiscalYearStore.js); `onChange` lets a page go back to its first page of results.
 */
export default function FiscalYearSelect({ id = 'fiscal-year-filter', onChange }) {
  const fiscalYear = useFiscalYearStore((s) => s.fiscalYear);
  const setFiscalYear = useFiscalYearStore((s) => s.setFiscalYear);
  return (
    <div>
      <label htmlFor={id} className="sr-only">Fiscal year</label>
      <select
        id={id}
        value={fiscalYear}
        onChange={(e) => { setFiscalYear(e.target.value); onChange?.(e.target.value); }}
        className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm font-medium text-gray-700 outline-none focus:border-navy-700 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200"
      >
        <option value="">All fiscal years</option>
        {fiscalYearOptions().map((y) => <option key={y} value={String(y)}>FY {y}</option>)}
      </select>
    </div>
  );
}
