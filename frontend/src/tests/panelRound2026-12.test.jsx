/**
 * Frontend half of the December 2026 panel round. Services are mocked: these pin what each screen
 * does with what the API returns; the API's own rules are pinned by backend panelRound2026-12.
 *
 *   2   Word and Excel files preview in the app (docx-preview, read-excel-file) — nothing in them runs
 *   6   a programme cannot be created without an approved budget allocating to its category: a dialog
 *       says why, and the allotment shows beside the linked budget
 *   7   the expense form offers approved programmes, and their budget follows
 *   8   a liquidation report fills its amounts and budget from the programme
 *   1/3/4/9/14  budgets: date submitted, rejection reason, details by category, print, visible delete
 *   12  the fiscal-year filter reaches the API
 */
import { describe, it, expect, vi, beforeEach, beforeAll } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { renderDocx, disarmDocument, readWorkbook } from '../utils/officePreview';
import FilePreview, { previewKind } from '../components/shared/FilePreview';
import ProgramCreate from '../pages/programs/ProgramCreate';
import Expenses from '../pages/funds/Expenses';
import Liquidations from '../pages/funds/Liquidations';
import Budgets from '../pages/funds/Budgets';
import useAuthStore from '../store/authStore';
import useFiscalYearStore from '../store/fiscalYearStore';
import { currentFiscalYear } from '../utils/fiscalYear';
import { budgetService, expenseService, liquidationService } from '../services/budgetService';
import { programService } from '../services/programService';
import { documentService, municipalityService } from '../services/documentService';
import { confirm } from '../utils/confirm';
import { DOCX_BASE64, XLSX_BASE64 } from './fixtures-office';

/*
 * read-excel-file's BROWSER build needs real Web Workers, which jsdom does not have; its Node build
 * is the same parser behind a different file reader, so the tests read through that. The browser
 * build itself was checked in Chrome.
 */
vi.mock('read-excel-file/browser', async () => {
  const node = await import('read-excel-file/node');
  return { default: (input, options) => node.default(Buffer.from(input), options) };
});

vi.mock('../services/budgetService', () => ({
  budgetService: {
    getAll: vi.fn(), getSummary: vi.fn(), getDeleted: vi.fn(), getBreakdown: vi.fn(), proposal: vi.fn(),
    delete: vi.fn(), approve: vi.fn(), reject: vi.fn(),
  },
  expenseService: { getAll: vi.fn(), getSummary: vi.fn(), getDeleted: vi.fn(), create: vi.fn(), delete: vi.fn(), getById: vi.fn() },
  liquidationService: { getAll: vi.fn(), getDeleted: vi.fn(), create: vi.fn(), delete: vi.fn(), getById: vi.fn() },
}));
vi.mock('../services/programService', () => ({ programService: { getAll: vi.fn(), create: vi.fn() } }));
vi.mock('../services/documentService', () => ({
  documentService: { getAll: vi.fn() },
  municipalityService: { getAll: vi.fn(), getBarangays: vi.fn(), getAllBarangays: vi.fn() },
}));
vi.mock('../utils/confirm', () => ({
  confirm: {
    notice: vi.fn(), create: vi.fn(), archive: vi.fn(), financial: vi.fn(), save: vi.fn(),
    submit: vi.fn(), approve: vi.fn(), rejectWithReason: vi.fn(), delete: vi.fn(),
  },
  escapeHtml: (v) => String(v),
}));

const YEAR = currentFiscalYear();
const bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const page = (rows = []) => ({ data: { data: rows, meta: { page: 1, limit: 10, total: rows.length, pages: 1 } } });

const mount = (ui) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><MemoryRouter>{ui}</MemoryRouter></QueryClientProvider>);
};

beforeAll(() => {
  // jsdom has no object URLs; the preview only needs them to exist.
  URL.createObjectURL = vi.fn(() => 'blob:preview');
  URL.revokeObjectURL = vi.fn();
});

beforeEach(() => {
  vi.clearAllMocks();
  useFiscalYearStore.setState({ fiscalYear: String(YEAR) });
  municipalityService.getAll.mockResolvedValue({ data: { data: [] } });
  municipalityService.getBarangays.mockResolvedValue({ data: { data: [] } });
  municipalityService.getAllBarangays.mockResolvedValue({ data: { data: [] } });
  documentService.getAll.mockResolvedValue(page());
  budgetService.getSummary.mockResolvedValue({ data: { data: {} } });
  budgetService.getDeleted.mockResolvedValue(page());
  expenseService.getSummary.mockResolvedValue({ data: { data: { byType: [] } } });
  expenseService.getDeleted.mockResolvedValue(page());
  liquidationService.getDeleted.mockResolvedValue(page());
});

/* --------------------------------------------------------------------------------------------- */

describe('Word and Excel preview in the app (2)', () => {
  const renderInto = async () => {
    const styles = document.createElement('div');
    const body = document.createElement('div');
    document.body.append(styles, body);
    await renderDocx(bytes(DOCX_BASE64).buffer, { body, styles });
    return body;
  };

  it('lays a Word document out with its heading, bold text and table', async () => {
    const body = await renderInto();
    expect(body.textContent).toContain('Activity Proposal');
    expect(body.textContent).toContain('Boac Covered Court');
    expect([...body.querySelectorAll('td')].map((td) => td.textContent)).toEqual(['Item', 'Cost', 'Jerseys', '1,500']);
  });

  it('keeps script-like text as text and disarms a javascript: link; a real link opens in a new tab', async () => {
    const body = await renderInto();
    expect(body.textContent).toContain('<script>alert(1)</script>');
    expect(body.querySelector('script')).toBeNull();
    const links = Object.fromEntries([...body.querySelectorAll('a')].map((a) => [a.textContent, a]));
    expect(links['Click me'].hasAttribute('href')).toBe(false);
    expect(links['Official rules'].getAttribute('href')).toBe('https://example.gov.ph/rules');
    expect(links['Official rules'].getAttribute('target')).toBe('_blank');
    expect(links['Official rules'].getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('strips script-capable elements and inline handlers from anything rendered', () => {
    const root = document.createElement('div');
    root.innerHTML = '<p onclick="x()">Hi</p><iframe srcdoc="x"></iframe><a href=" JavaScript:x()">y</a><object></object><a href="#top">top</a>';
    disarmDocument(root);
    expect(root.innerHTML).toBe('<p>Hi</p><a>y</a><a href="#top">top</a>');
  });

  it('renders Word inside a sandboxed frame that can run nothing and fetch nothing', async () => {
    const blob = new Blob([bytes(DOCX_BASE64)], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
    render(<FilePreview file={{ key: 'd', name: 'proposal.docx', type: blob.type }} load={() => Promise.resolve({ data: blob })} onClose={() => {}} />);
    const frame = await screen.findByTitle('Document preview');
    expect(frame.getAttribute('sandbox').split(' ')).not.toContain('allow-scripts');
    expect(frame.getAttribute('srcdoc')).toContain("default-src 'none'");
    expect(screen.getByRole('button', { name: /download/i })).toBeEnabled();
  });

  it('reads an Excel workbook: every sheet, dates as dates, rows where they are', async () => {
    const { sheets } = await readWorkbook(bytes(XLSX_BASE64).buffer);
    expect(sheets.map((s) => s.name)).toEqual(['Expenses', 'Notes']);
    expect(sheets[0].rows[0].values).toEqual(['Item', 'Date', 'Amount', '', 'Paid']);
    expect(sheets[0].rows[1].values).toEqual(['Jerseys', '2027-01-15', '1,500.5', '', 'TRUE']);
    expect(sheets[1].rows.at(-1)).toMatchObject({ number: 3, values: ['', 'Paid in full'] });
  });

  it('shows an Excel file with a tab per sheet', async () => {
    const user = userEvent.setup();
    const blob = new Blob([bytes(XLSX_BASE64)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    render(<FilePreview file={{ key: 'x', name: 'expenses.xlsx', type: blob.type }} load={() => Promise.resolve({ data: blob })} onClose={() => {}} />);
    expect(await screen.findByRole('table', { name: 'Sheet Expenses' })).toHaveTextContent('Jerseys');
    await user.click(screen.getByRole('tab', { name: 'Notes' }));
    expect(screen.getByRole('table', { name: 'Sheet Notes' })).toHaveTextContent('Paid in full');
  });

  it('explains the older .doc and .xls formats instead of failing', async () => {
    render(<FilePreview file={{ key: 'l', name: 'old.doc', type: 'application/msword' }} load={() => Promise.resolve({ data: new Blob(['x']) })} onClose={() => {}} />);
    expect(await screen.findByText(/older Word or Excel format/)).toBeInTheDocument();
    expect(previewKind('', 'ledger.XLS')).toBe('legacy');
    expect(previewKind('application/pdf', 'x')).toBe('pdf');
  });
});

/* --------------------------------------------------------------------------------------------- */

describe('creating a programme needs an approved budget allocating to its category (6)', () => {
  const fill = async (user, category = 'Sports') => {
    await user.type(screen.getByLabelText(/Program Title/), 'Youth Sports Fest');
    await user.type(screen.getByLabelText(/^Description/), 'A sports festival for the youth of the municipality.');
    await user.type(screen.getByLabelText(/^Category/), category);
    await user.type(screen.getByLabelText(/^Start Date/), `${YEAR}-03-01`);
    await user.type(screen.getByLabelText(/^End Date/), `${YEAR}-03-20`);
    await user.type(screen.getByLabelText(/Target Participants/), '50');
  };
  const approved = {
    _id: 'b1', title: `Boac FY ${YEAR}`, fiscalYear: YEAR, status: 'approved',
    allocations: [{ _id: 'a1', category: 'sports', amount: 30000 }, { _id: 'a2', category: 'education', amount: 20000 }],
  };

  beforeEach(() => {
    useAuthStore.setState({ user: { _id: 'admin', role: 'municipal_admin', municipality: { _id: 'boac', name: 'Boac' } }, isAuthenticated: true });
  });

  it('blocks with a dialog when the fiscal year has no budget, and sends nothing', async () => {
    const user = userEvent.setup();
    budgetService.getAll.mockResolvedValue(page([]));
    mount(<ProgramCreate />);
    await waitFor(() => expect(screen.getByTestId('program-funding')).toHaveTextContent(`There is no fiscal year ${YEAR} budget`));
    await fill(user);
    await user.click(screen.getByRole('button', { name: 'Create Program' }));
    await waitFor(() => expect(confirm.notice).toHaveBeenCalled());
    expect(confirm.notice.mock.calls[0][0].text).toMatch(/created and approved first/);
    expect(programService.create).not.toHaveBeenCalled();
  });

  it('blocks while the budget is awaiting approval', async () => {
    const user = userEvent.setup();
    budgetService.getAll.mockResolvedValue(page([{ ...approved, status: 'pending_approval' }]));
    mount(<ProgramCreate />);
    await fill(user);
    await user.click(screen.getByRole('button', { name: 'Create Program' }));
    await waitFor(() => expect(confirm.notice.mock.calls[0][0].text).toMatch(/still awaiting approval/));
  });

  it('shows the category\'s allotment beside the linked budget, and blocks a category with none', async () => {
    const user = userEvent.setup();
    budgetService.getAll.mockResolvedValue(page([approved]));
    budgetService.getBreakdown.mockResolvedValue({ data: { data: { categories: [{ _id: 'a1', committed: 10000 }] } } });
    mount(<ProgramCreate />);
    await user.type(await screen.findByLabelText(/^Category/), 'Sports');
    await waitFor(() => expect(screen.getByTestId('program-funding')).toHaveTextContent('Allotted for Sports: ₱30,000.00 · available ₱20,000.00'));
    expect(budgetService.getAll).toHaveBeenCalledWith(expect.objectContaining({ fiscalYear: YEAR, level: 'municipal' }));

    await user.clear(screen.getByLabelText(/^Category/));
    await fill(user, 'Culture');
    await user.click(screen.getByRole('button', { name: 'Create Program' }));
    await waitFor(() => expect(confirm.notice.mock.calls[0][0].text).toMatch(/no allocation for "Culture"/));
    expect(programService.create).not.toHaveBeenCalled();
  });

  it('creates it — with the fiscal year and its attachments — when the budget allocates to the category', async () => {
    const user = userEvent.setup();
    budgetService.getAll.mockResolvedValue(page([approved]));
    budgetService.getBreakdown.mockResolvedValue({ data: { data: { categories: [] } } });
    confirm.create.mockResolvedValue({ isConfirmed: true });
    programService.create.mockResolvedValue({ data: { data: { _id: 'p1' } } });
    mount(<ProgramCreate />);
    await fill(user);
    await user.upload(document.getElementById('program-attachments'), new File(['%PDF'], 'proposal.pdf', { type: 'application/pdf' }));
    await user.click(screen.getByRole('button', { name: 'Create Program' }));
    await waitFor(() => expect(programService.create).toHaveBeenCalled());
    const body = programService.create.mock.calls[0][0];
    expect(body.get('fiscalYear')).toBe(String(YEAR));
    expect(body.get('category')).toBe('Sports');
    expect(body.getAll('attachments')[0].name).toBe('proposal.pdf');
    expect(body.getAll('documentTypes')).toEqual(['attachment']);
  });
});

/* --------------------------------------------------------------------------------------------- */

describe('the expense form offers approved programmes, and their budget follows (5, 7)', () => {
  it('asks for approved programmes of the transaction year whatever their progress', async () => {
    const user = userEvent.setup();
    useAuthStore.setState({ user: { _id: 't', role: 'sk_treasurer', municipality: { _id: 'boac' }, barangay: { _id: 'agot', name: 'Agot' } }, isAuthenticated: true });
    expenseService.getAll.mockResolvedValue(page());
    budgetService.getAll.mockResolvedValue(page([
      { _id: 'b-own', title: 'Agot allocation', fiscalYear: YEAR, barangay: { name: 'Agot' }, totalBudget: 50000, disbursedAmount: 0 },
      { _id: 'b-other', title: 'Agot reserve', fiscalYear: YEAR, barangay: { name: 'Agot' }, totalBudget: 1000, disbursedAmount: 0 },
    ]));
    programService.getAll.mockResolvedValue(page([{ _id: 'p1', title: 'Sports Fest', budgetRef: { _id: 'b-own', title: 'Agot allocation', fiscalYear: YEAR } }]));

    mount(<Expenses />);
    await user.click(await screen.findByRole('button', { name: /Record Expense/ }));
    await waitFor(() => expect(programService.getAll).toHaveBeenCalledWith({
      approvalStatus: 'approved', status: 'planned,ongoing,delayed,completed', fiscalYear: YEAR, limit: 100,
    }));
    expect(budgetService.getAll).toHaveBeenCalledWith({ status: 'approved', fiscalYear: YEAR, limit: 100 });

    await user.selectOptions(await screen.findByLabelText(/^Program/), 'p1');
    expect(screen.getByLabelText(/^Charged to/)).toHaveValue('b-own');
  });

  describe('linking a budget fills in the program when only one is funded from it (panel advice 3)', () => {
    const treasurer = () => useAuthStore.setState({ user: { _id: 't', role: 'sk_treasurer', municipality: { _id: 'boac' }, barangay: { _id: 'agot', name: 'Agot' } }, isAuthenticated: true });
    const budget = (id, title) => ({ _id: id, title, fiscalYear: YEAR, barangay: { name: 'Agot' }, totalBudget: 50000, disbursedAmount: 0 });
    const program = (id, title, budgetId) => ({ _id: id, title, budgetRef: { _id: budgetId, title: budgetId, fiscalYear: YEAR } });
    const open = async (user) => {
      mount(<Expenses />);
      await user.click(await screen.findByRole('button', { name: /Record Expense/ }));
      await screen.findByRole('option', { name: /Sports Fest/ });
    };

    beforeEach(() => {
      treasurer();
      expenseService.getAll.mockResolvedValue(page());
      budgetService.getAll.mockResolvedValue(page([budget('b-sports', 'Sports fund'), budget('b-general', 'General fund')]));
      programService.getAll.mockResolvedValue(page([
        program('p1', 'Sports Fest', 'b-sports'),
        program('p2', 'Tree Planting', 'b-general'),
        program('p3', 'Reading Hour', 'b-general'),
      ]));
    });

    it('fills the one program, and leaves a choice of several to the officer', async () => {
      const user = userEvent.setup();
      await open(user);
      await user.selectOptions(screen.getByLabelText(/^Charged to/), 'b-sports');
      expect(screen.getByLabelText(/^Program/)).toHaveValue('p1');
      // Two programs are funded from the general fund: the program chosen from another budget is
      // cleared, and none is guessed.
      await user.selectOptions(screen.getByLabelText(/^Charged to/), 'b-general');
      expect(screen.getByLabelText(/^Program/)).toHaveValue('');
    });

    it('keeps a program already chosen from the same budget', async () => {
      const user = userEvent.setup();
      await open(user);
      await user.selectOptions(screen.getByLabelText(/^Program/), 'p3');
      expect(screen.getByLabelText(/^Charged to/)).toHaveValue('b-general');
      await user.selectOptions(screen.getByLabelText(/^Charged to/), 'b-general');
      expect(screen.getByLabelText(/^Program/)).toHaveValue('p3');
    });

    it("pre-selects a treasurer's only budget together with its only program", async () => {
      const user = userEvent.setup();
      budgetService.getAll.mockResolvedValue(page([budget('b-sports', 'Sports fund')]));
      programService.getAll.mockResolvedValue(page([program('p1', 'Sports Fest', 'b-sports')]));
      await open(user);
      await waitFor(() => expect(screen.getByLabelText(/^Charged to/)).toHaveValue('b-sports'));
      expect(screen.getByLabelText(/^Program/)).toHaveValue('p1');
    });
  });
});

describe('a liquidation report fills itself from its programme (8)', () => {
  it('links the programme\'s budget, takes its amount as the total, and ticks its approved expenses', async () => {
    const user = userEvent.setup();
    useAuthStore.setState({ user: { _id: 't', role: 'sk_treasurer', municipality: { _id: 'boac' }, barangay: { _id: 'agot', name: 'Agot' } }, isAuthenticated: true });
    liquidationService.getAll.mockResolvedValue(page());
    programService.getAll.mockResolvedValue(page([{
      _id: 'p1', title: 'Sports Fest', budget: 20000, budgetRef: { _id: 'b1', title: 'Agot allocation', fiscalYear: YEAR },
    }]));
    expenseService.getAll.mockResolvedValue(page([
      { _id: 'e1', title: 'Jerseys', amount: 4000, referenceNumber: 'EXP-1', transactionDate: `${YEAR}-02-01` },
      { _id: 'e2', title: 'Trophies', amount: 6000, referenceNumber: 'EXP-2', transactionDate: `${YEAR}-02-02` },
    ]));

    mount(<Liquidations />);
    await user.click(await screen.findByRole('button', { name: /New Liquidation/ }));
    await waitFor(() => expect(programService.getAll).toHaveBeenCalledWith({ approvalStatus: 'approved', fiscalYear: YEAR, limit: 100 }));
    await user.selectOptions(await screen.findByLabelText(/^Program/), 'p1');

    expect(screen.getByTestId('liq-linked-budget')).toHaveTextContent(`Agot allocation — FY ${YEAR}`);
    expect(screen.getByLabelText(/^Total Amount/)).toHaveValue(20000);
    expect(screen.getByLabelText(/^Total Amount/)).toHaveAttribute('readonly');
    await waitFor(() => expect(screen.getByLabelText(/^Liquidated Amount/)).toHaveValue(10000));
    expect(expenseService.getAll).toHaveBeenCalledWith({ status: 'approved', program: 'p1', limit: 100 });

    // Panel advice 1: the liquidated amount follows the ticks.
    await user.click(screen.getByRole('checkbox', { name: /Trophies/ }));
    expect(screen.getByLabelText(/^Liquidated Amount/)).toHaveValue(4000);
    await user.click(screen.getByRole('checkbox', { name: /Trophies/ }));
    expect(screen.getByLabelText(/^Liquidated Amount/)).toHaveValue(10000);
    // With nothing ticked it is the officer's to type again.
    await user.click(screen.getByRole('checkbox', { name: /Trophies/ }));
    await user.click(screen.getByRole('checkbox', { name: /Jerseys/ }));
    expect(screen.getByLabelText(/^Liquidated Amount/)).not.toHaveAttribute('readonly');
  });

  it('offers only this fiscal year — a budget whose year has passed is not offered (panel advice 2)', async () => {
    const user = userEvent.setup();
    useAuthStore.setState({ user: { _id: 't', role: 'sk_treasurer', municipality: { _id: 'boac' }, barangay: { _id: 'agot', name: 'Agot' } }, isAuthenticated: true });
    liquidationService.getAll.mockResolvedValue(page());
    programService.getAll.mockResolvedValue(page());
    mount(<Liquidations />);
    await user.click(await screen.findByRole('button', { name: /New Liquidation/ }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByDisplayValue(`FY ${YEAR}`)).toHaveAttribute('readonly');
    expect(within(dialog).queryByRole('option', { name: `FY ${YEAR - 1}` })).toBeNull();
    await waitFor(() => expect(programService.getAll).toHaveBeenCalled());
    programService.getAll.mock.calls.forEach(([params]) => expect(params.fiscalYear).toBe(YEAR));
  });
});

/* --------------------------------------------------------------------------------------------- */

describe('budgets: submitted date, reason, details, print and delete (1, 3, 4, 9, 14)', () => {
  const rows = [
    {
      _id: 'r1', title: 'Agot FY budget', fiscalYear: YEAR, status: 'rejected', totalBudget: 50000, disbursedAmount: 0,
      submittedAt: `${YEAR}-01-10T02:00:00.000Z`, rejectionReason: 'Sports is over the ceiling', allocations: [], barangay: { name: 'Agot' },
    },
    {
      _id: 'a1', title: 'Boac FY budget', fiscalYear: YEAR, status: 'approved', totalBudget: 500000, disbursedAmount: 0,
      allocations: [{ category: 'sports', amount: 30000 }],
    },
  ];

  beforeEach(() => {
    useAuthStore.setState({ user: { _id: 'admin', role: 'municipal_admin', municipality: { _id: 'boac', name: 'Boac' } }, isAuthenticated: true });
    budgetService.getAll.mockResolvedValue(page(rows));
  });

  it('shows when each budget was submitted and why a rejected one was rejected', async () => {
    mount(<Budgets />);
    const rejected = (await screen.findByText('Agot FY budget')).closest('tr');
    expect(within(rejected).getByText(/Jan 10/)).toBeInTheDocument();
    expect(within(rejected).getByText('Sports is over the ceiling')).toBeInTheDocument();
    expect(within(screen.getByText('Boac FY budget').closest('tr')).getByText('Not recorded')).toBeInTheDocument();
  });

  it('offers Delete on every row, and explains instead of deleting an approved budget', async () => {
    const user = userEvent.setup();
    confirm.notice.mockResolvedValue({});
    mount(<Budgets />);
    await user.click(await screen.findByRole('button', { name: 'Delete Boac FY budget' }));
    expect(confirm.notice).toHaveBeenCalledWith(expect.objectContaining({ title: 'An approved budget cannot be deleted' }));
    expect(budgetService.delete).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Delete Agot FY budget' })).toBeInTheDocument();
  });

  it('opens the budget by category, programme and barangay, and prints the proposal', async () => {
    const user = userEvent.setup();
    budgetService.getBreakdown.mockResolvedValue({
      data: {
        data: {
          budget: { ...rows[1], committedAmount: 10000, createdBy: { firstName: 'Liza', lastName: 'Mendoza' } },
          categories: [{ _id: 'c1', category: 'sports', allocated: 30000, committed: 10000, spent: 4000, remaining: 20000, programs: 1 }],
          unallocatedSpending: [],
          programs: [{ _id: 'p1', title: 'Sports Fest', category: 'sports', approvalStatus: 'approved', budget: 10000, spent: 4000 }],
          barangayAllocations: [{ _id: 'ba', barangay: { name: 'Agot' }, status: 'approved', totalBudget: 25000, disbursedAmount: 0, remaining: 25000 }],
          totals: { allocated: 30000, unallocated: 470000 },
        },
      },
    });
    budgetService.proposal.mockResolvedValue({ data: new Blob(['%PDF-1.4'], { type: 'application/pdf' }) });
    mount(<Budgets />);
    await user.click(await screen.findByRole('button', { name: 'View Boac FY budget' }));

    const dialog = await screen.findByRole('dialog');
    const sports = (await within(dialog).findByRole('rowheader', { name: 'Sports' })).closest('tr');
    expect(sports).toHaveTextContent('₱30,000.00');
    expect(sports).toHaveTextContent('₱10,000.00');
    expect(sports).toHaveTextContent('₱4,000.00');
    expect(within(dialog).getByRole('link', { name: 'Sports Fest' })).toHaveAttribute('href', '/programs/p1');
    expect(within(dialog).getByRole('rowheader', { name: 'Agot' })).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: /Print proposal/ }));
    await waitFor(() => expect(budgetService.proposal).toHaveBeenCalledWith('a1'));
  });

  it('filters by fiscal year through the API', async () => {
    const user = userEvent.setup();
    mount(<Budgets />);
    await screen.findByText('Boac FY budget');
    expect(budgetService.getAll).toHaveBeenLastCalledWith(expect.objectContaining({ fiscalYear: String(YEAR) }));
    await user.selectOptions(screen.getByLabelText('Fiscal year'), String(YEAR - 1));
    await waitFor(() => expect(budgetService.getAll).toHaveBeenLastCalledWith(expect.objectContaining({ fiscalYear: String(YEAR - 1) })));
    await user.selectOptions(screen.getByLabelText('Fiscal year'), '');
    await waitFor(() => expect(budgetService.getAll.mock.lastCall[0]).not.toHaveProperty('fiscalYear'));
  });
});
