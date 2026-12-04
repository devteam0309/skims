import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { currentFiscalYear } from '../utils/fiscalYear';

/**
 * The fiscal year every module is filtered by (December 2026 panel round).
 *
 * One choice shared by Budgets, Expenses, Liquidations, Programs, Documents and the Dashboard, so
 * picking FY 2027 on one page does not leave the next page mixing years — "para hindi halo-halo ang
 * laman". Opens on the current year; an empty string means every year. Kept for the browser tab's
 * session only, so a new day starts on the current year again.
 */
const useFiscalYearStore = create(
  persist(
    (set) => ({
      fiscalYear: String(currentFiscalYear()),
      setFiscalYear: (fiscalYear) => set({ fiscalYear: fiscalYear ? String(fiscalYear) : '' }),
    }),
    { name: 'skims-fiscal-year', storage: createJSONStorage(() => sessionStorage) }
  )
);

export default useFiscalYearStore;
