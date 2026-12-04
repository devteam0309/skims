const express = require('express');
const router = express.Router();
const { body, param } = require('express-validator');
const { protect, authorize } = require('../middleware/auth');
const upload = require('../middleware/fileUpload');
const { ADMINS, EDITORS, STAFF } = require('../constants/roles');
const validate = require('../middleware/validate');
const {
  getPrograms, getProgram, createProgram, updateProgram,
  deleteProgram, updateProgramStatus, addMilestone, updateMilestone, getProgramStats,
  submitProgram, approveProgram, rejectProgram,
  requestToJoin, withdrawJoinRequest, getParticipants, decideParticipant,
  getProgramBarangaySummary,
  addProgramAttachments, serveProgramAttachment, removeProgramAttachment,
} = require('../controllers/programController');

const attachmentParams = validate([
  param('id').isMongoId().withMessage('Invalid program ID'),
  param('attachmentId').isMongoId().withMessage('Invalid attachment ID'),
]);

const programValidation = validate([
  body('title').trim().notEmpty().withMessage('Program title is required').isLength({ max: 200 }),
  body('description').trim().notEmpty().withMessage('Description is required'),
  // Free text, not an enum: a municipality may name a category the suggested list does not
  // cover rather than filing it under 'other'. Length-capped so it stays a label.
  body('category').trim().notEmpty().withMessage('Category is required').isLength({ max: 60 })
    .withMessage('Category must be 60 characters or fewer'),
  // The amount may still be left at 0; the budget it is funded FROM is required and is resolved from
  // the fiscal year in the controller (December 2026 panel round).
  body('budget').optional({ checkFalsy: true }).isFloat({ min: 0 }).withMessage('Budget must be a non-negative number'),
  body('fiscalYear').optional({ checkFalsy: true }).isInt({ min: 2000, max: 2100 }).withMessage('Enter a valid fiscal year'),
  body('startDate').isISO8601().withMessage('Valid start date is required'),
  body('endDate').isISO8601().withMessage('Valid end date is required'),
  // The day the activity actually takes place — separate from the preparation period above, and
  // optional at planning time. Its order relative to the start date is checked in the controller.
  body('implementationDate').optional({ checkFalsy: true }).isISO8601().withMessage('Enter a valid implementation date'),
  body('targetParticipants').isInt({ min: 1 }).withMessage('Target participants must be at least 1'),
]);

const updateValidation = validate([
  body('implementationDate').optional({ checkFalsy: true }).isISO8601().withMessage('Enter a valid implementation date'),
]);

const rejectValidation = validate([
  body('reason').trim().notEmpty().withMessage('A reason is required').isLength({ max: 500 }),
]);

const statusValidation = validate([
  body('status')
    .isIn(['planned', 'ongoing', 'delayed', 'completed', 'cancelled'])
    .withMessage('Invalid status value'),
]);

const milestoneValidation = validate([
  body('title').trim().notEmpty().withMessage('Milestone title is required'),
]);

router.get('/stats', protect, getProgramStats);
// Declared before '/:id' so "barangay-summary" is not read as a programme id. Every signed-in staff
// role may call it; the counts are scoped exactly like the list.
router.get('/barangay-summary', protect, getProgramBarangaySummary);
router.get('/', protect, getPrograms);
router.get('/:id', protect, getProgram);
// Multipart, so a programme can be created with its attachments; multer runs first so the
// validators below read the parsed fields.
router.post('/', protect, authorize(...EDITORS), upload.array('attachments', 10), programValidation, createProgram);
router.put('/:id', protect, authorize(...EDITORS), updateValidation, updateProgram);
router.patch('/:id/status', protect, authorize(...EDITORS), statusValidation, updateProgramStatus);
// Submitting is an author action; approving and rejecting are not — an SK Chairperson may submit
// their municipality's program, but clearing it is an admin decision.
router.patch('/:id/submit', protect, authorize(...EDITORS), submitProgram);
router.patch('/:id/approve', protect, authorize(...ADMINS), approveProgram);
router.patch('/:id/reject', protect, authorize(...ADMINS), rejectValidation, rejectProgram);
/*
 * Participation. Joining is the one write a youth account may perform anywhere in the API — the
 * role is otherwise closed by the allowlist in middleware/auth.js — and the decision on that
 * request belongs to SK staff, so the two sides are authorised separately.
 */
router.post('/:id/join', protect, authorize('youth'), requestToJoin);
router.delete('/:id/join', protect, authorize('youth'), withdrawJoinRequest);
router.get('/:id/participants', protect, authorize(...EDITORS), getParticipants);
router.patch('/:id/participants/:youthId', protect, authorize(...EDITORS), decideParticipant);

// Attachments. Staff only — a youth account reads programmes to join them, not their paperwork.
router.post('/:id/attachments', protect, authorize(...EDITORS), validate([param('id').isMongoId().withMessage('Invalid program ID')]), upload.array('attachments', 10), addProgramAttachments);
router.get('/:id/attachments/:attachmentId', protect, authorize(...STAFF), attachmentParams, serveProgramAttachment);
router.delete('/:id/attachments/:attachmentId', protect, authorize(...EDITORS), attachmentParams, removeProgramAttachment);

router.post('/:id/milestones', protect, authorize(...EDITORS), milestoneValidation, addMilestone);
router.put('/:id/milestones/:milestoneId', protect, authorize(...EDITORS), updateMilestone);
router.delete('/:id', protect, authorize(...ADMINS), deleteProgram);

module.exports = router;
