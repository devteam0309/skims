/**
 * December 2026 panel round — one block per item the panel raised.
 *
 *   1  printable budget proposal            8  liquidation takes the programme's budget
 *   3  rejection reasons reach the barangay  9  a budget's own page: by category, programme, barangay
 *   4  budget date submitted                10  signatories on generated reports
 *   5  last year's budget is not offered    11  programme attachments
 *   6  programmes funded from an approved   12  fiscal-year filters
 *      budget, in an allocated category     13  programmes complete themselves
 *   7  approved programmes are offered to expenses
 *
 * Items 2 (preview) and 14 (delete actions) are interface changes, covered by the frontend suite.
 */
const request = require('supertest');
const ExcelJS = require('exceljs');
const app = require('../app');
const { connect, disconnect, clearDB } = require('./setup');
const {
  createUser, createMunicipality, createBarangay, createProgram, fundPrograms, authHeader, PDF, multipart,
  createExpenseRecord,
} = require('./helpers');
const Budget = require('../models/Budget');
const Program = require('../models/Program');
const Liquidation = require('../models/Liquidation');
const Notification = require('../models/Notification');
const { reportSignatories, reportScopeFor, proposalSignatories } = require('../utils/signatories');
const { todayInManila } = require('../utils/programLifecycle');

jest.mock('../services/emailService', () => new Proxy({}, { get: () => jest.fn().mockResolvedValue({}) }));

beforeAll(connect);
afterAll(disconnect);
afterEach(clearDB);

const binary = (req) => req.buffer(true).parse((res, cb) => {
  const chunks = [];
  res.on('data', (c) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
});

/** Boac with Barangay Agot and its three officers, two municipal administrators, and Gasan next door. */
const town = async () => {
  const boac = await createMunicipality({ name: 'Boac', code: 'BOA' });
  const gasan = await createMunicipality({ name: 'Gasan', code: 'GAS' });
  const agot = await createBarangay(boac._id, { name: 'Agot' });
  const maligaya = await createBarangay(boac._id, { name: 'Maligaya' });
  const at = (role, extra = {}) => createUser({ role, municipality: boac._id, ...extra });
  return {
    boac, gasan, agot, maligaya,
    admin: await at('municipal_admin', { firstName: 'Liza', lastName: 'Mendoza' }),
    reviewer: await at('municipal_admin', { firstName: 'Ramon', lastName: 'Villa' }),
    chair: await at('sk_chairperson', { barangay: agot._id, firstName: 'Maria', lastName: 'Santos' }),
    treasurer: await at('sk_treasurer', { barangay: agot._id, firstName: 'Pedro', lastName: 'Reyes' }),
    secretary: await at('sk_secretary', { barangay: agot._id, firstName: 'Ana', lastName: 'Cruz' }),
    maligayaChair: await at('sk_chairperson', { barangay: maligaya._id, firstName: 'Jose', lastName: 'Lim' }),
    gasanAdmin: await createUser({ role: 'municipal_admin', municipality: gasan._id }),
  };
};

const programBody = (extra = {}) => ({
  title: 'Youth Sports Fest',
  description: 'A sports festival for the youth of the municipality.',
  category: 'sports',
  budget: 20000,
  startDate: '2027-02-01',
  endDate: '2027-02-28',
  targetParticipants: 50,
  fiscalYear: 2027,
  ...extra,
});

const postProgram = (token, body) => request(app).post('/api/programs').set(authHeader(token)).send(body);

/* --------------------------------------------------------------------------------------------- *
 * Item 6 — the linked budget is the category's allotment, and not optional
 * --------------------------------------------------------------------------------------------- */
describe('programmes are funded from an approved budget, in an allocated category (6)', () => {
  it('refuses a programme whose fiscal year has no budget', async () => {
    const w = await town();
    const res = await postProgram(w.admin.token, programBody());
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/fiscal year 2027/);
    expect(res.body.message).toMatch(/approved/);
  });

  it('refuses while the year\'s budget is still awaiting approval', async () => {
    const w = await town();
    await Budget.create({
      title: 'FY 2027', fiscalYear: 2027, municipality: w.boac._id, totalBudget: 100000, status: 'pending_approval',
      createdBy: w.admin.user._id, allocations: [{ category: 'sports', amount: 50000 }],
    });
    const res = await postProgram(w.admin.token, programBody());
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/awaiting approval/);
  });

  it('refuses a category the budget allocates nothing to', async () => {
    const w = await town();
    await fundPrograms(w.boac._id, { fiscalYear: 2027, categories: ['education'] });
    const res = await postProgram(w.admin.token, programBody({ category: 'Sports' }));
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/no allocation for "Sports"/);
  });

  it('links the fiscal year\'s budget and records the year', async () => {
    const w = await town();
    const budget = await fundPrograms(w.boac._id, { fiscalYear: 2027, categories: ['sports'] });
    const res = await postProgram(w.admin.token, programBody());
    expect(res.status).toBe(201);
    expect(res.body.data.budgetRef).toBe(budget._id.toString());
    expect(res.body.data.fiscalYear).toBe(2027);
  });

  it('reads the year the programme starts when the client names none', async () => {
    const w = await town();
    const budget = await fundPrograms(w.boac._id, { fiscalYear: 2027, categories: ['sports'] });
    const { fiscalYear, ...withoutYear } = programBody();
    expect(fiscalYear).toBe(2027);
    const res = await postProgram(w.admin.token, withoutYear);
    expect(res.status).toBe(201);
    expect(res.body.data.budgetRef).toBe(budget._id.toString());
  });

  it('funds a barangay\'s programme from the barangay\'s allocation, never the municipal budget', async () => {
    const w = await town();
    await fundPrograms(w.boac._id, { fiscalYear: 2027, categories: ['sports'] });
    const refused = await postProgram(w.chair.token, programBody());
    expect(refused.status).toBe(400);
    expect(refused.body.message).toMatch(/Barangay Agot's budget/);

    const allocation = await fundPrograms(w.boac._id, { barangay: w.agot._id, fiscalYear: 2027, categories: ['sports'], amount: 40000 });
    const res = await postProgram(w.chair.token, programBody());
    expect(res.status).toBe(201);
    expect(res.body.data.budgetRef).toBe(allocation._id.toString());
  });

  it('refuses a programme budget larger than the whole category allocation', async () => {
    const w = await town();
    await fundPrograms(w.boac._id, { fiscalYear: 2027, categories: ['sports'], amount: 30000 });
    const res = await postProgram(w.admin.token, programBody({ budget: 45000 }));
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/more than the whole allocation/);
  });

  it('stops approvals at what the category allocation has left', async () => {
    const w = await town();
    // 30,000 for sports and 30,000 for education.
    await fundPrograms(w.boac._id, { fiscalYear: 2027, categories: ['sports', 'education'], amount: 60000 });
    const approve = async (title) => {
      const { body: { data: p } } = await postProgram(w.admin.token, programBody({ title }));
      await request(app).patch(`/api/programs/${p._id}/submit`).set(authHeader(w.admin.token));
      return request(app).patch(`/api/programs/${p._id}/approve`).set(authHeader(w.reviewer.token));
    };
    expect((await approve('Sports Fest')).status).toBe(200);
    const second = await approve('Basketball League');
    expect(second.status).toBe(400);
    expect(second.body.message).toMatch(/10,000\.00 of the sports allocation is uncommitted/);
  });

  it('keeps an approved programme\'s category: its money is already committed there', async () => {
    const w = await town();
    await fundPrograms(w.boac._id, { fiscalYear: 2027, categories: ['sports', 'education'] });
    const { body: { data: p } } = await postProgram(w.admin.token, programBody());
    await request(app).patch(`/api/programs/${p._id}/submit`).set(authHeader(w.admin.token));
    await request(app).patch(`/api/programs/${p._id}/approve`).set(authHeader(w.reviewer.token));
    const res = await request(app).put(`/api/programs/${p._id}`).set(authHeader(w.admin.token)).send({ category: 'education' });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/cannot change/);
  });

  it('re-checks funding when a draft changes category', async () => {
    const w = await town();
    await fundPrograms(w.boac._id, { fiscalYear: 2027, categories: ['sports'] });
    const { body: { data: p } } = await postProgram(w.admin.token, programBody());
    const res = await request(app).put(`/api/programs/${p._id}`).set(authHeader(w.admin.token)).send({ category: 'culture_and_arts' });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/no allocation for "Culture And Arts"/);
  });
});

/* --------------------------------------------------------------------------------------------- *
 * Items 5 and 7 — last year's budget is not offered; approved programmes are
 * --------------------------------------------------------------------------------------------- */
describe('expenses stay inside their fiscal year (5)', () => {
  const expense = (w, extra) => multipart(
    request(app).post('/api/expenses').set(authHeader(w.treasurer.token)),
    { type: 'official_receipt', title: 'Jerseys', amount: 1000, transactionDate: '2027-01-10', ...extra }
  );

  it('refuses to charge a 2027 expense to the 2026 budget', async () => {
    const w = await town();
    const old = await fundPrograms(w.boac._id, { barangay: w.agot._id, fiscalYear: 2026 });
    const res = await expense(w, { budget: old._id.toString() });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/dated 2027, but the budget is for fiscal year 2026/);
  });

  it('refuses a programme of another fiscal year', async () => {
    const w = await town();
    const program = await createProgram(w.boac._id, w.chair.user._id, { barangay: w.agot._id, fiscalYear: 2026 });
    const res = await expense(w, { program: program._id.toString() });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/program belongs to fiscal year 2026/);
  });

  it('accepts the budget and programme of the transaction\'s own year', async () => {
    const w = await town();
    const current = await fundPrograms(w.boac._id, { barangay: w.agot._id, fiscalYear: 2027, categories: ['sports'] });
    const program = await createProgram(w.boac._id, w.chair.user._id, {
      barangay: w.agot._id, fiscalYear: 2027, budgetRef: current._id, category: 'sports', approvalStatus: 'approved',
    });
    const res = await expense(w, { budget: current._id.toString(), program: program._id.toString() });
    expect(res.status).toBe(201);
  });

  it('refuses an edit that moves the transaction out of its budget\'s year', async () => {
    const w = await town();
    const current = await fundPrograms(w.boac._id, { barangay: w.agot._id, fiscalYear: 2027 });
    const { body: { data: e } } = await expense(w, { budget: current._id.toString() });
    const res = await request(app).put(`/api/expenses/${e._id}`).set(authHeader(w.treasurer.token)).send({ transactionDate: '2026-12-30' });
    expect(res.status).toBe(400);
  });
});

describe('the expense form is offered approved programmes (7)', () => {
  it('lists approved programmes of the year whatever their progress, and nothing cancelled or unapproved', async () => {
    const w = await town();
    const make = (title, extra) => createProgram(w.boac._id, w.admin.user._id, { title, fiscalYear: 2027, ...extra });
    await make('Planned and approved', { approvalStatus: 'approved', status: 'planned' });
    await make('Completed and approved', { approvalStatus: 'approved', status: 'completed', implementationDate: new Date('2027-01-05') });
    await make('Cancelled', { approvalStatus: 'approved', status: 'cancelled' });
    await make('Still a draft', { approvalStatus: 'draft', status: 'planned' });
    await make('Last year', { approvalStatus: 'approved', status: 'planned', fiscalYear: 2026 });

    const res = await request(app)
      .get('/api/programs?approvalStatus=approved&status=planned,ongoing,delayed,completed&fiscalYear=2027&limit=100')
      .set(authHeader(w.treasurer.token));
    expect(res.status).toBe(200);
    expect(res.body.data.map((p) => p.title).sort()).toEqual(['Completed and approved', 'Planned and approved']);
  });
});

/* --------------------------------------------------------------------------------------------- *
 * Item 8 — liquidation is connected to the programme's budget
 * --------------------------------------------------------------------------------------------- */
describe('a liquidation report takes its programme\'s budget (8)', () => {
  it('links the budget the programme is funded from when none is named', async () => {
    const w = await town();
    const allocation = await fundPrograms(w.boac._id, { barangay: w.agot._id, fiscalYear: 2027, categories: ['sports'] });
    const program = await createProgram(w.boac._id, w.chair.user._id, {
      barangay: w.agot._id, fiscalYear: 2027, budgetRef: allocation._id, category: 'sports', approvalStatus: 'approved',
    });
    const res = await multipart(request(app).post('/api/liquidations').set(authHeader(w.treasurer.token)), {
      title: 'Sports Fest liquidation', program: program._id.toString(), totalAmount: 20000, liquidatedAmount: 18000,
    }, { field: 'documents' });
    expect(res.status).toBe(201);
    expect(String(res.body.data.budget)).toBe(allocation._id.toString());
  });

  it('refuses a budget of another fiscal year than the programme\'s', async () => {
    const w = await town();
    const old = await fundPrograms(w.boac._id, { barangay: w.agot._id, fiscalYear: 2026 });
    const current = await fundPrograms(w.boac._id, { barangay: w.agot._id, fiscalYear: 2027, categories: ['sports'] });
    const program = await createProgram(w.boac._id, w.chair.user._id, {
      barangay: w.agot._id, fiscalYear: 2027, budgetRef: current._id, category: 'sports',
    });
    const res = await multipart(request(app).post('/api/liquidations').set(authHeader(w.treasurer.token)), {
      title: 'Wrong year', program: program._id.toString(), budget: old._id.toString(), totalAmount: 1000,
    }, { field: 'documents' });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/fiscal year 2027, but the budget is for 2026/);
  });
});

/* --------------------------------------------------------------------------------------------- *
 * Item 12 — every module filtered by fiscal year
 * --------------------------------------------------------------------------------------------- */
describe('fiscal-year filters (12)', () => {
  const seedYears = async (w) => {
    const make = (title, extra) => createProgram(w.boac._id, w.admin.user._id, { title, ...extra });
    const p2026 = await make('FY 2026 programme', { fiscalYear: 2026 });
    // Prepared in December for next year's budget: belongs to 2027 although it starts in 2026.
    const p2027 = await make('FY 2027 programme', { fiscalYear: 2027, startDate: new Date('2026-12-01'), endDate: new Date('2027-01-31') });
    // Older, with no fiscal year of its own: placed by the year it starts.
    const legacy = await make('Older programme', { startDate: new Date('2027-03-01'), endDate: new Date('2027-04-01') });
    return { p2026, p2027, legacy };
  };

  it('programmes: their own fiscal year, or the year an older one starts', async () => {
    const w = await town();
    await seedYears(w);
    const titles = async (year) => (await request(app).get(`/api/programs?fiscalYear=${year}`).set(authHeader(w.admin.token)))
      .body.data.map((p) => p.title).sort();
    expect(await titles(2027)).toEqual(['FY 2027 programme', 'Older programme']);
    expect(await titles(2026)).toEqual(['FY 2026 programme']);
  });

  it('expenses: the year of the transaction', async () => {
    const w = await town();
    const base = { municipality: w.boac._id, barangay: w.agot._id, createdBy: w.treasurer.user._id };
    await createExpenseRecord({ ...base, title: 'December', transactionDate: new Date('2026-12-30') });
    await createExpenseRecord({ ...base, title: 'January', transactionDate: new Date('2027-01-02') });
    const res = await request(app).get('/api/expenses?fiscalYear=2027').set(authHeader(w.admin.token));
    expect(res.body.data.map((e) => e.title)).toEqual(['January']);
  });

  it('liquidations: the fiscal year of their programme', async () => {
    const w = await town();
    const { p2026, p2027 } = await seedYears(w);
    const make = (title, program) => Liquidation.create({ title, program: program._id, municipality: w.boac._id, totalAmount: 100, submittedBy: w.admin.user._id });
    await make('For 2026', p2026);
    await make('For 2027', p2027);
    const res = await request(app).get('/api/liquidations?fiscalYear=2027').set(authHeader(w.admin.token));
    expect(res.body.data.map((l) => l.title)).toEqual(['For 2027']);
  });

  it('documents: the year given at upload, else the year uploaded', async () => {
    const w = await town();
    const upload = (title, extra = {}) => {
      let r = request(app).post('/api/documents').set(authHeader(w.admin.token));
      for (const [k, v] of Object.entries({ title, category: 'resolution', ...extra })) r = r.field(k, String(v));
      return r.attach('file', PDF, { filename: `${title}.pdf`, contentType: 'application/pdf' });
    };
    expect((await upload('Filed for 2027', { fiscalYear: 2027 })).status).toBe(201);
    expect((await upload('Uploaded today')).status).toBe(201);
    const thisYear = new Date().getUTCFullYear();
    const titles = async (year) => (await request(app).get(`/api/documents?fiscalYear=${year}`).set(authHeader(w.admin.token)))
      .body.data.map((d) => d.title);
    expect(await titles(2027)).toContain('Filed for 2027');
    expect(await titles(thisYear)).toContain('Uploaded today');
    expect(await titles(thisYear)).not.toContain('Filed for 2027');
  });

  it('budgets and the dashboard', async () => {
    const w = await town();
    await seedYears(w);
    await fundPrograms(w.boac._id, { fiscalYear: 2026, amount: 100000 });
    await fundPrograms(w.boac._id, { fiscalYear: 2027, amount: 250000 });
    const budgets = await request(app).get('/api/budgets?fiscalYear=2027').set(authHeader(w.admin.token));
    expect(budgets.body.data.map((b) => b.fiscalYear)).toEqual([2027]);

    const dash = await request(app).get('/api/dashboard?fiscalYear=2027').set(authHeader(w.admin.token));
    expect(dash.status).toBe(200);
    expect(dash.body.data.kpis.totalPrograms).toBe(2);
    expect(dash.body.data.kpis.totalBudget).toBe(250000);
  });

  it('ignores a value that is not a year rather than matching nothing', async () => {
    const w = await town();
    await seedYears(w);
    const res = await request(app).get('/api/programs?fiscalYear=banana').set(authHeader(w.admin.token));
    expect(res.body.data).toHaveLength(3);
  });
});

/* --------------------------------------------------------------------------------------------- *
 * Items 3 and 4 — budget submission date and rejection reason
 * --------------------------------------------------------------------------------------------- */
describe('budget date submitted and rejection reason (3, 4)', () => {
  const draftAllocation = async (w) => {
    const res = await request(app).post('/api/budgets').set(authHeader(w.treasurer.token)).send({
      title: 'Agot FY 2027', fiscalYear: 2027, totalBudget: 50000, notes: 'Prepared with the barangay council',
      allocations: [{ category: 'sports', amount: 30000 }, { category: 'education', amount: 20000 }],
    });
    expect(res.status).toBe(201);
    return res.body.data;
  };

  it('records when a budget is submitted', async () => {
    const w = await town();
    const b = await draftAllocation(w);
    const res = await request(app).patch(`/api/budgets/${b._id}/submit`).set(authHeader(w.treasurer.token));
    expect(res.status).toBe(200);
    expect(new Date(res.body.data.submittedAt).getTime()).toBeGreaterThan(Date.now() - 60000);
  });

  it('keeps the reason, who rejected it and when — without overwriting the budget\'s notes', async () => {
    const w = await town();
    const b = await draftAllocation(w);
    await request(app).patch(`/api/budgets/${b._id}/submit`).set(authHeader(w.treasurer.token));
    const res = await request(app).patch(`/api/budgets/${b._id}/reject`).set(authHeader(w.admin.token))
      .send({ reason: 'Sports is over the ceiling for the year' });
    expect(res.status).toBe(200);
    const saved = await Budget.findById(b._id);
    expect(saved.rejectionReason).toBe('Sports is over the ceiling for the year');
    expect(saved.rejectedBy.toString()).toBe(w.admin.user._id.toString());
    expect(saved.rejectedAt).toBeInstanceOf(Date);
    expect(saved.notes).toBe('Prepared with the barangay council');

    await request(app).patch(`/api/budgets/${b._id}/reopen`).set(authHeader(w.treasurer.token));
    expect((await Budget.findById(b._id)).notes).toBe('Prepared with the barangay council');
  });

  it('tells the treasurer and the chairperson in the app, with the reason', async () => {
    const w = await town();
    const b = await draftAllocation(w);
    await request(app).patch(`/api/budgets/${b._id}/submit`).set(authHeader(w.treasurer.token));
    await request(app).patch(`/api/budgets/${b._id}/reject`).set(authHeader(w.admin.token)).send({ reason: 'Over the ceiling' });
    for (const who of [w.treasurer, w.chair]) {
      const note = await Notification.findOne({ recipient: who.user._id, title: 'Budget Rejected' });
      expect(note?.message).toMatch(/Over the ceiling/);
    }
    expect(await Notification.countDocuments({ recipient: w.maligayaChair.user._id })).toBe(0);
  });
});

describe('decisions on barangay records reach the chairperson (3)', () => {
  it('an expense rejection', async () => {
    const w = await town();
    const e = await createExpenseRecord({ municipality: w.boac._id, barangay: w.agot._id, createdBy: w.treasurer.user._id, transactionDate: new Date('2027-01-05') });
    const res = await request(app).patch(`/api/expenses/${e._id}/reject`).set(authHeader(w.admin.token)).send({ reason: 'Receipt is unreadable' });
    expect(res.status).toBe(200);
    for (const who of [w.treasurer, w.chair]) {
      expect((await Notification.findOne({ recipient: who.user._id, title: 'Expense Rejected' }))?.message).toMatch(/Receipt is unreadable/);
    }
  });

  it('a programme rejection, for a programme the secretary drafted', async () => {
    const w = await town();
    const p = await createProgram(w.boac._id, w.secretary.user._id, { barangay: w.agot._id, approvalStatus: 'submitted' });
    const res = await request(app).patch(`/api/programs/${p._id}/reject`).set(authHeader(w.admin.token)).send({ reason: 'No venue yet' });
    expect(res.status).toBe(200);
    for (const who of [w.secretary, w.chair]) {
      expect((await Notification.findOne({ recipient: who.user._id, title: 'Program Rejected' }))?.message).toMatch(/No venue yet/);
    }
  });

  it('a liquidation returned for correction', async () => {
    const w = await town();
    const p = await createProgram(w.boac._id, w.chair.user._id, { barangay: w.agot._id });
    const liq = await Liquidation.create({
      title: 'Report', program: p._id, municipality: w.boac._id, barangay: w.agot._id, totalAmount: 100,
      submittedBy: w.treasurer.user._id, status: 'submitted',
    });
    const res = await request(app).patch(`/api/liquidations/${liq._id}/return`).set(authHeader(w.admin.token)).send({ reason: 'Attach the OR' });
    expect(res.status).toBe(200);
    expect((await Notification.findOne({ recipient: w.chair.user._id, title: 'Liquidation Report Returned' }))?.message).toMatch(/Attach the OR/);
  });
});

/* --------------------------------------------------------------------------------------------- *
 * Item 9 — a budget's own page
 * --------------------------------------------------------------------------------------------- */
describe('budget breakdown by category, programme and barangay (9)', () => {
  it('shows each allocation with what is committed and spent against it', async () => {
    const w = await town();
    const budget = await Budget.create({
      title: 'Boac FY 2027', fiscalYear: 2027, municipality: w.boac._id, totalBudget: 100000, status: 'approved',
      createdBy: w.admin.user._id, allocations: [{ category: 'sports', amount: 30000 }, { category: 'education', amount: 20000 }],
      committedAmount: 10000, disbursedAmount: 4000,
    });
    const program = await createProgram(w.boac._id, w.admin.user._id, {
      title: 'Sports Fest', category: 'sports', budget: 10000, budgetRef: budget._id, fiscalYear: 2027,
      approvalStatus: 'approved', committedAmount: 10000,
    });
    await createExpenseRecord({
      municipality: w.boac._id, createdBy: w.admin.user._id, amount: 4000, status: 'approved',
      program: program._id, budget: budget._id, chargedBudget: budget._id, transactionDate: new Date('2027-02-10'),
    });
    await createExpenseRecord({
      municipality: w.boac._id, createdBy: w.admin.user._id, amount: 999, status: 'pending', budget: budget._id,
      transactionDate: new Date('2027-02-11'),
    });
    await Budget.create({
      title: 'Agot FY 2027', fiscalYear: 2027, municipality: w.boac._id, barangay: w.agot._id, totalBudget: 25000,
      status: 'approved', createdBy: w.treasurer.user._id,
    });

    const res = await request(app).get(`/api/budgets/${budget._id}/breakdown`).set(authHeader(w.admin.token));
    expect(res.status).toBe(200);
    const sports = res.body.data.categories.find((c) => c.category === 'sports');
    expect(sports).toMatchObject({ allocated: 30000, committed: 10000, spent: 4000, remaining: 20000, programs: 1 });
    expect(res.body.data.categories.find((c) => c.category === 'education')).toMatchObject({ allocated: 20000, committed: 0, spent: 0 });
    expect(res.body.data.programs[0]).toMatchObject({ title: 'Sports Fest', spent: 4000 });
    expect(res.body.data.barangayAllocations.map((b) => b.barangay.name)).toEqual(['Agot']);
    expect(res.body.data.totals).toEqual({ allocated: 50000, unallocated: 50000 });
  });

  it('opens a barangay\'s budget to its own officers only', async () => {
    const w = await town();
    const allocation = await fundPrograms(w.boac._id, { barangay: w.agot._id, fiscalYear: 2027 });
    expect((await request(app).get(`/api/budgets/${allocation._id}/breakdown`).set(authHeader(w.chair.token))).status).toBe(200);
    expect((await request(app).get(`/api/budgets/${allocation._id}/breakdown`).set(authHeader(w.maligayaChair.token))).status).toBe(403);
    expect((await request(app).get(`/api/budgets/${allocation._id}/breakdown`).set(authHeader(w.gasanAdmin.token))).status).toBe(403);
  });
});

/* --------------------------------------------------------------------------------------------- *
 * Items 1 and 10 — the printable proposal and signatories
 * --------------------------------------------------------------------------------------------- */
describe('printable budget proposal (1)', () => {
  it('is a PDF the chairperson can open, though view-only in finance', async () => {
    const w = await town();
    const allocation = await fundPrograms(w.boac._id, { barangay: w.agot._id, fiscalYear: 2027, createdBy: w.treasurer.user._id });
    const res = await binary(request(app).get(`/api/budgets/${allocation._id}/proposal`).set(authHeader(w.chair.token)));
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/application\/pdf/);
    expect(res.headers['content-disposition']).toMatch(/^inline/);
    expect(res.body.subarray(0, 5).toString()).toBe('%PDF-');
    // One page of content is one page: the footer once spilled onto a second, blank one.
    expect(res.body.toString('latin1').match(/\/Count (\d+)/)[1]).toBe('1');
  });

  it('is refused outside the budget\'s own scope', async () => {
    const w = await town();
    const allocation = await fundPrograms(w.boac._id, { barangay: w.agot._id, fiscalYear: 2027 });
    expect((await request(app).get(`/api/budgets/${allocation._id}/proposal`).set(authHeader(w.maligayaChair.token))).status).toBe(403);
  });

  it('is signed by its preparer, the chairperson and the Municipal SK, by name and position', async () => {
    const w = await town();
    await request(app).put('/api/auth/me').set(authHeader(w.admin.token)).send({ position: 'SK Federation President' });
    const allocation = await Budget.create({
      title: 'Agot FY 2027', fiscalYear: 2027, municipality: w.boac._id, barangay: w.agot._id, totalBudget: 25000,
      status: 'pending_approval', createdBy: w.treasurer.user._id,
    });
    const lines = await proposalSignatories(allocation, w.chair.user);
    expect(lines).toEqual([
      { label: 'Prepared by', name: 'Pedro Reyes', position: 'SK Treasurer', place: 'Barangay Agot, Boac' },
      { label: 'Certified by', name: 'Maria Santos', position: 'SK Chairperson', place: 'Barangay Agot, Boac' },
      { label: 'Approved by', name: 'Liza Mendoza', position: 'SK Federation President', place: 'Municipality of Boac' },
    ]);
  });
});

describe('signatories on generated reports (10)', () => {
  it('an officer sets the position printed under their name; a youth account cannot', async () => {
    const w = await town();
    const res = await request(app).put('/api/auth/me').set(authHeader(w.chair.token)).send({ position: 'SK Chairperson, Barangay Agot' });
    expect(res.status).toBe(200);
    expect(res.body.data.position).toBe('SK Chairperson, Barangay Agot');

    const youth = await createUser({ role: 'youth', municipality: w.boac._id });
    await request(app).put('/api/auth/me').set(authHeader(youth.token)).send({ position: 'Mayor' });
    const { user } = youth;
    expect((await user.constructor.findById(user._id)).position).toBeUndefined();
  });

  it('a barangay report: prepared by the officer, certified by the chairperson, noted by the Municipal SK', async () => {
    const w = await town();
    const lines = await reportSignatories(w.treasurer.user, await reportScopeFor(w.treasurer.user, {}));
    expect(lines.map((l) => [l.label, l.name])).toEqual([
      ['Prepared by', 'Pedro Reyes'], ['Certified correct', 'Maria Santos'], ['Noted by', 'Liza Mendoza'],
    ]);
  });

  it('prefers the Municipal SK who filled in a position, and the one generating it above all', async () => {
    const w = await town();
    await request(app).put('/api/auth/me').set(authHeader(w.reviewer.token)).send({ position: 'SK Federation President' });
    const fromChair = await reportSignatories(w.chair.user, await reportScopeFor(w.chair.user, {}));
    expect(fromChair.at(-1)).toMatchObject({ name: 'Ramon Villa', position: 'SK Federation President' });
    const fromAdmin = await reportSignatories(w.admin.user, await reportScopeFor(w.admin.user, {}));
    expect(fromAdmin).toEqual([{ label: 'Prepared by', name: 'Liza Mendoza', position: 'SK Municipal Admin', place: 'Municipality of Boac' }]);
  });

  it('leaves a vacant seat blank under its title rather than naming someone else', async () => {
    const w = await town();
    const empty = await createBarangay(w.boac._id, { name: 'Bunganay' });
    const lines = await reportSignatories(w.admin.user, await reportScopeFor(w.admin.user, { barangay: empty._id.toString() }));
    expect(lines[0]).toEqual({ label: 'Prepared by', name: null, position: 'SK Chairperson', place: 'Barangay Bunganay, Boac' });
  });

  it('ignores a barangay outside the caller\'s municipality', async () => {
    const w = await town();
    const foreign = await createBarangay(w.gasan._id, { name: 'Bahi' });
    expect(await reportScopeFor(w.admin.user, { barangay: foreign._id.toString() }))
      .toEqual({ municipalityId: w.boac._id.toString(), barangayId: null });
  });

  it('prints the names at the foot of the downloaded financial report', async () => {
    const w = await town();
    const res = await binary(request(app).get('/api/reports/financial?format=excel&fiscalYear=2027').set(authHeader(w.chair.token)));
    expect(res.status).toBe(200);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(res.body);
    const cells = [];
    book.worksheets[0].eachRow((row) => row.eachCell((c) => cells.push(String(c.value))));
    expect(cells).toEqual(expect.arrayContaining(['MARIA SANTOS', 'SK Chairperson', 'LIZA MENDOZA', 'SK Municipal Admin', 'Noted by:']));
  });
});

/* --------------------------------------------------------------------------------------------- *
 * Item 13 — programmes complete themselves after their implementation day
 * --------------------------------------------------------------------------------------------- */
describe('programmes complete themselves once their implementation day is over (13)', () => {
  const daysAgo = (n) => new Date(todayInManila().getTime() - n * 86400000);

  it('completes an approved programme, says so, and tells whoever runs it', async () => {
    const w = await town();
    const p = await createProgram(w.boac._id, w.chair.user._id, {
      barangay: w.agot._id, approvalStatus: 'approved', status: 'planned', implementationDate: daysAgo(1),
      startDate: daysAgo(30), endDate: daysAgo(5),
    });
    const res = await request(app).get(`/api/programs/${p._id}`).set(authHeader(w.chair.token));
    expect(res.body.data).toMatchObject({ status: 'completed', autoCompleted: true });
    expect(await Notification.countDocuments({ recipient: w.chair.user._id, title: 'Program Completed' })).toBe(1);

    // A second read does not complete or notify twice.
    await request(app).get('/api/programs').set(authHeader(w.chair.token));
    expect(await Notification.countDocuments({ recipient: w.chair.user._id, title: 'Program Completed' })).toBe(1);
  });

  it('leaves alone a draft, a cancelled programme, and one whose day is today', async () => {
    const w = await town();
    const make = (title, extra) => createProgram(w.boac._id, w.admin.user._id, {
      title, startDate: daysAgo(30), endDate: daysAgo(5), implementationDate: daysAgo(2), ...extra,
    });
    await make('Draft', { approvalStatus: 'draft' });
    await make('Cancelled', { approvalStatus: 'approved', status: 'cancelled' });
    await make('Today', { approvalStatus: 'approved', implementationDate: todayInManila() });
    const res = await request(app).get('/api/programs').set(authHeader(w.admin.token));
    const status = Object.fromEntries(res.body.data.map((p) => [p.title, p.status]));
    expect(status).toEqual({ Draft: 'planned', Cancelled: 'cancelled', Today: 'planned' });
  });

  it('refuses to reopen a programme whose day has passed until the date is moved', async () => {
    const w = await town();
    const p = await createProgram(w.boac._id, w.admin.user._id, {
      approvalStatus: 'approved', status: 'completed', implementationDate: daysAgo(3), startDate: daysAgo(30), endDate: daysAgo(5),
    });
    const refused = await request(app).patch(`/api/programs/${p._id}/status`).set(authHeader(w.admin.token)).send({ status: 'ongoing' });
    expect(refused.status).toBe(400);
    expect(refused.body.message).toMatch(/implementation date has passed/);

    const later = new Date(todayInManila().getTime() + 7 * 86400000).toISOString().slice(0, 10);
    const moved = await request(app).put(`/api/programs/${p._id}`).set(authHeader(w.admin.token)).send({ implementationDate: later, status: 'ongoing' });
    expect(moved.status).toBe(200);
    expect(moved.body.data.status).toBe('ongoing');
  });

  it('records when a programme was completed by hand', async () => {
    const w = await town();
    const p = await createProgram(w.boac._id, w.admin.user._id, { implementationDate: new Date('2026-03-10'), startDate: new Date('2026-03-01') });
    const res = await request(app).patch(`/api/programs/${p._id}/status`).set(authHeader(w.admin.token)).send({ status: 'completed' });
    expect(res.status).toBe(200);
    expect(res.body.data.autoCompleted).toBe(false);
    expect(res.body.data.completedAt).toBeTruthy();
  });
});

/* --------------------------------------------------------------------------------------------- *
 * Item 11 — attachments on a programme
 * --------------------------------------------------------------------------------------------- */
describe('programme attachments (11)', () => {
  const createWithFile = async (w) => {
    await fundPrograms(w.boac._id, { fiscalYear: 2027, categories: ['sports'] });
    let r = request(app).post('/api/programs').set(authHeader(w.admin.token));
    for (const [k, v] of Object.entries(programBody())) r = r.field(k, String(v));
    return r.field('documentTypes', 'Activity proposal').attach('attachments', PDF, { filename: 'proposal.pdf', contentType: 'application/pdf' });
  };

  it('a programme is created with its attachments, which never expose where they are stored', async () => {
    const w = await town();
    const res = await createWithFile(w);
    expect(res.status).toBe(201);
    expect(res.body.data.attachments).toHaveLength(1);
    const [a] = res.body.data.attachments;
    expect(a).toMatchObject({ originalName: 'proposal.pdf', documentType: 'activity_proposal' });
    expect(a.publicId).toBeUndefined();
    expect(a.fileUrl).toBeUndefined();
  });

  it('opens for preview to staff who can read the programme, and to nobody else', async () => {
    const w = await town();
    const { body: { data: p } } = await createWithFile(w);
    const url = `/api/programs/${p._id}/attachments/${p.attachments[0]._id}?inline=1`;
    const ok = await binary(request(app).get(url).set(authHeader(w.chair.token)));
    expect(ok.status).toBe(200);
    expect(ok.headers['content-disposition']).toMatch(/^inline/);
    expect(Buffer.compare(ok.body, PDF)).toBe(0);
    expect((await request(app).get(url).set(authHeader(w.gasanAdmin.token))).status).toBe(403);

    const youth = await createUser({ role: 'youth', municipality: w.boac._id });
    expect((await request(app).get(url).set(authHeader(youth.token))).status).toBe(403);
    const seen = await request(app).get(`/api/programs/${p._id}`).set(authHeader(youth.token));
    expect(seen.status).toBe(200);
    expect(seen.body.data.attachments).toBeUndefined();
  });

  it('more can be added and one removed; a raw list can no longer be written', async () => {
    const w = await town();
    const { body: { data: p } } = await createWithFile(w);
    const added = await request(app).post(`/api/programs/${p._id}/attachments`).set(authHeader(w.admin.token))
      .attach('attachments', PDF, { filename: 'letter.pdf', contentType: 'application/pdf' });
    expect(added.status).toBe(200);
    expect(added.body.data.attachments).toHaveLength(2);

    const removed = await request(app).delete(`/api/programs/${p._id}/attachments/${p.attachments[0]._id}`).set(authHeader(w.admin.token));
    expect(removed.status).toBe(200);
    expect(removed.body.data.attachments.map((a) => a.originalName)).toEqual(['letter.pdf']);

    await request(app).put(`/api/programs/${p._id}`).set(authHeader(w.admin.token))
      .send({ attachments: [{ fileName: 'evil.pdf', fileUrl: 'https://example.com/evil.pdf' }] });
    const saved = await Program.findById(p._id);
    expect(saved.attachments.map((a) => a.originalName)).toEqual(['letter.pdf']);
  });

  it('only the programme\'s editors may change its attachments', async () => {
    const w = await town();
    const { body: { data: p } } = await createWithFile(w);
    const res = await request(app).delete(`/api/programs/${p._id}/attachments/${p.attachments[0]._id}`).set(authHeader(w.gasanAdmin.token));
    expect(res.status).toBe(403);
  });
});

describe('programme statistics filtered by municipality', () => {
  it('counts the chosen municipality for a province-wide reader (an aggregation does not cast the id)', async () => {
    const w = await town();
    await createProgram(w.boac._id, w.admin.user._id);
    await createProgram(w.gasan._id, w.gasanAdmin.user._id);
    const provincial = await createUser({ role: 'provincial_admin', municipality: null });
    const res = await request(app).get(`/api/programs/stats?municipality=${w.boac._id}`).set(authHeader(provincial.token));
    expect(res.body.data.total).toBe(1);
  });
});

describe('older programmes can still be edited', () => {
  it('re-saving an un-normalised category is not a change of category, and needs no budget', async () => {
    const w = await town();
    const legacy = await createProgram(w.boac._id, w.admin.user._id, { category: 'Education' });
    const res = await request(app).put(`/api/programs/${legacy._id}`).set(authHeader(w.admin.token))
      .send({ title: 'Renamed older programme', category: 'Education' });
    expect(res.status).toBe(200);
    expect(res.body.data.title).toBe('Renamed older programme');
  });
});
