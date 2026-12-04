/**
 * Data backfill for the December 2026 panel round. Optional — the application works without it —
 * but it makes two things right for records written before the round:
 *
 *   1. Budget "date submitted". Budgets gained `submittedAt` this round; ones already sent for
 *      approval show "Not recorded" until it is filled. It is recovered from the audit log's SUBMIT
 *      entry for the budget (the latest one), never invented: a budget with no SUBMIT entry is
 *      listed and left alone.
 *   2. Programme fiscal year. Programmes gained `fiscalYear` (their budget's). Until it is set, the
 *      fiscal-year filters place an older programme by the year it STARTS, which is wrong for one
 *      prepared in December for the next year's budget. Filled from the linked budget only;
 *      programmes with no budget keep the start-year fallback.
 *
 * Dry-run by default, and read-only in that mode — index builds are switched off as in the other
 * migration scripts, so a look at the live database does not build indexes on it.
 *
 *   node scripts/migrate-panel-2026-12.js           # report only
 *   node scripts/migrate-panel-2026-12.js --apply   # write
 *
 * Idempotent: a second --apply finds nothing left to do. Run it with the owner's approval only —
 * backend/.env points at the shared Atlas database.
 */
require('dotenv').config();
const mongoose = require('mongoose');

mongoose.set('autoIndex', false);
mongoose.set('autoCreate', false);

const Budget = require('../src/models/Budget');
const Program = require('../src/models/Program');
const AuditLog = require('../src/models/AuditLog');

const APPLY = process.argv.includes('--apply');
const line = (s = '') => console.log(s);

const run = async () => {
  await mongoose.connect(process.env.MONGO_URI, { autoIndex: false, autoCreate: false });
  line(`\nConnected to "${mongoose.connection.name}"`);
  line(APPLY ? 'Mode: APPLY (writes)' : 'Mode: dry run (no writes)');

  // 1. Budget submittedAt ------------------------------------------------------------------------
  const unsubmittedStates = ['draft'];
  const budgets = await Budget.collection.find({
    deletedAt: null, submittedAt: { $exists: false }, status: { $nin: unsubmittedStates },
  }).project({ title: 1, fiscalYear: 1, status: 1 }).toArray();
  line(`\n[budgets] sent for approval with no recorded submission date: ${budgets.length}`);
  let filled = 0;
  for (const b of budgets) {
    const entry = await AuditLog.collection.find({ resource: 'budget', resourceId: b._id, action: 'SUBMIT' })
      .sort({ createdAt: -1 }).limit(1).next();
    if (!entry) {
      line(`   - ${b.title} (FY ${b.fiscalYear}, ${b.status}): no SUBMIT entry in the audit log — left as "Not recorded"`);
      continue;
    }
    line(`   - ${b.title} (FY ${b.fiscalYear}, ${b.status}): submitted ${entry.createdAt.toISOString().slice(0, 10)}`);
    if (APPLY) {
      await Budget.collection.updateOne({ _id: b._id, submittedAt: { $exists: false } }, { $set: { submittedAt: entry.createdAt } });
      filled += 1;
    }
  }
  if (APPLY) line(`[budgets] submission dates filled: ${filled}`);

  // 2. Programme fiscalYear ----------------------------------------------------------------------
  const programs = await Program.collection.find({
    deletedAt: null, budgetRef: { $ne: null }, $or: [{ fiscalYear: { $exists: false } }, { fiscalYear: null }],
  }).project({ title: 1, budgetRef: 1, startDate: 1 }).toArray();
  line(`\n[programs] linked to a budget but without a fiscal year: ${programs.length}`);
  const budgetYears = new Map((await Budget.collection.find({ _id: { $in: programs.map((p) => p.budgetRef) } })
    .project({ fiscalYear: 1 }).toArray()).map((b) => [String(b._id), b.fiscalYear]));
  let years = 0;
  for (const p of programs) {
    const year = budgetYears.get(String(p.budgetRef));
    if (!year) {
      line(`   - ${p.title}: its budget no longer exists — left on the start-year fallback`);
      continue;
    }
    const startYear = p.startDate ? new Date(p.startDate).getUTCFullYear() : null;
    line(`   - ${p.title}: FY ${year}${startYear && startYear !== year ? ` (starts ${startYear} — the fallback would have filed it under ${startYear})` : ''}`);
    if (APPLY) {
      await Program.collection.updateOne({ _id: p._id, $or: [{ fiscalYear: { $exists: false } }, { fiscalYear: null }] }, { $set: { fiscalYear: year } });
      years += 1;
    }
  }
  if (APPLY) line(`[programs] fiscal years filled: ${years}`);

  if (!APPLY) line('\nDry run only. Re-run with --apply to write.');
  await mongoose.disconnect();
};

run().catch(async (err) => {
  console.error(err);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
