const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { SEAT_ROLES, VERIFICATION_DOCUMENT_TYPES } = require('../constants/roles');

const ROLES = [
  'super_admin',
  'provincial_admin',
  'municipal_admin',
  'sk_chairperson',
  'sk_treasurer',
  'sk_secretary',
  // `sk_kagawad` was removed in the October 2026 panel round — see constants/roles.js.
  'dilg_representative',
  // A member of the Katipunan ng Kabataan with their own login: tied to a registry record, and
  // able to ask to join its municipality's programmes. Deliberately absent from every group in
  // constants/roles.js, so authorize() whitelists reject it by default.
  //
  // `public_user` was retired here — it granted strictly less than being signed out, because the
  // transparency portal and every /api/public/* endpoint are open to anyone. It also served as
  // the silent catch-all for any unrecognised role at registration, which hid a real bug.
  'youth',
];

/*
 * A document an applicant uploaded to prove who they are and that they belong to the barangay they
 * claim. Stored privately (services/fileStorage.js) and readable only by super_admin, through
 * GET /api/users/:id/verification-documents/:docId.
 *
 * The storage fields are stripped from every JSON response by the transform below: they are of no
 * use to a client, and the file is reachable through the authorised route alone.
 */
const verificationDocumentSchema = new mongoose.Schema({
  documentType: { type: String, enum: VERIFICATION_DOCUMENT_TYPES, required: true },
  originalName: String,
  fileType: String,
  fileSize: Number,
  storageType: String,
  publicId: String,
  resourceType: String,
  version: Number,
  uploadedAt: { type: Date, default: Date.now },
});
verificationDocumentSchema.set('toJSON', {
  transform: (doc, ret) => {
    delete ret.storageType;
    delete ret.publicId;
    delete ret.resourceType;
    delete ret.version;
    return ret;
  },
});

const userSchema = new mongoose.Schema(
  {
    firstName: { type: String, required: true, trim: true, maxlength: 50 },
    lastName: { type: String, required: true, trim: true, maxlength: 50 },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      match: [/^\w+([.-]?\w+)*@\w+([.-]?\w+)*(\.\w{2,3})+$/, 'Invalid email'],
    },
    password: {
      type: String,
      required: true,
      minlength: [8, 'Password must be at least 8 characters'],
      validate: {
        validator: (v) => /^(?=.*[A-Z])(?=.*[0-9])(?=.*[^A-Za-z0-9]).{8,}/.test(v),
        message: 'Password must contain at least one uppercase letter, one number, and one special character',
      },
      select: false,
    },
    /*
     * Required, with no default. The default used to be `public_user`, which meant a malformed or
     * omitted role silently produced a working account instead of an error. Every caller now names
     * the role it intends — registration validates it, the seeder states it, admins assign it.
     */
    role: { type: String, enum: ROLES, required: [true, 'A role is required'] },
    municipality: { type: mongoose.Schema.Types.ObjectId, ref: 'Municipality' },
    barangay: { type: mongoose.Schema.Types.ObjectId, ref: 'Barangay' },
    contactNumber: { type: String, trim: true },
    /*
     * The official title printed under this person's name where they sign a generated report or
     * budget proposal — "SK Federation President", "SK Chairperson". Optional: without it the role's
     * own name is printed. It is a printed title only; who signs is decided by role and seat
     * (utils/signatories.js), never by what this field says.
     */
    position: { type: String, trim: true, maxlength: 100 },
    avatar: { type: String, default: null },
    isActive: { type: Boolean, default: true },
    isApproved: { type: Boolean, default: false },
    isEmailVerified: { type: Boolean, default: false },
    emailVerificationToken: String,
    emailVerificationExpire: Date,
    resetPasswordToken: String,
    resetPasswordExpire: Date,
    refreshToken: { type: String, select: false },
    refreshTokenExpire: Date,
    lastLogin: Date,
    loginAttempts: { type: Number, default: 0 },
    lockUntil: Date,
    approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    approvedAt: Date,
    /*
     * Pending email change.
     *
     * A change of address is not applied on request. `email` stays exactly as it is until an
     * administrator approves the new one, because the address IS the account: it is the login
     * identifier, the destination for password resets and the route back in after a lockout. An
     * unreviewed change would let a mistyped address — or a borrowed session — quietly take the
     * account over, with the real holder unable to reset their way back.
     *
     * Deliberately modelled as fields on User rather than a collection of its own: exactly one
     * change can be outstanding per account, and this reuses the `isApproved`/`approvedBy` shape the
     * registration flow already established rather than inventing a second approval mechanism.
     */
    pendingEmail: { type: String, lowercase: true, trim: true, default: null },
    pendingEmailRequestedAt: Date,
    pendingEmailRejectedAt: Date,
    pendingEmailRejectionReason: String,
    /*
     * Identity and residency proof submitted at registration. Required for every role that waits
     * for approval (constants/roles.js VERIFICATION_REQUIRED_ROLES); approval refuses an applicant
     * who has none, because the panel's rule is that verification is not complete without it.
     */
    verificationDocuments: [verificationDocumentSchema],
    // Why an application was refused, and by whom — shown to the applicant and kept for the record.
    rejectedAt: Date,
    rejectedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    rejectionReason: String,
    /*
     * The SK seat this account occupies: `<barangayId>:<role>` for a chairperson, treasurer or
     * secretary whose account is active, and absent otherwise. A unique (sparse) index on it is what
     * makes "one chairperson per barangay" hold even when two applicants register at the same
     * instant — a check-then-insert alone cannot. Pending applications occupy the seat, so nobody can
     * claim it while another is awaiting review; rejecting, deactivating or deleting the account
     * releases it. Maintained by the pre-save hook below — never set it directly.
     */
    seatKey: { type: String, default: undefined },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

// Indexes
userSchema.index({ seatKey: 1 }, { unique: true, sparse: true });
userSchema.index({ role: 1 });
// Serves the pending-email-change queue, and the uniqueness check against addresses already claimed
// by an outstanding request.
userSchema.index({ pendingEmail: 1 });
userSchema.index({ barangay: 1 });
userSchema.index({ municipality: 1 });
userSchema.index({ deletedAt: 1 });

// Virtual: full name
userSchema.virtual('fullName').get(function () {
  return `${this.firstName} ${this.lastName}`;
});

/**
 * The seat an account would occupy in its current state, or undefined.
 *
 * Exported as a static so the registration pre-check and the migration compute exactly what the
 * hook below stores.
 */
const seatKeyFor = (u) => {
  const barangay = u?.barangay?._id || u?.barangay;
  if (!SEAT_ROLES.includes(u?.role) || !barangay) return undefined;
  if (u.isActive === false || u.deletedAt) return undefined;
  return `${barangay.toString()}:${u.role}`;
};
userSchema.statics.seatKeyFor = seatKeyFor;

/*
 * Recomputed only when something that decides the seat changes. Every login saves the account (to
 * reset the attempt counter), and recomputing there would turn a pre-existing duplicate seat into a
 * failed sign-in instead of a finding for scripts/migrate-barangay-finance.js to report.
 */
userSchema.pre('save', function (next) {
  if (this.isNew || this.isModified('role') || this.isModified('barangay')
    || this.isModified('isActive') || this.isModified('deletedAt')) {
    this.seatKey = seatKeyFor(this);
  }
  next();
});

// Hash password before save
userSchema.pre('save', async function (next) {
  if (!this.isModified('password')) return next();
  this.password = await bcrypt.hash(this.password, 12);
  next();
});

// Sign JWT — short-lived access token (15 min). Long-lived sessions use refresh tokens.
userSchema.methods.getSignedJwtToken = function () {
  return jwt.sign({ id: this._id, role: this.role }, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRE || '15m',
  });
};

// Match password
userSchema.methods.matchPassword = async function (enteredPassword) {
  return await bcrypt.compare(enteredPassword, this.password);
};

// Generate email verification token
userSchema.methods.getEmailVerificationToken = function () {
  const token = crypto.randomBytes(20).toString('hex');
  this.emailVerificationToken = crypto.createHash('sha256').update(token).digest('hex');
  this.emailVerificationExpire = Date.now() + 24 * 60 * 60 * 1000;
  return token;
};

// Generate password reset token
userSchema.methods.getResetPasswordToken = function () {
  const token = crypto.randomBytes(20).toString('hex');
  this.resetPasswordToken = crypto.createHash('sha256').update(token).digest('hex');
  this.resetPasswordExpire = Date.now() + 10 * 60 * 1000;
  return token;
};

// Generate opaque refresh token (stored as hash, returned as raw)
userSchema.methods.getRefreshToken = function () {
  const token = crypto.randomBytes(40).toString('hex');
  this.refreshToken = crypto.createHash('sha256').update(token).digest('hex');
  this.refreshTokenExpire = Date.now() + 30 * 24 * 60 * 60 * 1000; // 30 days
  return token;
};

// Soft delete query
userSchema.statics.findActive = function (filter = {}) {
  return this.find({ ...filter, deletedAt: null });
};

module.exports = mongoose.model('User', userSchema);
module.exports.ROLES = ROLES;
