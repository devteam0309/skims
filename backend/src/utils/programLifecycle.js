/**
 * Programmes complete themselves once their implementation day is over (December 2026 panel round).
 *
 * The panel saw a programme still "planned" after the day it was carried out, and had to open it
 * and change the status by hand. The implementation date is the day the activity actually happens
 * (Program.js), so once that day has passed an approved programme IS done.
 *
 * Only programmes that were cleared to run and are still open:
 *   - approvalStatus `approved` — a draft or rejected programme never ran;
 *   - status planned, ongoing or delayed — never one already completed or cancelled.
 *
 * "Today" is the server's date in the Philippines. The panel tested by moving a laptop's clock;
 * the server keeps the real date, so to see this happen set an implementation date in the past.
 *
 * Runs on a schedule (server.js) and, so the lists are right the moment they are read, before the
 * programme lists and dashboard are answered. Each programme is claimed with an atomic update on its
 * open state, so two sweeps at once complete it — and notify — exactly once.
 */
const Program = require('../models/Program');
const AuditLog = require('../models/AuditLog');
const Notification = require('../models/Notification');
const logger = require('./logger');

const OPEN_STATUSES = ['planned', 'ongoing', 'delayed'];
const MANILA_OFFSET_MS = 8 * 60 * 60 * 1000;

/**
 * Today's date in the Philippines, as UTC midnight — the form date fields store a chosen day as UTC
 * midnight, so "the implementation day is over" is `implementationDate < this`.
 */
const todayInManila = (now = new Date()) => {
  const local = new Date(now.getTime() + MANILA_OFFSET_MS);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()));
};

const dueFilter = (now) => ({
  deletedAt: null,
  approvalStatus: 'approved',
  status: { $in: OPEN_STATUSES },
  implementationDate: { $ne: null, $lt: todayInManila(now) },
});

/**
 * Complete every programme whose implementation day has passed. Returns how many were completed.
 * Never throws: a failed sweep must not fail the request that triggered it.
 */
const completeDuePrograms = async ({ now = new Date(), limit = 500 } = {}) => {
  try {
    const due = await Program.find(dueFilter(now)).select('_id').limit(limit).lean();
    let completed = 0;
    for (const { _id } of due) {
      const done = await Program.findOneAndUpdate(
        { _id, ...dueFilter(now) },
        { status: 'completed', completedAt: now, autoCompleted: true },
        { new: true }
      );
      if (!done) continue;
      completed += 1;
      await AuditLog.create({
        action: 'AUTO_COMPLETE', resource: 'program', resourceId: done._id,
        municipality: done.municipality,
        details: { title: done.title, implementationDate: done.implementationDate, by: 'system' },
        newValues: { status: 'completed' },
      });
      const recipients = [...new Set([done.createdBy, ...(done.assignedOfficers || [])].filter(Boolean).map(String))];
      if (recipients.length) {
        await Notification.createWithExpiry(recipients.map((recipient) => ({
          recipient,
          type: 'system',
          title: 'Program Completed',
          message: `"${done.title}" was marked completed automatically — its implementation date has passed.`,
          link: `/programs/${done._id}`,
        })));
      }
    }
    if (completed) logger.info(`Programs completed automatically: ${completed}`);
    return completed;
  } catch (err) {
    logger.error(`Automatic program completion failed: ${err.message}`);
    return 0;
  }
};

module.exports = { completeDuePrograms, todayInManila, OPEN_STATUSES };
