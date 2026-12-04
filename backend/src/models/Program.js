const mongoose = require('mongoose');
const { attachmentSchema } = require('./schemas/attachment');

const PROGRAM_STATUSES = ['planned', 'ongoing', 'delayed', 'completed', 'cancelled'];

// Approval is tracked separately from `status` on purpose. The two answer different questions —
// "has this been cleared to run?" and "how far along is it?" — and the panel's own wording,
// "approved and implemented", describes a program that is simultaneously approved and ongoing.
// One overloaded field cannot hold both, and folding these into PROGRAM_STATUSES would also
// silently reclassify every existing program and break the status filters and stat bar.
const PROGRAM_APPROVAL_STATUSES = ['draft', 'submitted', 'approved', 'rejected'];
const PROGRAM_CATEGORIES = [
  'education',
  'health',
  'livelihood',
  'sports',
  'environment',
  'peace_and_order',
  'governance',
  'social_services',
  'culture_and_arts',
  'infrastructure',
  'other',
];

const milestoneSchema = new mongoose.Schema({
  title: { type: String, required: true },
  description: String,
  targetDate: Date,
  completedAt: Date,
  status: { type: String, enum: ['pending', 'completed', 'delayed'], default: 'pending' },
  completionRate: { type: Number, default: 0, min: 0, max: 100 },
  notes: String,
});

const programSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 200 },
    description: { type: String, required: true },
    objectives: [{ type: String }],
    // Not an enum. PROGRAM_CATEGORIES is the suggested list the UI offers, but a municipality
    // running something genuinely outside it may type its own rather than be pushed into 'other',
    // which erased the distinction between every unusual program.
    category: { type: String, required: true, trim: true, maxlength: 60 },
    status: { type: String, enum: PROGRAM_STATUSES, default: 'planned' },
    approvalStatus: { type: String, enum: PROGRAM_APPROVAL_STATUSES, default: 'draft' },
    submittedAt: Date,
    approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    approvedAt: Date,
    rejectionReason: String,
    // Set when an approval encumbers a budget, so a later rejection or deletion releases exactly
    // what was committed even if program.budget has been edited since.
    committedAmount: { type: Number, default: 0 },
    municipality: { type: mongoose.Schema.Types.ObjectId, ref: 'Municipality', required: true },
    barangay: { type: mongoose.Schema.Types.ObjectId, ref: 'Barangay' },
    // The programme's own amount. Still optional: what is required (December 2026) is the budget it
    // is funded FROM — see budgetRef below — not that the amount be known on the day it is planned.
    budget: { type: Number, default: 0, min: 0 },
    /*
     * The approved budget this programme is funded from, and that budget's fiscal year.
     *
     * Optional until December 2026, when the panel reversed the earlier round: the fiscal year's
     * budget, with its category allocations, is created and approved FIRST, so a new programme must
     * name it — and its category must be one that budget allocates money to. programController
     * resolves both on create and refuses a programme with neither. Programmes created before then
     * may have no link; their fiscal year is read from their start date (utils/fiscalYear.js).
     */
    budgetRef: { type: mongoose.Schema.Types.ObjectId, ref: 'Budget', default: null },
    fiscalYear: { type: Number, default: null },
    actualExpenses: { type: Number, default: 0 },
    /*
     * Three dates, three meanings — the panel asked for them to be kept apart:
     *
     *   startDate           opening of the preparation / requirements-submission period
     *   endDate             deadline or close of that period
     *   implementationDate  the day the activity itself actually takes place
     *
     * The implementation date is never derived from the other two. It is optional when a programme
     * is planned (the day may not be fixed yet) but must not fall before the preparation period
     * opens, and a programme cannot be marked completed without one — see programController.
     */
    startDate: { type: Date, required: true },
    endDate: { type: Date, required: true },
    implementationDate: { type: Date, default: null },
    targetParticipants: { type: Number, default: 0 },
    actualParticipants: { type: Number, default: 0 },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    assignedOfficers: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    milestones: [milestoneSchema],
    /*
     * Files attached to the programme (the panel's word: "attachments", not supporting documents) —
     * a proposal, a letter, a design. Private like every other upload: stored through
     * services/fileStorage.js and served only through GET /programs/:id/attachments/:attachmentId.
     * The old `{ fileName, fileUrl }` shape is a subset of this schema, so nothing stored is lost.
     */
    attachments: [attachmentSchema],
    /*
     * When the programme was marked completed, and whether the system did it. An approved programme
     * whose implementation day has passed is completed automatically (utils/programLifecycle.js) —
     * the panel's request — and the record says so rather than looking like someone clicked it.
     */
    completedAt: { type: Date, default: null },
    autoCompleted: { type: Boolean, default: false },
    completionRate: { type: Number, default: 0, min: 0, max: 100 },
    accomplishmentReport: { type: String },
    isPublic: { type: Boolean, default: true },
    deletedAt: { type: Date, default: null },
    tags: [String],
    location: {
      lat: Number,
      lng: Number,
      address: String,
    },
  },
  { timestamps: true }
);

programSchema.index({ municipality: 1, status: 1, deletedAt: 1 });
programSchema.index({ municipality: 1, category: 1, deletedAt: 1 });
programSchema.index({ startDate: 1, endDate: 1 });
programSchema.index({ implementationDate: 1 });
programSchema.index({ municipality: 1, fiscalYear: 1, deletedAt: 1 });
programSchema.index({ approvalStatus: 1, status: 1, implementationDate: 1 });
programSchema.index({ municipality: 1, barangay: 1, deletedAt: 1 });
programSchema.index({ deletedAt: 1 });
programSchema.index({ title: 'text', description: 'text' });

// Auto-compute completion rate
programSchema.pre('save', function (next) {
  if (this.milestones && this.milestones.length > 0) {
    const completed = this.milestones.filter((m) => m.status === 'completed').length;
    this.completionRate = Math.round((completed / this.milestones.length) * 100);
  }
  next();
});

module.exports = mongoose.model('Program', programSchema);
module.exports.PROGRAM_STATUSES = PROGRAM_STATUSES;
module.exports.PROGRAM_CATEGORIES = PROGRAM_CATEGORIES;
module.exports.PROGRAM_APPROVAL_STATUSES = PROGRAM_APPROVAL_STATUSES;
