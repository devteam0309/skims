/**
 * Who signs a generated report or budget proposal (December 2026 panel round).
 *
 * The panel asked for the SK Chairperson's and the Municipal SK's names and positions to be printed
 * at the foot of every downloaded report, taken from their accounts rather than typed in.
 *
 * WHO signs is decided by role and seat, never by what a profile says:
 *
 *   SK Chairperson   the account holding the barangay's chairperson seat (one per barangay — the
 *                    unique `seatKey` guarantees it).
 *   Municipal SK     a `municipal_admin` of the municipality. The role is not a seat, so a
 *                    municipality can have several: the one generating the document signs if it is
 *                    one of them; otherwise the first account with a `position` filled in, then the
 *                    longest-standing.
 *
 * WHAT is printed under the name is the account's `position` ("SK Federation President"), or the
 * role's own name when none was given. Where nobody holds the seat, the line is left blank under
 * the role's title so it can be signed by hand — a report must never be refused for want of a
 * signatory, and must never print someone who does not hold the office.
 */
const User = require('../models/User');
const Barangay = require('../models/Barangay');
const Municipality = require('../models/Municipality');
const {
  idOf, objectIdOf, barangayScopeOf, spansMunicipalitiesForRead, BARANGAY_BOUND_ROLES,
} = require('./scope');

const ROLE_TITLES = {
  super_admin: 'System Administrator',
  provincial_admin: 'Provincial SK Federation Admin',
  municipal_admin: 'SK Municipal Admin',
  sk_chairperson: 'SK Chairperson',
  sk_treasurer: 'SK Treasurer',
  sk_secretary: 'SK Secretary',
  dilg_representative: 'DILG Representative',
};

const ACTIVE = { isActive: true, isApproved: true, deletedAt: null };
const FIELDS = 'firstName lastName role position municipality barangay createdAt';

const fullName = (u) => [u?.firstName, u?.lastName].filter(Boolean).join(' ').trim() || null;

/** One line of a signature block. `user` may be null: the line is then left blank to sign by hand. */
const line = (label, user, role, place) => ({
  label,
  name: user ? fullName(user) : null,
  position: (user?.position && user.position.trim()) || ROLE_TITLES[role] || '',
  place: place || '',
});

const chairpersonOf = (barangayId) => (barangayId
  ? User.findOne({ ...ACTIVE, role: 'sk_chairperson', barangay: barangayId }).select(FIELDS).sort({ createdAt: 1 }).lean()
  : null);

/** The Municipal SK for a municipality — the generating account when it is one. */
const municipalSkOf = async (municipalityId, generator) => {
  if (!municipalityId) return null;
  if (generator?.role === 'municipal_admin' && idOf(generator.municipality) === idOf(municipalityId)) return generator;
  const admins = await User.find({ ...ACTIVE, role: 'municipal_admin', municipality: municipalityId })
    .select(FIELDS).sort({ createdAt: 1 }).lean();
  return admins.find((a) => a.position && a.position.trim()) || admins[0] || null;
};

const placeNames = async (municipalityId, barangayId) => {
  const [municipality, barangay] = await Promise.all([
    municipalityId ? Municipality.findById(municipalityId).select('name').lean() : null,
    barangayId ? Barangay.findById(barangayId).select('name').lean() : null,
  ]);
  return {
    municipalityLine: municipality ? `Municipality of ${municipality.name}` : 'Province of Marinduque',
    barangayLine: barangay ? `Barangay ${barangay.name}${municipality ? `, ${municipality.name}` : ''}` : '',
  };
};

const placeOf = (user, places) => (BARANGAY_BOUND_ROLES.includes(user?.role) && places.barangayLine
  ? places.barangayLine
  : places.municipalityLine);

/**
 * Signatories for a report about one place.
 *
 *   barangay      the barangay's report: prepared by its officer, certified by the chairperson,
 *                 noted by the Municipal SK (the preparer line is omitted when the chairperson or an
 *                 administrator generated it — the chairperson then prepares it)
 *   municipality  prepared by whoever generated it, noted by the Municipal SK (one line when the
 *                 Municipal SK generated it themselves)
 *   province      prepared by whoever generated it
 */
const reportSignatories = async (generator, { municipalityId = null, barangayId = null } = {}) => {
  const places = await placeNames(municipalityId, barangayId);
  if (barangayId) {
    const [chair, municipalSk] = await Promise.all([chairpersonOf(barangayId), municipalSkOf(municipalityId, generator)]);
    const lines = [];
    const generatorIsOfficer = BARANGAY_BOUND_ROLES.includes(generator?.role) && generator.role !== 'sk_chairperson';
    if (generatorIsOfficer) lines.push(line('Prepared by', generator, generator.role, places.barangayLine));
    lines.push(line(generatorIsOfficer ? 'Certified correct' : 'Prepared by', chair, 'sk_chairperson', places.barangayLine));
    lines.push(line('Noted by', municipalSk, 'municipal_admin', places.municipalityLine));
    return lines;
  }
  if (municipalityId) {
    const municipalSk = await municipalSkOf(municipalityId, generator);
    if (municipalSk && idOf(municipalSk._id) === idOf(generator?._id)) {
      return [line('Prepared by', municipalSk, 'municipal_admin', places.municipalityLine)];
    }
    return [
      line('Prepared by', generator, generator?.role, placeOf(generator, places)),
      line('Noted by', municipalSk, 'municipal_admin', places.municipalityLine),
    ];
  }
  return [line('Prepared by', generator, generator?.role, places.municipalityLine)];
};

/**
 * Signatories for a report generated by `user`, about the place the report actually covers: a
 * barangay-bound officer's own barangay, a barangay an administrator filtered to, their own
 * municipality, or — for the province-wide roles — the municipality they picked, if any.
 */
const reportScopeFor = async (user, query = {}) => {
  const municipalityId = spansMunicipalitiesForRead(user)
    ? idOf(objectIdOf(query.municipalityId || query.municipality))
    : idOf(user?.municipality);
  const ownBarangay = barangayScopeOf(user);
  if (ownBarangay) return { municipalityId, barangayId: ownBarangay };

  // A barangay the caller filtered to counts only if it lies inside what they may read — otherwise a
  // hand-typed id would print a neighbouring municipality's chairperson under an empty report.
  const requested = query.barangay && query.barangay !== 'none' ? objectIdOf(query.barangay) : null;
  if (requested) {
    const brgy = await Barangay.findById(requested).select('municipality').lean();
    if (brgy && (!municipalityId || idOf(brgy.municipality) === municipalityId)) {
      return { municipalityId: municipalityId || idOf(brgy.municipality), barangayId: idOf(requested) };
    }
  }
  return { municipalityId: municipalityId || null, barangayId: null };
};

/**
 * Signatories for a budget proposal: the officer who prepared it, the barangay's chairperson
 * certifying a barangay allocation, and the reviewer who approves it — the actual approver once it
 * has been approved, the Municipal SK until then.
 */
const proposalSignatories = async (budget, generator) => {
  const municipalityId = idOf(budget.municipality);
  const barangayId = idOf(budget.barangay);
  const places = await placeNames(municipalityId, barangayId);
  const creatorId = idOf(budget.createdBy);
  const approverId = budget.status === 'approved' ? idOf(budget.approvedBy) : null;
  const [creator, approver, chair, municipalSk] = await Promise.all([
    creatorId ? User.findById(creatorId).select(FIELDS).lean() : null,
    approverId ? User.findById(approverId).select(FIELDS).lean() : null,
    barangayId ? chairpersonOf(barangayId) : null,
    municipalSkOf(municipalityId, generator),
  ]);
  const reviewer = approver || municipalSk;
  const lines = [];
  // An administrator who typed the budget in is its reviewer, not its preparer.
  if (creator && idOf(creator._id) !== idOf(reviewer?._id) && idOf(creator._id) !== idOf(chair?._id)) {
    lines.push(line('Prepared by', creator, creator.role, placeOf(creator, places)));
  }
  if (barangayId) lines.push(line('Certified by', chair, 'sk_chairperson', places.barangayLine));
  lines.push(line('Approved by', reviewer, reviewer?.role || 'municipal_admin', placeOf(reviewer, places)));
  return lines;
};

module.exports = {
  ROLE_TITLES, reportSignatories, reportScopeFor, proposalSignatories, chairpersonOf, fullName,
};
