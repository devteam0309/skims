import useAuthStore from '../store/authStore';

// ─── DATA ────────────────────────────────────────────────────────────────────

const SYSTEM = {
  name: 'SKIMS',
  full: 'Sangguniang Kabataan Integrated Program and Fund Management System',
  version: '1.0.0',
  context: 'SK (Sangguniang Kabataan) governance platform for 4 municipalities in Marinduque, Philippines.',
  municipalities: ['Boac (BOA)', 'Gasan (GAS)', 'Mogpog (MOG)', 'Santa Cruz (STC)'],
};

const STACK = [
  { layer: 'Database', tech: 'MongoDB + Mongoose 8', note: 'Atlas / local; soft-delete via deletedAt' },
  { layer: 'Backend', tech: 'Node.js 18+ / Express 4', note: 'REST API; express-async-handler; express-validator' },
  { layer: 'Auth', tech: 'JWT (jsonwebtoken) + bcryptjs', note: 'httpOnly cookie + Bearer fallback; 15-min access token + 30-day DB-backed refresh token' },
  { layer: 'File Storage', tech: 'Cloudinary', note: 'skims/documents & skims/avatars folders; memoryStorage multer' },
  { layer: 'Email', tech: 'Nodemailer', note: 'Verification, approval, reset, approval notifications' },
  { layer: 'Security', tech: 'Helmet, HPP, express-mongo-sanitize, express-rate-limit', note: 'CSP, XSS, HPP, NoSQL injection, rate limiting' },
  { layer: 'Logging', tech: 'Winston + Morgan', note: 'File + console; Morgan for HTTP request logs' },
  { layer: 'PDF Reports', tech: 'PDFKit', note: 'Program, financial, youth reports' },
  { layer: 'Excel Reports', tech: 'ExcelJS', note: 'Financial and youth export' },
  { layer: 'Cron', tech: 'node-cron', note: 'Daily deadline reminders (08:00), compliance check (every 6h)' },
  { layer: 'Frontend', tech: 'React 18 + Vite 5', note: 'SPA; manualChunks bundle splitting' },
  { layer: 'Routing', tech: 'React Router DOM 6', note: 'Protected + Public routes; ProtectedRoute component' },
  { layer: 'State', tech: 'Zustand + TanStack React Query 5', note: 'Auth store (persisted); server state via React Query' },
  { layer: 'Forms', tech: 'React Hook Form + Zod', note: 'Schema-based validation on create/edit forms' },
  { layer: 'Charts', tech: 'Recharts', note: 'Bar, pie, line charts in dashboard, monitoring, analytics' },
  { layer: 'UI', tech: 'Tailwind CSS 3 + Radix UI', note: 'Custom navy/gold palette; dark mode throughout' },
  { layer: 'Confirmations', tech: 'SweetAlert2 11', note: 'Centralized confirm utility at utils/confirm.js' },
  { layer: 'Animations', tech: 'Framer Motion 10', note: 'Page transitions, card entrances' },
  { layer: 'Tests (backend)', tech: 'Jest + Supertest + mongodb-memory-server', note: '451 tests / 35 suites. ONE shared in-memory Mongo per run via globalSetup, suites isolated by database name per worker. `npm test` (serial, ~3.5min) is what CI uses; bare `npx jest` runs parallel in ~50s.' },
  { layer: 'Tests (frontend)', tech: 'Vitest + React Testing Library', note: '48 tests. `npm test` from frontend/.' },
  { layer: 'Lint', tech: 'ESLint 8 (.eslintrc.cjs)', note: 'react/jsx-no-undef + no-undef are the load-bearing rules — an undefined component is a runtime error that vite build compiles happily. Passes at --max-warnings 0.' },
];

const ROLES = [
  { role: 'super_admin', label: 'Super Administrator', scope: 'All municipalities', autoApproved: false, canAssign: 'Every role except youth' },
  /*
   * User management is super_admin only. routes/users.js authorizes the whole group — list,
   * pending, approve, reject, role, toggle-status — for super_admin alone, so neither of the
   * other two admin tiers can assign a role or approve an account. ASSIGNABLE_ROLES still carries
   * entries for them, but the route refuses the request before the map is ever consulted.
   */
  { role: 'provincial_admin', label: 'Provincial SK Fed. Admin', scope: 'All municipalities', autoApproved: false, canAssign: '— (route-gated)' },
  // Self-registrable since the October 2026 round; like every non-youth applicant it waits for a
  // super_admin, who cannot approve it until an identity or residency document is on file.
  { role: 'municipal_admin', label: 'SK Municipal Admin', scope: 'Own municipality, every barangay in it', autoApproved: false, canAssign: '— (route-gated)' },
  /*
   * The three barangay offices are SEATS: one account per (barangay, office), held by a unique index
   * on User.seatKey — a pending application holds the seat too. The three officers of one barangay
   * share its records and see no other barangay's. sk_kagawad was removed in the October 2026 round.
   */
  { role: 'sk_chairperson', label: 'SK Chairperson', scope: 'Own barangay (one seat per barangay)', autoApproved: false, canAssign: '—' },
  { role: 'sk_treasurer', label: 'SK Treasurer', scope: 'Own barangay (one seat per barangay)', autoApproved: false, canAssign: '—' },
  { role: 'sk_secretary', label: 'SK Secretary', scope: 'Own barangay (one seat per barangay)', autoApproved: false, canAssign: '—' },
  // Provincial oversight: reads every municipality, writes in none. Not on CROSS_MUNICIPALITY_WRITE,
  // and removed from every approval list — it observes the province rather than deciding for it.
  { role: 'dilg_representative', label: 'DILG Representative', scope: 'All municipalities (READ ONLY)', autoApproved: false, canAssign: '—' },
  // A Katipunan ng Kabataan member with their own login, tied to a registry record. Denied
  // everything except an explicit allowlist in middleware/auth.js — see YOUTH ACCESS below.
  { role: 'youth', label: 'Youth Member', scope: 'Own municipality (own record + programmes)', autoApproved: true, canAssign: '—' },
];

/*
 * `public_user` was retired. It granted strictly less than being signed out — /portal has no route
 * guard and every /api/public/* endpoint has no `protect` — while doubling as the silent fallback
 * for any unrecognised role at registration. That is now a 400. The portal still needs no account.
 */

const ROLE_GROUPS = [
  { name: 'ADMINS', roles: 'super_admin, provincial_admin, municipal_admin', use: 'Most admin actions and delete operations. NOT user management — that is super_admin alone.' },
  { name: 'FINANCE_EDITORS', roles: 'ADMINS + sk_treasurer', use: 'Create/edit budgets, expenses, liquidations. Replaced FINANCE_STAFF; sk_chairperson is now view-only in Fund Management.' },
  { name: 'STAFF', roles: 'ADMINS + sk_chairperson, sk_treasurer, sk_secretary, dilg_representative', use: 'Dashboard, monitoring, read access' },
  { name: 'EDITORS', roles: 'ADMINS + sk_chairperson, sk_secretary', use: 'Create/edit programs' },
  /*
   * REPORTERS was split. It gated report VIEWING and money APPROVAL at once, which is how DILG
   * came to approve budgets by way of being allowed to open Reports — and why adding the
   * Secretary to Reports would have handed them expense approval as a side effect.
   */
  { name: 'REPORT_VIEWERS', roles: 'ADMINS + sk_chairperson, sk_treasurer, sk_secretary, dilg_representative', use: 'Open Reports and Analytics. Viewing only.' },
  { name: 'FINANCE_APPROVERS', roles: 'ADMINS', use: 'Approve/reject expenses and liquidations. The treasurer records money and approves none of it; the chairperson does neither.' },
  { name: 'BUDGET_APPROVERS', roles: 'ADMINS', use: 'Approve/reject budgets' },
  { name: 'SEAT_ROLES', roles: 'sk_chairperson, sk_treasurer, sk_secretary', use: 'One account per barangay per office (User.seatKey, unique sparse index). Pending applications hold the seat; rejected, deactivated and deleted accounts release it.' },
  { name: 'BARANGAY_BOUND_ROLES', roles: 'SEAT_ROLES', use: 'Scope narrows to ONE barangay. Programs, documents and youth also show municipality-level records (no barangay); finance is STRICT — own barangay only, plus legacy records the officer created. Writes are always strict. Admin tiers and DILG are never barangay-bound. utils/scope.js.' },
  { name: 'FINANCE_MONITORS', roles: 'ADMINS + dilg_representative', use: 'Per-barangay financial performance (/finance/barangays, GET /api/budgets/barangay-performance).' },
  { name: 'VERIFICATION_REQUIRED_ROLES', roles: 'every self-registrable role except youth', use: 'Registration must carry a government ID, KK ID or proof of residency; approval is refused while none is on file.' },
  { name: 'AUTHORITY_RANK', roles: 'super_admin 5 · provincial_admin, dilg_representative 4 · municipal_admin 3 · SK officers 1', use: 'Announcements: an account may change its own and those issued by a strictly LOWER rank within its reach — never DILG or a higher office.' },
  { name: 'YOUTH_REGISTRARS', roles: 'ADMINS + sk_chairperson', use: 'Register new youth members' },
  { name: 'YOUTH_EDITORS', roles: 'ADMINS + sk_chairperson, sk_secretary', use: 'Update/delete youth members' },
  { name: 'DOC_UPLOADERS', roles: 'ADMINS + sk_chairperson, sk_treasurer, sk_secretary', use: 'Upload documents; move their own uploads to and from the recycle bin (DOC_EDITORS: any document of their barangay)' },
  { name: 'DOC_EDITORS', roles: 'ADMINS + sk_chairperson, sk_secretary', use: 'Archive/unarchive/replace documents' },
  /*
   * Municipality reach is TWO lists, not one. Anything that mutates must check the WRITE list;
   * only reads may use the READ list. A write handler on the read list is a cross-municipality
   * write — the defect class this codebase has produced most often.
   *
   * municipal_admin is in NEITHER, despite the name: it is scoped like any SK officer.
   */
  { name: 'CROSS_MUNICIPALITY_READ', roles: 'super_admin, provincial_admin, dilg_representative', use: 'Reads that span all four municipalities' },
  { name: 'CROSS_MUNICIPALITY_WRITE', roles: 'super_admin, provincial_admin', use: 'Writes that may target another municipality' },
];

const AUTH_FLOW = [
  { step: '1', label: 'Register', detail: 'POST /api/auth/register — SELF_ASSIGNABLE_ROLES only (sk_chairperson, sk_treasurer, sk_secretary, municipal_admin, dilg_representative, youth). Anything else is a 400, not a silent downgrade. multipart/form-data: SK officers name a barangay of their municipality, and every non-youth applicant attaches 1–3 verification documents (government_id | kk_id | proof_of_residency), stored privately. A taken seat is a 409. Youth self-approve; all others: isApproved=false, isEmailVerified=false.' },
  { step: '2', label: 'Email Verification', detail: 'Verification email sent on register. GET /api/auth/verify-email/:token sets isEmailVerified=true. POST /api/auth/resend-verification to re-send (5/15min rate limit).' },
  { step: '3', label: 'Admin Approval', detail: 'Admin → Users → Pending tab (super_admin only) → Review: preview or download each verification document (audited VIEW / DOWNLOAD) → Approve or Reject with reason. Approval is refused (400) while no document is on file; rejection releases the seat. Youth skip this step. Approval sends email notification.' },
  { step: '4', label: 'Login', detail: 'POST /api/auth/login (20/15min IP rate limit) — checks: isEmailVerified → isActive → isApproved → issues JWT in httpOnly cookie (+ Bearer fallback). Also issues refreshToken.' },
  { step: '5', label: 'Protected Requests', detail: 'protect middleware: cookie/Bearer token → JWT verify → user lookup → isEmailVerified → isActive → isApproved → req.user. authorize(...roles) checks role.' },
  { step: '6', label: 'Token Refresh', detail: 'POST /api/auth/refresh — validates refreshToken cookie, issues new access token.' },
  { step: '7', label: 'Password Reset', detail: 'POST /api/auth/forgot-password (5/15min limit) → email with token. PUT /api/auth/reset-password/:token.' },
  { step: '8', label: 'Logout', detail: 'POST /api/auth/logout — clears httpOnly cookie, clears refreshToken in DB.' },
];

const FINANCIAL_FLOW = [
  { step: '1', label: 'Budget', detail: 'A municipal pool per municipality and year, plus one allocation per barangay drawn from it. Create (draft) → Submit → Approve (ADMINS). Approving an allocation re-checks what the pool has left inside a transaction (allocationRevision guards concurrent approvals). Unique: (municipality, barangay, fiscalYear) where deletedAt=null. Totals never count a pool and its allocations twice.' },
  { step: '2', label: 'Program', detail: 'Create program tied to municipality. Optionally link to approved budget via budgetRef. Track milestones, target beneficiaries, status (planned→ongoing→completed/delayed/cancelled).' },
  { step: '3', label: 'Expense', detail: 'Treasurer records an expense against their barangay allocation, with proof attached (receipt, invoice, voucher or photo) — none, no submission. Reviewer previews the proof, then approves, returns for correction or rejects, each with remarks. Only approval deducts, once, inside a transaction with a conditional $expr ceiling check; a reversal refunds it. Self-approval blocked.' },
  { step: '4', label: 'Liquidation', detail: 'Covers APPROVED expenses only, with supporting attachments required. draft → submitted → approved / returned / rejected. An expense can sit on one live report at a time. variance = totalAmount − liquidatedAmount.' },
];

const DOC_WORKFLOW = [
  'Upload → title, category, municipality AND barangay (both forced from a barangay officer\'s account), optional program/fiscalYear/tags/isPublic',
  'Storage → Cloudinary type "authenticated": no public URL exists; every preview and download is fetched server-side after the scope check and streamed with Cache-Control: private, no-store',
  'Barangay isolation → lists, details, previews, downloads and versions of another barangay\'s document all refuse (403/404)',
  'Edit metadata (title, description, tags, isPublic, fiscalYear)',
  'Replace file — creates version history entry (previousVersions array)',
  'Archive / Unarchive — sets isArchived flag, removed from default list view',
  'Download — POST /api/documents/:id/download (trackDownload) or GET /api/documents/:id/serve (streams/redirects to Cloudinary)',
  'Delete → recycle bin (deletedAt + deletedBy; file kept). DOC_UPLOADERS for their own uploads, DOC_EDITORS for any of their barangay\'s. Restore the same way; permanent delete is ADMINS only and destroys every version\'s file',
  'Download history capped to last 100 entries via $slice',
];

const MODELS = [
  {
    name: 'User',
    key_fields: 'firstName, lastName, email, password, role, municipality, barangay, seatKey, position (printed under the name on reports), verificationDocuments[], isActive, isApproved, isEmailVerified, rejectedAt, rejectedBy, rejectionReason, avatar, refreshToken, loginAttempts, lockUntil, deletedAt',
    notes: 'seatKey = "<barangayId>:<role>" for a live SEAT_ROLES account, unset otherwise — unique sparse index, so two concurrent applications for one seat cannot both succeed. verificationDocuments carry storage refs that toJSON strips. password: select:false; complexity validator (upper+num+special); fullName virtual; bcrypt hash on pre-save. role is REQUIRED with no default — it used to default to public_user, so a malformed or omitted role silently produced a usable account.',
  },
  {
    name: 'Municipality',
    key_fields: 'name, code, province, region, totalBarangays',
    notes: '4 municipalities in Marinduque: BOA, GAS, MOG, STC',
  },
  {
    name: 'Barangay',
    key_fields: 'name, municipality (ref)',
    notes: '178 total barangays across 4 municipalities',
  },
  {
    name: 'Program',
    key_fields: 'title, description, objectives[], category, status, municipality, barangay, budgetRef (REQUIRED since Dec 2026: the approved budget of its fiscal year), fiscalYear, budget(Number), actualExpenses, startDate (preparation start), endDate (preparation deadline), implementationDate (the event itself), targetParticipants, actualParticipants, milestones[], completionRate, attachments[] (private), completedAt, autoCompleted, isPublic, deletedAt',
    notes: 'completionRate auto-computed from milestones in pre-save. status: planned|ongoing|delayed|completed|cancelled. approvalStatus (draft|submitted|approved|rejected) is a SEPARATE field — a programme can be approved and ongoing at once. category is FREE TEXT (maxlength 60), normalised on write via utils/labels; the ten in PROGRAM_CATEGORIES are suggestions, not an enum.',
  },
  {
    name: 'Budget',
    key_fields: 'title, fiscalYear, municipality, barangay (null = municipal pool), totalBudget, disbursedAmount, committedAmount, remainingBalance, allocations[] (by category), allocationRevision, status, submittedAt, rejectionReason, rejectedBy, rejectedAt, approvedBy, approvedAt, createdBy, deletedAt, deletedBy',
    notes: 'remainingBalance auto-computed pre-save. Unique: (municipality, barangay, fiscalYear) where deletedAt=null — index one_live_budget_per_scope_and_year, which REPLACES municipality_1_fiscalYear_1 (drop it with scripts/migrate-barangay-finance.js --apply). status: draft|pending_approval|approved|rejected|revised.',
  },
  {
    name: 'Expense',
    key_fields: 'referenceNumber (EXP-YYYY-NNNNN), type, title, amount, program, budget, municipality, barangay, vendor, transactionDate, status (draft|pending|approved|returned|rejected|liquidated), approvedBy, returnedBy/At, returnReason, rejectedBy/At, rejectionReason, attachments[] (private, with documentType), chargedBudget, isLiquidated, liquidationId, deletedAt, deletedBy',
    notes: 'referenceNumber from atomic Counter. EXPENSE_TYPES: purchase_request|purchase_order|delivery_receipt|inspection_acceptance_report|sales_invoice|disbursement_voucher|official_receipt.',
  },
  {
    name: 'Liquidation',
    key_fields: 'referenceNumber (LIQ-YYYY-NNNNN), title, program, budget, municipality, barangay, expenses[], totalAmount, liquidatedAmount, variance, status, submittedBy, dueDate, documents[] (private attachments, required), rejectionReason, rejectedBy/At, returnReason, returnedBy/At, deletedAt, deletedBy',
    notes: 'Mongoose validator: liquidatedAmount ≤ totalAmount. status: draft|submitted|under_review|approved|rejected|returned.',
  },
  {
    name: 'Document',
    key_fields: 'title, category, fileName (storage public id), originalName, fileUrl (legacy public uploads only), storageType, resourceType, storageVersion, fileType, fileSize, municipality, barangay, program, uploadedBy, fiscalYear, tags[], isPublic, isArchived, version, previousVersions[], downloadCount, downloadHistory[], deletedAt, deletedBy',
    notes: 'category is FREE TEXT (maxlength 60), normalised on write — the listed categories are suggestions. New files are private (storageType cloudinary_private) and toJSON strips fileUrl; older public uploads are served by redirect. downloadHistory capped at 100 entries.',
  },
  {
    name: 'YouthMember',
    key_fields: 'firstName, lastName, birthDate, gender, municipality, barangay, educationalAttainment, occupation, isRegisteredVoter, programParticipations[], isActive, registeredBy, deletedAt',
    notes: 'age virtual (15-30 enforced on create). educationalAttainment is FREE TEXT, normalised on write. gender is FREE TEXT stored EXACTLY as typed and matched case-insensitively — deliberately NOT normalised, since flattening "LGBTQIA+" would repeat the problem free text was introduced to fix. Optional `user` ref links a self-registered youth login to the record.',
  },
  {
    name: 'Announcement',
    key_fields: 'title, content, type, municipality, author, authorRole, issuingOffice, isPublic, isPinned, publishedAt, expiresAt, eventDate, eventLocation',
    notes: 'type is FREE TEXT, normalised on write. Normalisation matters beyond grouping here: eventDate and eventLocation are revealed by type === "event", so a typed "Event" must canonicalise to the same string. Municipality-scoped or province-wide.',
  },
  {
    name: 'Notification',
    key_fields: 'recipient, type, title, message, relatedResource, relatedId, isRead, expiresAt',
    notes: '90-day TTL via pre-save hook. insertMany: use Notification.createWithExpiry() — bypasses pre-save.',
  },
  {
    name: 'AuditLog',
    key_fields: 'user, action, resource, resourceId, oldValues, newValues, details, ipAddress, municipality, status, errorMessage',
    notes: '7-year TTL. Required on all financial mutations + role changes + document ops. municipality must be the RECORD’s, not req.user’s — super_admin and provincial_admin have none of their own, so using req.user writes an empty value on exactly the cross-municipality actions that most need scoping.',
  },
  {
    name: 'Counter',
    key_fields: 'name (unique), seq',
    notes: 'Atomic reference number generation via findOneAndUpdate $inc. Keys: expense-YYYY, liquidation-YYYY.',
  },
];

const API_ENDPOINTS = [
  {
    group: 'Auth — /api/auth',
    routes: [
      { method: 'POST', path: '/register', auth: 'None', roles: '—', note: 'multipart: verificationDocuments (≤3) + documentTypes. registerValidation; SELF_ASSIGNABLE_ROLES only; barangay must belong to the municipality; taken seat → 409 (E11000 on seatKey also → 409)' },
      { method: 'POST', path: '/login', auth: 'None', roles: '—', note: 'loginLimiter 20/15min; loginValidation; sets httpOnly cookie' },
      { method: 'POST', path: '/refresh', auth: 'None', roles: '—', note: 'Validates refreshToken cookie; issues new access token' },
      { method: 'POST', path: '/logout', auth: 'protect', roles: 'Any', note: 'Clears cookie + DB refreshToken' },
      { method: 'GET', path: '/me', auth: 'protect', roles: 'Any', note: 'Returns current user' },
      { method: 'PUT', path: '/me', auth: 'protect', roles: 'Any', note: 'Update profile; avatar uploaded to Cloudinary skims/avatars' },
      { method: 'PUT', path: '/password', auth: 'protect', roles: 'Any', note: 'Change password (requires currentPassword)' },
      { method: 'GET', path: '/verify-email/:token', auth: 'None', roles: '—', note: 'Token from email; sets isEmailVerified=true; idempotent' },
      { method: 'POST', path: '/forgot-password', auth: 'None', roles: '—', note: 'emailLimiter 5/15min; no user-existence leak' },
      { method: 'PUT', path: '/reset-password/:token', auth: 'None', roles: '—', note: '' },
      { method: 'POST', path: '/resend-verification', auth: 'None', roles: '—', note: 'emailLimiter 5/15min' },
    ],
  },
  {
    group: 'Users — /api/users',
    routes: [
      { method: 'GET', path: '/', auth: 'protect', roles: 'super_admin', note: 'Excludes youth unless ?role=youth asks for them; MAX_LIMIT=100' },
      { method: 'GET', path: '/pending', auth: 'protect', roles: 'super_admin', note: 'Pending approvals; paginated; never lists youth' },
      { method: 'GET', path: '/email-changes', auth: 'protect', roles: 'super_admin', note: 'Accounts with an outstanding pendingEmail. Registered BEFORE /:id or the literal path is read as an id.' },
      { method: 'GET', path: '/:id', auth: 'protect', roles: 'Any', note: 'Deliberately NOT super_admin-only - it backs profile views. Municipality-scoped in the controller; sensitive fields stripped' },
      { method: 'GET', path: '/:id/verification-documents/:docId', auth: 'protect', roles: 'super_admin', note: 'Previews inline by default; ?download=1 downloads. Streamed from private storage; AuditLog VIEW / DOWNLOAD.' },
      { method: 'PUT', path: '/:id/approve', auth: 'protect', roles: 'super_admin', note: 'Atomic on the pending state; 400 while the applicant has no verification document; sends email' },
      { method: 'PUT', path: '/:id/reject', auth: 'protect', roles: 'super_admin', note: 'Records reason, rejectedBy/At and releases the seat; sends email' },
      { method: 'PUT', path: '/:id/role', auth: 'protect', roles: 'super_admin', note: 'ASSIGNABLE_ROLES hierarchy enforced behind the route guard. Refuses a youth account in both directions: granting youth creates a login with no registry record, revoking it orphans one.' },
      { method: 'PUT', path: '/:id/toggle-status', auth: 'protect', roles: 'super_admin', note: 'Toggles isActive. This is how staff access is revoked - there is no demotion role any more.' },
      { method: 'PUT', path: '/:id/email-change/approve', auth: 'protect', roles: 'super_admin', note: 'pendingEmail becomes email. Re-checks the address is still free. No re-verification: isEmailVerified is what the login gate reads, and on this deployment verification mail cannot reach an arbitrary inbox — requiring it would lock the owner out. AuditLog with old/new address.' },
      { method: 'PUT', path: '/:id/email-change/reject', auth: 'protect', roles: 'super_admin', note: 'Existing address stays active; reason stored and shown to the user; AuditLog + notification.' },
      { method: 'PUT', path: '/:id/barangay', auth: 'protect', roles: 'super_admin', note: 'Assigns or clears the barangay. Refuses one from outside the user own municipality. This is what makes barangay-level scope usable — nothing else ever set the field.' },
      { method: 'DELETE', path: '/:id', auth: 'protect', roles: 'super_admin', note: 'Soft-delete (deletedAt)' },
    ],
  },
  {
    group: 'Programs — /api/programs',
    routes: [
      { method: 'GET', path: '/stats', auth: 'protect', roles: 'Any', note: 'Municipality-scoped for non-admins' },
      { method: 'GET', path: '/barangay-summary', auth: 'protect', roles: 'Any', note: 'Programme counts and budgets per barangay, scoped like the list. Backs the municipal admin grouped view.' },
      { method: 'GET', path: '/', auth: 'protect', roles: 'Any', note: 'Scoped; ?barangay= (or "none" for municipality-wide) for unbound roles; sort=barangay|implementationDate; search also matches the barangay name. Pagination MAX_LIMIT=100. search is a case-insensitive SUBSTRING regex over title/description/location (escaped). It was $text, which matches whole indexed words only - "Lead" found nothing that "Leadership" found.' },
      { method: 'GET', path: '/:id', auth: 'protect', roles: 'Any', note: 'Municipality scope enforced for non-admins. Attachments omitted for youth. Lists, detail, stats and the dashboard first complete approved programmes whose implementation day has passed (also a daily cron, 00:05 Asia/Manila).' },
      { method: 'POST', path: '/', auth: 'protect', roles: 'EDITORS', note: 'multipart (attachments ≤10 + documentTypes). programValidation; ALLOWED_CREATE_FIELDS; municipality forced from user. 400 unless the fiscalYear (default: start year) has an APPROVED budget at the programme level that allocates to its category; budget ≤ that allocation.' },
      { method: 'PUT', path: '/:id', auth: 'protect', roles: 'EDITORS', note: 'ALLOWED_UPDATE_FIELDS whitelist (attachments no longer writable here); municipality scope. Category/budget/year/barangay changes re-check funding and are refused once approved.' },
      { method: 'POST', path: '/:id/attachments', auth: 'protect', roles: 'EDITORS', note: 'multipart; ≤20 per programme; write scope; AuditLog UPLOAD' },
      { method: 'GET', path: '/:id/attachments/:attachmentId', auth: 'protect', roles: 'STAFF', note: '?inline=1 to preview; read scope of the programme' },
      { method: 'DELETE', path: '/:id/attachments/:attachmentId', auth: 'protect', roles: 'EDITORS', note: 'Removes the stored file; AuditLog' },
      { method: 'PATCH', path: '/:id/status', auth: 'protect', roles: 'EDITORS', note: 'statusValidation; municipality scope' },
      { method: 'PATCH', path: '/:id/submit', auth: 'protect', roles: 'EDITORS', note: 'draft/rejected→submitted. approvalStatus is separate from status.' },
      { method: 'PATCH', path: '/:id/approve', auth: 'protect', roles: 'ADMINS', note: 'submitted→approved. Encumbers Budget.committedAmount when a budget is linked, so the same money cannot be promised twice. A programme with NO budget can still be approved.' },
      { method: 'PATCH', path: '/:id/reject', auth: 'protect', roles: 'ADMINS', note: 'requires a reason; returns to rejected, which can be resubmitted' },
      { method: 'GET', path: '/:id/participants', auth: 'protect', roles: 'EDITORS', note: 'Join requests for a programme' },
      { method: 'PATCH', path: '/:id/participants/:youthId', auth: 'protect', roles: 'EDITORS', note: 'Confirm or decline a join request. Only CONFIRMED participants count against targetParticipants, checked atomically at the moment a place is taken so two officers cannot both award the last slot. A declined request may be made again.' },
      { method: 'POST', path: '/:id/join', auth: 'protect', roles: 'youth', note: 'Request to join. Municipality-scoped by the controller.' },
      { method: 'DELETE', path: '/:id/join', auth: 'protect', roles: 'youth', note: 'Withdraw a pending request' },
      { method: 'POST', path: '/:id/milestones', auth: 'protect', roles: 'EDITORS', note: 'milestoneValidation; municipality scope' },
      { method: 'PUT', path: '/:id/milestones/:milestoneId', auth: 'protect', roles: 'EDITORS', note: 'ALLOWED_MILESTONE_FIELDS whitelist' },
      { method: 'DELETE', path: '/:id', auth: 'protect', roles: 'ADMINS', note: 'Soft-delete' },
    ],
  },
  {
    group: 'Budgets — /api/budgets',
    routes: [
      { method: 'GET', path: '/summary', auth: 'protect', roles: 'Any', note: 'Strict barangay scope for officers; pool and allocations never double-counted' },
      { method: 'GET', path: '/barangay-performance', auth: 'protect', roles: 'FINANCE_MONITORS', note: 'Per barangay: allocation, approved spending, pending, remaining, utilisation' },
      { method: 'GET', path: '/recycle-bin', auth: 'protect', roles: 'FINANCE_EDITORS', note: 'Deleted budgets, scoped like the list' },
      { method: 'GET', path: '/', auth: 'protect', roles: 'Any', note: 'Strict barangay scope; ?barangay= / ?level=municipal|barangay for unbound roles; MAX_LIMIT=100' },
      { method: 'GET', path: '/:id', auth: 'protect', roles: 'Any', note: 'Strict barangay scope enforced' },
      { method: 'GET', path: '/:id/breakdown', auth: 'protect', roles: 'Any', note: 'Read scope of the budget. Allocations by category with committed (approved programmes) and spent (approved/liquidated expenses charged to it); programmes funded; for a municipal budget, every barangay allocation.' },
      { method: 'GET', path: '/:id/proposal', auth: 'protect', roles: 'Any', note: 'Printable budget proposal PDF, inline; letterhead, allocations, signatories (preparer, chairperson, Municipal SK) from their accounts.' },
      { method: 'POST', path: '/', auth: 'protect', roles: 'FINANCE_EDITORS', note: 'budgetValidation; ALLOWED_CREATE_FIELDS; municipality forced from user; a treasurer\'s budget is forced to their barangay' },
      { method: 'PUT', path: '/:id', auth: 'protect', roles: 'FINANCE_EDITORS', note: 'Pipeline update recalculates remainingBalance atomically; AuditLog' },
      { method: 'PATCH', path: '/:id/submit', auth: 'protect', roles: 'FINANCE_EDITORS', note: 'draft→pending_approval; atomic conditional update; records submittedAt' },
      { method: 'PATCH', path: '/:id/approve', auth: 'protect', roles: 'BUDGET_APPROVERS', note: 'pending_approval→approved in a transaction; an allocation must fit what its municipal pool has left; AuditLog; email' },
      { method: 'PATCH', path: '/:id/reject', auth: 'protect', roles: 'BUDGET_APPROVERS', note: 'reason REQUIRED; rejectedBy/At; notes left untouched; AuditLog; email + in-app notification to the creator and the barangay chairperson' },
      { method: 'PATCH', path: '/:id/reopen', auth: 'protect', roles: 'FINANCE_EDITORS', note: 'approved/rejected→draft' },
      { method: 'DELETE', path: '/:id', auth: 'protect', roles: 'FINANCE_EDITORS', note: 'Recycle bin; refused for an approved budget' },
      { method: 'PATCH', path: '/:id/restore', auth: 'protect', roles: 'FINANCE_EDITORS', note: '409 if a live budget now holds the same barangay and year' },
      { method: 'DELETE', path: '/:id/permanent', auth: 'protect', roles: 'ADMINS', note: 'Only from the bin, and only while no expense, programme or liquidation references it' },
    ],
  },
  {
    group: 'Expenses — /api/expenses',
    routes: [
      { method: 'GET', path: '/summary', auth: 'protect', roles: 'REPORT_VIEWERS', note: 'Scoped for non-admins' },
      { method: 'GET', path: '/recycle-bin', auth: 'protect', roles: 'FINANCE_EDITORS', note: 'Deleted expenses, scoped like the list' },
      { method: 'GET', path: '/', auth: 'protect', roles: 'Any', note: 'Strict barangay scope (creator keeps legacy no-barangay records); MAX_LIMIT=100' },
      { method: 'GET', path: '/:id', auth: 'protect', roles: 'Any', note: 'Strict barangay scope enforced' },
      { method: 'GET', path: '/:id/attachments/:attachmentId', auth: 'protect', roles: 'Any in scope', note: 'Streams one proof file from private storage; ?inline=1 previews, otherwise downloads' },
      { method: 'POST', path: '/', auth: 'protect', roles: 'FINANCE_EDITORS', note: 'expenseValidation; private upload (max 10); proof REQUIRED unless saveAsDraft; budget must be approved, in scope and able to cover it; AuditLog' },
      { method: 'POST', path: '/:id/attachments', auth: 'protect', roles: 'FINANCE_EDITORS', note: 'Add proof to a draft, pending or returned expense' },
      { method: 'PUT', path: '/:id', auth: 'protect', roles: 'FINANCE_EDITORS', note: 'ALLOWED_UPDATE_FIELDS; strict barangay scope; AuditLog' },
      { method: 'PATCH', path: '/bulk-approve', auth: 'protect', roles: 'FINANCE_APPROVERS', note: 'Max 50; each item is its own transaction with the single-approve rules; per-item results' },
      { method: 'PATCH', path: '/:id/submit', auth: 'protect', roles: 'FINANCE_EDITORS', note: 'draft|returned→pending, atomic; proof required; AuditLog. A rejected expense is final.' },
      { method: 'PATCH', path: '/:id/approve', auth: 'protect', roles: 'FINANCE_APPROVERS', note: 'pending→approved in a transaction: proof required, self-approval blocked, deducted once with a conditional ceiling check; AuditLog; email' },
      { method: 'PATCH', path: '/:id/return', auth: 'protect', roles: 'FINANCE_APPROVERS', note: 'pending→returned for correction; remarks REQUIRED; nothing deducted' },
      { method: 'PATCH', path: '/:id/reject', auth: 'protect', roles: 'FINANCE_APPROVERS', note: 'pending→rejected; remarks REQUIRED; records rejectedBy/rejectedAt; AuditLog; notification + email to the author' },
      { method: 'PATCH', path: '/:id/reverse', auth: 'protect', roles: 'FINANCE_APPROVERS', note: 'approved→returned with the deduction refunded in the same transaction; reason REQUIRED; refused once liquidated' },
      { method: 'DELETE', path: '/:id', auth: 'protect', roles: 'FINANCE_EDITORS', note: 'Recycle bin; blocked if approved/liquidated' },
      { method: 'PATCH', path: '/:id/restore', auth: 'protect', roles: 'FINANCE_EDITORS', note: 'Returns in the status it was deleted in, attachments intact' },
      { method: 'DELETE', path: '/:id/permanent', auth: 'protect', roles: 'ADMINS', note: 'Only from the bin; refused while a liquidation names it; destroys its files' },
    ],
  },
  {
    group: 'Liquidations — /api/liquidations',
    routes: [
      { method: 'GET', path: '/recycle-bin', auth: 'protect', roles: 'FINANCE_EDITORS', note: 'Deleted reports, scoped like the list' },
      { method: 'GET', path: '/', auth: 'protect', roles: 'Any', note: 'Strict barangay scope; MAX_LIMIT=100' },
      { method: 'GET', path: '/:id', auth: 'protect', roles: 'Any', note: 'Strict barangay scope enforced' },
      { method: 'GET', path: '/:id/attachments/:attachmentId', auth: 'protect', roles: 'Any in scope', note: 'Streams one supporting document from private storage' },
      { method: 'POST', path: '/', auth: 'protect', roles: 'FINANCE_EDITORS', note: 'Private upload (max 20); supporting attachments REQUIRED; APPROVED expenses of the same barangay only, each on at most one live report; AuditLog' },
      { method: 'POST', path: '/:id/attachments', auth: 'protect', roles: 'FINANCE_EDITORS', note: 'Add documents to a draft or returned report' },
      { method: 'PATCH', path: '/:id/submit', auth: 'protect', roles: 'FINANCE_EDITORS', note: 'draft|returned→submitted; evidence required; AuditLog; email' },
      { method: 'PATCH', path: '/:id/approve', auth: 'protect', roles: 'FINANCE_APPROVERS', note: 'submitted→approved; the submitter cannot approve their own; AuditLog; email' },
      { method: 'PATCH', path: '/:id/return', auth: 'protect', roles: 'FINANCE_APPROVERS', note: 'submitted→returned for correction; remarks REQUIRED' },
      { method: 'PATCH', path: '/:id/reject', auth: 'protect', roles: 'FINANCE_APPROVERS', note: 'remarks REQUIRED; AuditLog; email' },
      { method: 'DELETE', path: '/:id', auth: 'protect', roles: 'FINANCE_EDITORS', note: 'Recycle bin; blocked while submitted or approved' },
      { method: 'PATCH', path: '/:id/restore', auth: 'protect', roles: 'FINANCE_EDITORS', note: '409 if another live report now covers one of its expenses' },
      { method: 'DELETE', path: '/:id/permanent', auth: 'protect', roles: 'ADMINS', note: 'Only from the bin; destroys its files' },
    ],
  },
  {
    group: 'Documents — /api/documents',
    routes: [
      { method: 'GET', path: '/stats', auth: 'protect', roles: 'Any', note: 'Count by category + 5 most recent. NOW SCOPED — it previously had no role check and counted the whole province for any authenticated caller.' },
      { method: 'GET', path: '/recycle-bin', auth: 'protect', roles: 'DOC_UPLOADERS', note: 'Deleted documents (deletedAt set), barangay-scoped like the active list, each with canRestore / canPermanentlyDelete. Registered BEFORE /:id or "recycle-bin" is read as an id.' },
      { method: 'GET', path: '/', auth: 'protect', roles: 'Any', note: 'Scoped; isArchived filter; MAX_LIMIT=100' },
      { method: 'GET', path: '/:id', auth: 'protect', roles: 'Any', note: 'Municipality scope via (doc.municipality?._id || doc.municipality)?.toString()' },
      { method: 'POST', path: '/', auth: 'protect', roles: 'DOC_UPLOADERS', note: 'Single file → PRIVATE Cloudinary skims/documents; barangay forced for officers; field whitelist; tags JSON.parse try-catch; AuditLog' },
      { method: 'PUT', path: '/:id', auth: 'protect', roles: 'DOC_EDITORS', note: 'Metadata update; municipality scope' },
      { method: 'PATCH', path: '/bulk-archive', auth: 'protect', roles: 'DOC_EDITORS', note: 'Max 50; municipality-scoped; AuditLog. Registered BEFORE /:id or the literal path is read as an id.' },
      { method: 'PATCH', path: '/:id/archive', auth: 'protect', roles: 'DOC_EDITORS', note: 'AuditLog' },
      { method: 'PATCH', path: '/:id/unarchive', auth: 'protect', roles: 'DOC_EDITORS', note: '' },
      { method: 'PATCH', path: '/:id/replace-file', auth: 'protect', roles: 'DOC_EDITORS', note: 'Creates previousVersions entry; increments version; Cloudinary re-upload' },
      { method: 'POST', path: '/:id/download', auth: 'optionalAuth', roles: 'Any', note: 'trackDownload — increments count, appends downloadHistory ($slice -100)' },
      { method: 'GET', path: '/:id/serve', auth: 'optionalAuth', roles: 'Any in scope', note: 'Streams the file after the scope check (private storage); legacy public files redirect. Non-public documents require auth.' },
      { method: 'GET', path: '/:id/versions/:version/serve', auth: 'optionalAuth', roles: 'Any in scope', note: 'Serve a previous version; same checks as /serve' },
      { method: 'DELETE', path: '/:id', auth: 'protect', roles: 'DOC_UPLOADERS', note: 'Moves to the recycle bin: officers their own uploads, DOC_EDITORS any of their barangay\'s. Records deletedBy and KEEPS the file. AuditLog.' },
      { method: 'PATCH', path: '/:id/restore', auth: 'protect', roles: 'DOC_UPLOADERS', note: 'Same rule as delete. Clears deletedAt; the file was never destroyed so the document returns intact. AuditLog RESTORE.' },
      { method: 'DELETE', path: '/:id/permanent', auth: 'protect', roles: 'ADMINS', note: 'Irreversible. Only for a document already in the recycle bin. Destroys the file and every previousVersions file, then removes the record. Audited BEFORE deletion — afterwards the audit entry is the only trace.' },
    ],
  },
  {
    group: 'Youth — /api/youth',
    routes: [
      { method: 'POST', path: '/import/preview', auth: 'protect', roles: 'YOUTH_REGISTRARS', note: 'Parses an .xlsx and reports per-row validity, in-file duplicates and members already registered. Writes NOTHING.' },
      { method: 'POST', path: '/import', auth: 'protect', roles: 'YOUTH_REGISTRARS', note: 'Re-parses and re-validates the FILE (never rows echoed back by the client), inserts the valid rows one at a time, forces the barangay from the account, and writes one IMPORT AuditLog entry with the counts.' },
      { method: 'GET', path: '/me', auth: 'protect', roles: 'youth', note: 'The signed-in youth own registry record' },
      { method: 'PUT', path: '/me', auth: 'protect', roles: 'youth', note: 'Contact details only. Name, birth date and municipality identify the record on an official roster and are not self-editable - a correction goes through SK staff.' },
      { method: 'GET', path: '/duplicate-check', auth: 'protect', roles: 'Any', note: 'Check by firstName+lastName+birthDate before register; ReDoS-safe escapeRegex' },
      { method: 'GET', path: '/', auth: 'protect', roles: 'Any', note: 'Scoped; search, gender, education, barangay, skEligible filters; MAX_LIMIT=100. Sorted firstName then lastName with en collation - the Name column renders "First Last", so a surname sort read as unordered.' },
      { method: 'GET', path: '/:id', auth: 'protect', roles: 'Any', note: 'Municipality scope enforced' },
      { method: 'POST', path: '/', auth: 'protect', roles: 'YOUTH_REGISTRARS', note: 'youthValidation; ALLOWED_CREATE_FIELDS; municipality forced from user; age 15-30 enforced' },
      { method: 'PUT', path: '/:id', auth: 'protect', roles: 'YOUTH_EDITORS', note: 'ALLOWED_UPDATE_FIELDS; municipality scope' },
      { method: 'DELETE', path: '/:id', auth: 'protect', roles: 'YOUTH_EDITORS', note: 'Soft-delete; municipality scope' },
    ],
  },
  {
    group: 'Announcements — /api/announcements',
    routes: [
      { method: 'GET', path: '/', auth: 'protect', roles: 'Any', note: 'Scoped + province-wide; type filter; pagination. Each item carries canEdit / canDelete computed by the server.' },
      { method: 'GET', path: '/:id', auth: 'protect', roles: 'Any', note: 'Municipality scope enforced; full content, issuingOffice, publishedAt' },
      { method: 'POST', path: '/', auth: 'protect', roles: 'EDITORS', note: 'municipality from user; authorRole and issuingOffice recorded from the author; AuditLog' },
      { method: 'PUT', path: '/:id', auth: 'protect', roles: 'EDITORS', note: 'Own announcements, or a strictly LOWER AUTHORITY_RANK within reach — 403 for DILG or a higher office' },
      { method: 'DELETE', path: '/:id', auth: 'protect', roles: 'ADMINS', note: 'Same ownership rule; AuditLog' },
    ],
  },
  {
    group: 'Monitoring — /api/monitoring',
    routes: [
      { method: 'GET', path: '/overview', auth: 'protect', roles: 'STAFF', note: 'Delayed programmes, upcoming deadlines (7 days), over-budget programmes: BARANGAY-scoped. The pending-liquidation panel is municipality-scoped — Liquidation has no barangay field, so two filters are built.' },
      { method: 'GET', path: '/municipalities', auth: 'protect', roles: 'STAFF', note: 'One row per municipality, scoped to the caller own for a scoped role. NOT barangay-scoped on purpose: each row is labelled with the municipality name, so a barangay figure under that heading would be a wrong number rather than a narrower one.' },
      { method: 'GET', path: '/compliance', auth: 'protect', roles: 'STAFF', note: 'Compliance score. Programme counts are barangay-scoped; the overdue-liquidation count is municipality-scoped.' },
      { method: 'GET', path: '/timeline', auth: 'protect', roles: 'STAFF', note: 'Programme timeline; barangay-scoped, and the barangay is populated on each row.' },
    ],
  },
  {
    group: 'Dashboard — /api/dashboard',
    routes: [
      { method: 'GET', path: '/', auth: 'protect', roles: 'STAFF', note: 'KPIs, recentPrograms, recentExpenses, programsByStatus, monthlyExpenses. TWO filters: programmes, expenses, documents and youth are barangay-scoped; budgets, liquidations and the user count are municipality-scoped. The user count was province-wide for every role until this round.' },
      { method: 'GET', path: '/municipality-comparison', auth: 'protect', roles: 'REPORT_VIEWERS', note: 'Cross-municipality by design and deliberately carries NO money - it is open to an SK Chairperson, so summing budgets here would hand each municipality figures to the next one staff.' },
    ],
  },
  {
    group: 'Reports — /api/reports',
    routes: [
      { method: 'GET', path: '/programs', auth: 'protect', roles: 'REPORT_VIEWERS', note: 'format=pdf|excel ONLY (JSON export removed); reportScope() — municipality AND barangay; REPORT_LIMIT=1000' },
      { method: 'GET', path: '/financial', auth: 'protect', roles: 'REPORT_VIEWERS', note: 'PDF + Excel; ₱ via formatPHP(). Expense lines are barangay-scoped while budgets and liquidations stay municipality-level — that is the real shape of SK funding, not a mismatch.' },
      { method: 'GET', path: '/youth', auth: 'protect', roles: 'REPORT_VIEWERS', note: 'PDF + Excel; barangay-scoped' },
      { method: 'GET', path: '/template/:name', auth: 'protect', roles: 'REPORT_VIEWERS', note: 'Blank templates: abyip, cbydp, sk-accomplishment, coa-liquidation, youth-roster. The roster one is the import format, round-tripped through the parser by test.' },
    ],
  },
  {
    group: 'Analytics — /api/analytics',
    routes: [
      { method: 'GET', path: '/fund-utilization', auth: 'protect', roles: 'REPORT_VIEWERS', note: 'Monthly expense aggregation by year; scopeAnalytics() — municipality AND barangay' },
      { method: 'GET', path: '/program-success', auth: 'protect', roles: 'REPORT_VIEWERS', note: 'Success rate by category; avgCompletionRate; barangay-scoped' },
      { method: 'GET', path: '/youth-engagement', auth: 'protect', roles: 'REPORT_VIEWERS', note: 'byGender, byEducation, byMunicipality AND byBarangay breakdowns. The barangay split is the comparison a scoped account can act on — its municipality chart is a single bar labelled with its own name.' },
    ],
  },
  {
    group: 'Notifications — /api/notifications',
    routes: [
      { method: 'GET', path: '/', auth: 'protect', roles: 'Any', note: 'Own notifications only; MAX_LIMIT=100' },
      { method: 'PATCH', path: '/:id/read', auth: 'protect', roles: 'Any', note: 'Ownership enforced via findOneAndUpdate({_id, recipient})' },
      { method: 'PATCH', path: '/read-all', auth: 'protect', roles: 'Any', note: 'Marks all as read for current user' },
      { method: 'DELETE', path: '/:id', auth: 'protect', roles: 'Any', note: 'Ownership enforced via findOne({_id, recipient})' },
    ],
  },
  {
    group: 'Public — /api/public (no auth)',
    routes: [
      { method: 'GET', path: '/programs', auth: 'None', roles: '—', note: 'isPublic=true, not-deleted; MAX_LIMIT=100' },
      { method: 'GET', path: '/announcements', auth: 'None', roles: '—', note: 'isPublic=true; MAX_LIMIT=100' },
      { method: 'GET', path: '/budget', auth: 'None', roles: '—', note: 'Aggregated budget summary per municipality' },
      { method: 'GET', path: '/documents', auth: 'None', roles: '—', note: 'isPublic=true, not-archived, not-deleted; fileUrl stripped from response' },
      { method: 'GET', path: '/documents/:id/download', auth: 'None', roles: '—', note: 'isPublic check; streams file or redirects to Cloudinary; 302/404' },
      { method: 'GET', path: '/municipalities', auth: 'None', roles: '—', note: 'All 4 municipalities' },
      { method: 'GET', path: '/stats', auth: 'None', roles: '—', note: 'Aggregate counts: programs, youth, documents, municipalities' },
    ],
  },
  {
    group: 'Other',
    routes: [
      { method: 'GET', path: '/api/municipalities', auth: 'None', roles: '—', note: 'All municipalities with barangay counts' },
      { method: 'GET', path: '/api/municipalities/barangays', auth: 'None', roles: '—', note: 'EVERY barangay in the province, each populated with its municipality. Declared BEFORE /:id - further down the file "barangays" would be read as a municipality id and 404. Backs the province-wide barangay filter.' },
      { method: 'GET', path: '/api/municipalities/:id/barangays', auth: 'None', roles: '—', note: 'Barangays for one municipality — backs the register form. ?role=sk_chairperson|sk_treasurer|sk_secretary adds seatStatus vacant | pending | filled per barangay.' },
      { method: 'GET', path: '/api/audit-logs', auth: 'protect', roles: 'super_admin', note: 'Paginated; municipality scoped; MAX_LIMIT=100' },
      { method: 'GET', path: '/api/health', auth: 'None', roles: '—', note: 'Returns status:ok, uptime, timestamp. NODE_ENV intentionally excluded.' },
    ],
  },
];

const FRONTEND_ROUTES = [
  { path: '/portal', roles: 'Everyone — NO login required', note: 'Transparency portal: programs, budget, documents, announcements. When signed in, the header button resolves per role (a youth gets "My pages", not "Dashboard", which they cannot open). Reachable from the youth nav as "Transparency".' },
  { path: '/login', roles: 'Unauthenticated only', note: 'Redirects to /dashboard if logged in. Reads ?reason param from 401 interceptor.' },
  { path: '/register', roles: 'Unauthenticated only', note: '' },
  { path: '/forgot-password', roles: 'Unauthenticated only', note: '' },
  { path: '/reset-password/:token', roles: 'Unauthenticated only', note: '' },
  { path: '/verify-email/:token', roles: 'Anyone', note: 'No auth required — works from email link' },
  { path: '/dashboard', roles: 'STAFF', note: 'Non-staff roles are redirected to their own home' },
  { path: '/programs', roles: 'STAFF', note: '' },
  { path: '/programs/new', roles: 'PROGRAM_EDITORS', note: '' },
  { path: '/programs/:id', roles: 'STAFF', note: '' },
  { path: '/programs/:id/edit', roles: 'PROGRAM_EDITORS', note: '' },
  { path: '/budgets', roles: 'STAFF', note: '' },
  { path: '/expenses', roles: 'STAFF', note: '' },
  { path: '/liquidations', roles: 'STAFF', note: '' },
  { path: '/finance/barangays', roles: 'FINANCE_MONITORS', note: 'Per-barangay allocation, spending and remaining balance' },
  { path: '/documents', roles: 'STAFF', note: '' },
  { path: '/youth', roles: 'STAFF', note: '' },
  { path: '/reports', roles: 'REPORT_VIEWERS', note: 'Includes sk_secretary and dilg_representative' },
  { path: '/analytics', roles: 'REPORT_VIEWERS', note: '' },
  { path: '/monitoring', roles: 'STAFF', note: '' },
  { path: '/announcements', roles: 'STAFF', note: 'Everyone reads the full announcement; Edit/Delete appear only where the server says canEdit / canDelete' },
  { path: '/users', roles: 'super_admin', note: 'User management + pending approvals. The sidebar entry is hidden for the other admin tiers, but the route guard AND the API are what enforce it.' },
  { path: '/profile', roles: 'Any authenticated', note: 'Edit name, avatar, contact; change password' },
  { path: '/notifications', roles: 'Any authenticated', note: '' },
  { path: '/audit-logs', roles: 'super_admin', note: '' },
  { path: '/my/programs', roles: 'youth', note: 'Youth shell (YouthLayout, not the staff sidebar): their programmes and join requests' },
  { path: '/my/profile', roles: 'youth', note: 'Their own registry record — contact details only' },
  { path: '/ref', roles: 'Any authenticated', note: 'This page — no nav link, manual URL only' },
];

const PERMISSIONS_TABLE = [
  { module: 'Dashboard', access: 'STAFF' },
  { module: 'Programs — View', access: 'STAFF' },
  { module: 'Programs — Create/Edit/Status/Milestones', access: 'EDITORS (ADMINS + sk_chairperson + sk_secretary)' },
  { module: 'Programs — Delete', access: 'ADMINS' },
  { module: 'Budgets — View', access: 'STAFF' },
  { module: 'Budgets — Create/Update', access: 'FINANCE_EDITORS (chairperson excluded)' },
  { module: 'Budgets — Submit', access: 'FINANCE_EDITORS' },
  { module: 'Budgets — Approve/Reject', access: 'BUDGET_APPROVERS (ADMINS)' },
  { module: 'Budgets — Recycle bin / restore', access: 'FINANCE_EDITORS (own barangay)' },
  { module: 'Budgets — Permanent delete', access: 'ADMINS (unreferenced only)' },
  { module: 'Barangay financial performance', access: 'FINANCE_MONITORS (ADMINS + dilg_representative)' },
  { module: 'Expenses — View', access: 'STAFF' },
  { module: 'Expenses — Create', access: 'FINANCE_EDITORS (chairperson excluded)' },
  { module: 'Expenses — Update', access: 'FINANCE_EDITORS' },
  { module: 'Expenses — Approve/Return/Reject/Reverse', access: 'FINANCE_APPROVERS = ADMINS (proof required; self-approval blocked)' },
  { module: 'Expenses — Recycle bin / restore', access: 'FINANCE_EDITORS (blocked if approved/liquidated)' },
  { module: 'Expenses — Permanent delete', access: 'ADMINS' },
  { module: 'Liquidations — View', access: 'STAFF' },
  { module: 'Liquidations — Create/Submit', access: 'FINANCE_EDITORS (chairperson excluded)' },
  { module: 'Liquidations — Approve/Return/Reject', access: 'FINANCE_APPROVERS (attachments required)' },
  { module: 'Liquidations — Recycle bin / restore', access: 'FINANCE_EDITORS' },
  { module: 'Liquidations — Permanent delete', access: 'ADMINS' },
  { module: 'Documents — View', access: 'STAFF' },
  { module: 'Documents — Upload', access: 'DOC_UPLOADERS (all SK roles except dilg)' },
  { module: 'Documents — Edit metadata', access: 'DOC_EDITORS (ADMINS + sk_chairperson + sk_secretary)' },
  { module: 'Documents — Archive/Unarchive', access: 'DOC_EDITORS' },
  { module: 'Documents — Recycle bin / restore', access: 'DOC_UPLOADERS (own uploads) · DOC_EDITORS (their barangay)' },
  { module: 'Documents — Permanent delete', access: 'ADMINS' },
  { module: 'Youth — View', access: 'STAFF' },
  { module: 'Youth — Register', access: 'YOUTH_REGISTRARS (ADMINS + sk_chairperson)' },
  { module: 'Youth — Edit/Delete', access: 'YOUTH_EDITORS (ADMINS + sk_chairperson + sk_secretary)' },
  { module: 'Reports & Analytics', access: 'REPORT_VIEWERS (viewing only — no approval rights come with it)' },
  { module: 'Monitoring', access: 'STAFF' },
  { module: 'Announcements — View', access: 'STAFF' },
  { module: 'Announcements — Create', access: 'EDITORS' },
  { module: 'Announcements — Edit', access: 'EDITORS — own, or a strictly lower authority within reach' },
  { module: 'Announcements — Delete', access: 'ADMINS — same ownership rule' },
  { module: 'User Management / Approvals', access: 'super_admin only' },
  { module: 'User Role Assignment', access: 'super_admin only' },
  { module: 'User Delete', access: 'super_admin only' },
  { module: 'Audit Logs', access: 'super_admin only' },
  { module: 'Public Portal', access: 'Everyone — no login required' },
  { module: 'Youth — own record + join requests', access: 'youth (deny-by-default allowlist)' },
];

/*
 * YOUTH ACCESS IS DENY-BY-DEFAULT.
 *
 * middleware/auth.js refuses the `youth` role everything except an explicit YOUTH_ALLOWED list.
 * This exists because most of the API is guarded by authorize() whitelists that a new role fails
 * automatically — but a large set of READ routes carry only `protect`: budgets, expenses,
 * liquidations, documents, /users/:id, dashboard and the youth registry itself. Adding the role
 * without closing those would have handed every youth account the municipality's financial
 * records and every other member's address and contact number, many of them minors.
 *
 * A route added later is denied to youth until someone lists it. If a youth feature 403s
 * unexpectedly, the allowlist is the first place to look — not a missing authorize().
 */
const YOUTH_ALLOWLIST = [
  'GET/PUT /api/auth/me (email is NOT accepted here), PUT /api/auth/password, POST/DELETE /api/auth/me/email-change, POST /api/auth/logout',
  'GET/PUT /api/youth/me — their own registry record',
  'GET /api/programs and /api/programs/:id — municipality-scoped by the controller',
  'POST/DELETE /api/programs/:id/join',
  'GET /api/announcements (published to the public anyway)',
  'GET /api/notifications, PUT read/read-all, DELETE /api/notifications/:id',
];

const TEST_ACCOUNTS = [
  { role: 'super_admin', email: 'superadmin@skims.gov.ph', password: 'Admin@123', municipality: '—' },
  { role: 'provincial_admin', email: 'provincial@skims.gov.ph', password: 'Admin@123', municipality: '—' },
  { role: 'municipal_admin', email: 'municipal@boac.gov.ph', password: 'Admin@123', municipality: 'Boac' },
  { role: 'sk_chairperson', email: 'juan@boac.gov.ph', password: 'Admin@123', municipality: 'Boac · Agot' },
  { role: 'sk_treasurer', email: 'maria@boac.gov.ph', password: 'Admin@123', municipality: 'Boac · Agot' },
  { role: 'sk_secretary', email: 'liza@boac.gov.ph', password: 'Admin@123', municipality: 'Boac · Agot' },
  { role: 'sk_chairperson', email: 'ramon@boac.gov.ph', password: 'Admin@123', municipality: 'Boac · Maligaya' },
  { role: 'sk_secretary', email: 'ana@gasan.gov.ph', password: 'Admin@123', municipality: 'Gasan' },
  { role: 'sk_chairperson', email: 'pedro@stac.gov.ph', password: 'Admin@123', municipality: 'Santa Cruz' },
  { role: 'dilg_representative', email: 'dilg@marinduque.gov.ph', password: 'Admin@123', municipality: '—' },
];

const KNOWN_GAPS = [
  { severity: 'High', item: 'No MFA (multi-factor authentication)' },
  { severity: 'Medium', item: 'Access token (15-min) cannot be revoked mid-life; the 30-day refresh token is DB-backed and revoked on logout, so a compromised access token is valid for at most 15 minutes.' },
  { severity: 'Medium', item: 'express-validator covers auth, programs, budgets, expenses, liquidations, documents, notifications and youth routes; a few remaining handlers rely on Mongoose validators plus the field whitelist alone.' },
  { severity: 'Info', item: 'Only super_admin can approve new accounts. If that account is unavailable, registrations stall — an operational consequence of narrowing user management, not a defect.' },
  { severity: 'Info', item: 'dilg_representative reads every municipality and writes in none. Its former budget/expense/liquidation approval rights were removed deliberately; restoring them is one line in FINANCE_APPROVERS and BUDGET_APPROVERS.' },
  { severity: 'Info', item: 'Allocation limits are enforced at expense creation (per-program and per-category caps block overspend); cross-budget aggregate reporting is still display-only.' },
  { severity: 'Medium', item: 'Program.budget is a Number field, not a FK ref to Budget model — programmatic budget linkage is via budgetRef but budget figure is a separate number.' },
  { severity: 'Info', item: 'Cloudinary credentials in .env — rotate at cloudinary.com if .env was ever committed to git (CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET).' },
];

const CRON_JOBS = [
  { schedule: '0 8 * * *', description: 'Daily 08:00 — sendDeadlineReminders() — notifies SK officials of programs due within 7 days' },
  { schedule: '0 */6 * * *', description: 'Every 6 hours — checkComplianceAlerts() — generates in-app notifications for overdue programs and pending liquidations' },
];

const SECURITY_MEASURES = [
  'httpOnly JWT cookie (+ Bearer header fallback for API clients)',
  'Refresh token stored in DB; cleared on logout',
  'Password: bcrypt rounds=12; complexity: uppercase + number + special char required',
  'protect middleware: re-checks isEmailVerified + isActive + isApproved on every request',
  'Rate limiting: general API 300/10min per IP, login 20/15min, email endpoints 5/15min',
  'Helmet with explicit CSP (directives set in server.js)',
  'express-mongo-sanitize (NoSQL injection prevention)',
  'HPP (HTTP Parameter Pollution prevention)',
  'All create/update handlers use ALLOWED_FIELDS whitelist (mass assignment prevention)',
  'All approval flows: atomic findOneAndUpdate({_id, status:expected}) — race condition prevention',
  'Municipality scoping: all non-admin list/create/update/delete ops scoped to own municipality',
  'Municipality reach is TWO lists: CROSS_MUNICIPALITY_READ (adds dilg_representative) and CROSS_MUNICIPALITY_WRITE. Anything that mutates must check the WRITE list — a write handler on the read list is a cross-municipality write.',
  'Fail closed: a user with no municipality resolves to { $in: [] }, never an omitted filter. An undefined value is dropped by Mongoose, which would turn a missing field into a full read.',
  'Viewing reports and approving money are separate constants (REPORT_VIEWERS vs FINANCE_APPROVERS / BUDGET_APPROVERS) — widening report access can no longer grant financial authority as a side effect.',
  'Blank form values are handled by schema, not by guesswork (utils/writeFields.js): blank on an optional path unsets, blank on a REQUIRED path is ignored so the stored value stands.',
  'CastError no longer masks bad input: an uncastable body field returns 400 naming the field; only an uncastable :id returns 404.',
  'Registration rejects an unusable role with 400 rather than silently downgrading it — the downgrade path handed registrants a different kind of account with no message.',
  'User.role is required with no default; account administration (list, approve, reject, role, toggle-status, audit logs) is super_admin only, enforced at the route.',
  'Self-approval blocked on expenses (createdBy !== approver)',
  'Role assignment hierarchy: ASSIGNABLE_ROLES map prevents privilege escalation',
  'Self-assignable roles on register: sk_chairperson, sk_treasurer, sk_secretary, municipal_admin, dilg + youth; anything else is rejected',
  'One account per barangay office: unique sparse index on User.seatKey, so concurrent applications cannot both take a seat; a pending application holds it',
  'Identity before access: non-youth applicants upload a government ID, KK ID or proof of residency, stored privately; approval is refused without one, and every preview/download is audited',
  'Barangay isolation is enforced in the query and on every per-record read and write (utils/scope.js), not by hiding UI; finance is strict',
  'Money moves only on approval, once: expense approval runs in a transaction with a conditional ceiling check, and an allocation approval re-checks its pool under a write-conflict guard',
  'ReDoS protection: escapeRegex() on all $regex search inputs',
  'HTML injection prevention in emails: esc() escapes user-controlled values in HTML templates',
  'Duplicate key error: field name only, no conflicting value echoed (prevents email enumeration)',
  'JSON.parse wrapped in try-catch (document tags field)',
  'MAX_LIMIT = 100 cap on all paginated endpoints (prevents DoS via ?limit=999999)',
  'AuditLog: all financial mutations, role changes, document operations',
  'AuditLog TTL: 7 years (Philippine government archive standard)',
  'Notification TTL: 90 days',
  '/api/health: no environment info leaked',
  'MIME type + extension validation on file uploads (must match)',
  'File serving: new documents, attachments and verification files use Cloudinary type "authenticated" — no public URL; the server fetches with a signed URL after the scope check and streams with Cache-Control: private, no-store',
];

// ─── COMPONENT ───────────────────────────────────────────────────────────────

const Section = ({ title, children }) => (
  <div className="mb-12">
    <h2 className="text-base font-bold text-navy-900 dark:text-navy-100 uppercase tracking-wider border-b border-navy-200 dark:border-navy-700 pb-2 mb-4">{title}</h2>
    {children}
  </div>
);

const Table = ({ headers, rows }) => (
  <div className="overflow-x-auto rounded-xl border border-gray-200 dark:border-gray-700">
    <table className="w-full text-xs">
      <thead className="bg-gray-50 dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700">
        <tr>
          {headers.map((h) => (
            <th key={h} className="text-left px-3 py-2.5 font-semibold text-gray-600 dark:text-gray-300 whitespace-nowrap">{h}</th>
          ))}
        </tr>
      </thead>
      <tbody className="divide-y divide-gray-100 dark:divide-gray-700 bg-white dark:bg-gray-900">
        {rows}
      </tbody>
    </table>
  </div>
);

const Pill = ({ text, color = 'gray' }) => {
  const c = {
    gray: 'bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-300',
    navy: 'bg-navy-100 text-navy-800 dark:bg-navy-900 dark:text-navy-200',
    green: 'bg-green-100 text-green-700',
    red: 'bg-red-100 text-red-700',
    yellow: 'bg-yellow-100 text-yellow-800',
    orange: 'bg-orange-100 text-orange-700',
  };
  return <span className={`inline-block px-1.5 py-0.5 rounded text-xs font-medium ${c[color]}`}>{text}</span>;
};

// ─── DATA FLOW DIAGRAM (DFD) ───────────────────────────────────────────────────
// Structured-analysis notation: external entities, processes, data stores, data flows.
// Theme-aware SVG colors are driven by the scoped <style> block in <SystemDFD/>
// (the app uses Tailwind darkMode:'class', so `.dark .dfd-*` overrides apply).

// External entity — square-cornered rectangle (source/sink of data)
const E = ({ x, y, w = 150, h = 50, lines }) => (
  <g>
    <rect x={x} y={y} width={w} height={h} className="dfd-entity" strokeWidth="1.5" />
    {lines.map((l, i) => (
      <text key={i} x={x + w / 2} y={y + h / 2 + 4 - (lines.length - 1) * 6 + i * 12}
        fontSize="11" textAnchor="middle" className="dfd-entity-t">{l}</text>
    ))}
  </g>
);

// Process — numbered rounded rectangle (Gane–Sarson) that transforms data
const P = ({ x, y, w = 224, h = 60, num, lines }) => (
  <g>
    <rect x={x} y={y} width={w} height={h} rx="10" className="dfd-proc" strokeWidth="1.5" />
    <line x1={x} y1={y + 20} x2={x + w} y2={y + 20} className="dfd-proc-line" strokeWidth="1.1" />
    <text x={x + 10} y={y + 14} fontSize="10" className="dfd-proc-num">{num}</text>
    {lines.map((l, i) => (
      <text key={i} x={x + w / 2} y={y + 38 + i * 12 - (lines.length - 1) * 6}
        fontSize="11" textAnchor="middle" className="dfd-proc-t">{l}</text>
    ))}
  </g>
);

// Data store — open-ended rectangle with an id compartment
const S = ({ x, y, w = 182, h = 36, id, label }) => (
  <g>
    <rect x={x} y={y} width="30" height={h} className="dfd-store" strokeWidth="1.4" />
    <line x1={x + 30} y1={y} x2={x + w} y2={y} className="dfd-store-line" strokeWidth="1.4" />
    <line x1={x + 30} y1={y + h} x2={x + w} y2={y + h} className="dfd-store-line" strokeWidth="1.4" />
    <text x={x + 15} y={y + h / 2 + 4} fontSize="10" textAnchor="middle" className="dfd-store-id">{id}</text>
    <text x={x + 38} y={y + h / 2 + 4} fontSize="10.5" className="dfd-store-t">{label}</text>
  </g>
);

// Data flow — arrow (optionally double-headed / dashed for read-only)
const Arr = ({ d, both, dashed }) => (
  <path d={d} className="dfd-flow" strokeWidth="1.4" fill="none"
    strokeDasharray={dashed ? '4 3' : undefined}
    markerEnd="url(#dfd-ah)" markerStart={both ? 'url(#dfd-ah)' : undefined} />
);

// Flow label with a small background chip for legibility over crossing lines
const Lbl = ({ x, y, anchor = 'middle', lines }) => {
  const w = Math.max(...lines.map((l) => l.length)) * 4.5 + 8;
  const bx = anchor === 'middle' ? x - w / 2 : anchor === 'end' ? x - w : x;
  return (
    <g>
      <rect x={bx} y={y - 9} width={w} height={lines.length * 11 + 2} rx="2" className="dfd-lbl-bg" opacity="0.92" />
      {lines.map((l, i) => (
        <text key={i} x={x} y={y + 2 + i * 11} fontSize="8.5" textAnchor={anchor} className="dfd-lbl-t">{l}</text>
      ))}
    </g>
  );
};

const DFD_STYLE = `
  .dfd-svg text { font-family: inherit; }
  .dfd-entity { fill:#eef2f7; stroke:#5b7995; }
  .dark .dfd-entity { fill:#243b53; stroke:#829ab1; }
  .dfd-entity-t { fill:#243b53; font-weight:600; }
  .dark .dfd-entity-t { fill:#dbe5f0; }
  .dfd-proc { fill:#ffffff; stroke:#334e68; }
  .dark .dfd-proc { fill:#16283b; stroke:#7f9cb8; }
  .dfd-proc-line { stroke:#cbd8e6; }
  .dark .dfd-proc-line { stroke:#3a536b; }
  .dfd-proc-num { fill:#486581; font-weight:700; }
  .dark .dfd-proc-num { fill:#9fb3c8; }
  .dfd-proc-t { fill:#1e3a5f; font-weight:600; }
  .dark .dfd-proc-t { fill:#e7eef6; }
  .dfd-store { fill:#eaf7f1; stroke:#0f9d6b; }
  .dark .dfd-store { fill:#08312a; stroke:#12b886; }
  .dfd-store-line { stroke:#0f9d6b; }
  .dark .dfd-store-line { stroke:#12b886; }
  .dfd-store-id { fill:#08795a; font-weight:700; }
  .dark .dfd-store-id { fill:#5eead4; }
  .dfd-store-t { fill:#0b6b4f; font-weight:600; }
  .dark .dfd-store-t { fill:#99f6e0; }
  .dfd-flow { stroke:#8aa0b4; }
  .dark .dfd-flow { stroke:#64748b; }
  .dfd-arrow { fill:#8aa0b4; }
  .dark .dfd-arrow { fill:#64748b; }
  .dfd-lbl-bg { fill:#ffffff; }
  .dark .dfd-lbl-bg { fill:#1f2937; }
  .dfd-lbl-t { fill:#5b6b7b; }
  .dark .dfd-lbl-t { fill:#9aa8b6; }
`;

// Textual flow index — guarantees completeness independent of arrow density
const DFD_PROCESSES = [
  { id: '1.0', name: 'Authenticate & Manage Users', entities: 'SK Official, Administrator', stores: 'D1 Users, D10 Audit Logs', out: 'Email (verification/approval)' },
  { id: '2.0', name: 'Manage Programs', entities: 'SK Official (EDITORS)', stores: 'D2 Programs', out: '—' },
  { id: '3.0', name: 'Manage Budgets & Expenses', entities: 'SK Official (FINANCE), DILG (approve)', stores: 'D3 Budgets, D4 Expenses, D10 Audit Logs', out: 'Email (approval)' },
  { id: '4.0', name: 'Process Liquidations', entities: 'SK Official (FINANCE), DILG (approve)', stores: 'D4 Expenses (read), D5 Liquidations, D10 Audit Logs', out: 'Email (approve/reject)' },
  { id: '5.0', name: 'Manage Documents', entities: 'SK Official (DOC), Public (download)', stores: 'D6 Documents, D10 Audit Logs', out: 'Cloudinary (files)' },
  { id: '6.0', name: 'Register Youth Members', entities: 'SK Official (YOUTH)', stores: 'D7 Youth Members, D10 Audit Logs', out: '—' },
  { id: '7.0', name: 'Generate Reports & Analytics', entities: 'Administrator, DILG', stores: 'reads D2, D3, D4, D5, D7', out: 'PDF / Excel' },
  { id: '8.0', name: 'Serve Public Portal & Notifications', entities: 'Public Citizen', stores: 'reads D2, D3, D6, D8 · writes D9 Notifications', out: 'Email (deadline/compliance alerts)' },
];

const DFD_STORES = [
  'D1 Users', 'D2 Programs', 'D3 Budgets', 'D4 Expenses', 'D5 Liquidations',
  'D6 Documents', 'D7 Youth Members', 'D8 Announcements', 'D9 Notifications', 'D10 Audit Logs',
];

const DFD_ENTITIES = [
  { name: 'SK Officials', note: 'Chairperson, Treasurer, Secretary of one barangay — data entry & requests' },
  { name: 'Administrators', note: 'Super / Provincial / Municipal — approvals, roles, monitoring' },
  { name: 'DILG Representative', note: 'Province-wide oversight: reads reports and barangay finances, approves nothing' },
  { name: 'Public Citizens', note: 'Read-only transparency portal — programs, budget, documents' },
  { name: 'Email / SMTP Service', note: 'External sink — verification, approval, reset & alert emails' },
];

const SystemDFD = () => (
  <div className="space-y-6">
    <style>{DFD_STYLE}</style>

    {/* Shared arrowhead marker (global id, referenced by both diagrams) */}
    <svg width="0" height="0" className="absolute" aria-hidden="true">
      <defs>
        <marker id="dfd-ah" markerWidth="9" markerHeight="9" refX="7" refY="3" orient="auto" markerUnits="userSpaceOnUse">
          <path d="M0,0 L7,3 L0,6 Z" className="dfd-arrow" />
        </marker>
      </defs>
    </svg>

    {/* Notation legend */}
    <div className="flex flex-wrap items-center gap-4 text-[11px] text-gray-500 dark:text-gray-400 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl px-4 py-3">
      <span className="font-semibold text-gray-600 dark:text-gray-300">Notation:</span>
      <span className="flex items-center gap-1.5"><span className="inline-block w-5 h-3.5 border-[1.5px] border-navy-500 bg-navy-50 dark:bg-navy-900/50 dark:border-navy-400"></span>External Entity</span>
      <span className="flex items-center gap-1.5"><span className="inline-block w-5 h-3.5 rounded-md border-[1.5px] border-navy-700 bg-white dark:bg-navy-900 dark:border-navy-300"></span>Process</span>
      <span className="flex items-center gap-1.5"><span className="inline-block w-5 h-3.5 border-y-[1.5px] border-l-[1.5px] border-emerald-500 bg-emerald-50 dark:bg-emerald-900/30"></span>Data Store</span>
      <span className="flex items-center gap-1.5"><span className="text-gray-400 text-sm leading-none">→</span>Data Flow</span>
      <span className="flex items-center gap-1.5"><span className="text-gray-400 text-sm leading-none tracking-tighter">--→</span>Read-only Flow</span>
    </div>

    {/* ── Level 0: Context Diagram ── */}
    <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-4">
      <p className="text-xs font-bold text-gray-700 dark:text-gray-200 mb-1">Level 0 — Context Diagram</p>
      <p className="text-[11px] text-gray-400 dark:text-gray-500 mb-3">The whole system as a single process (0) with its external entities and top-level data flows.</p>
      <div className="overflow-x-auto">
        <svg viewBox="0 0 820 560" width="100%" style={{ minWidth: 620, maxWidth: 820 }} className="dfd-svg mx-auto">
          {/* Entities */}
          <E x={30} y={250} w={150} h={60} lines={['SK Officials']} />
          <E x={640} y={250} w={150} h={60} lines={['Public', 'Citizens']} />
          <E x={335} y={38} w={150} h={56} lines={['Administrators']} />
          <E x={335} y={468} w={150} h={56} lines={['DILG', 'Representative']} />
          <E x={40} y={452} w={150} h={56} lines={['Email / SMTP', 'Service']} />
          {/* Central process */}
          <P x={310} y={232} w={200} h={96} num="0" lines={['SKIMS', 'Integrated', 'Management System']} />

          {/* SK Officials ↔ system */}
          <Arr d="M180,268 L306,268" />
          <Lbl x={244} y={260} lines={['login · program / finance', '/ youth data · documents']} />
          <Arr d="M306,300 L182,300" />
          <Lbl x={245} y={312} lines={['dashboards · reports · alerts']} />

          {/* Public ↔ system */}
          <Arr d="M640,268 L514,268" />
          <Lbl x={576} y={260} lines={['public info request']} />
          <Arr d="M514,300 L638,300" />
          <Lbl x={576} y={312} lines={['public programs · budget', '· documents']} />

          {/* Administrators ↔ system */}
          <Arr d="M388,94 L388,230" />
          <Lbl x={382} y={150} anchor="end" lines={['approvals ·', 'user & role mgmt']} />
          <Arr d="M432,230 L432,94" />
          <Lbl x={438} y={150} anchor="start" lines={['pending reqs ·', 'audit logs']} />

          {/* DILG ↔ system */}
          <Arr d="M388,466 L388,330" />
          <Lbl x={382} y={402} anchor="end" lines={['budget / liq.', 'approvals']} />
          <Arr d="M432,330 L432,466" />
          <Lbl x={438} y={402} anchor="start" lines={['financial &', 'monitoring reports']} />

          {/* system → Email */}
          <Arr d="M312,318 L190,452" />
          <Lbl x={252} y={392} lines={['verification /', 'notification emails']} />
        </svg>
      </div>
    </div>

    {/* ── Level 1 DFD ── */}
    <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-4">
      <p className="text-xs font-bold text-gray-700 dark:text-gray-200 mb-1">Level 1 — Decomposition</p>
      <p className="text-[11px] text-gray-400 dark:text-gray-500 mb-3">Major processes (center), external entities (left), and data stores (right). Dashed arrows are read-only flows.</p>
      <div className="overflow-x-auto">
        <svg viewBox="0 0 1000 760" width="100%" style={{ minWidth: 760, maxWidth: 1000 }} className="dfd-svg mx-auto">
          {/* External entities (left) */}
          <E x={18} y={40} w={150} h={48} lines={['Administrators']} />
          <E x={18} y={236} w={150} h={52} lines={['SK Officials']} />
          <E x={18} y={352} w={150} h={50} lines={['DILG Rep']} />
          <E x={18} y={560} w={150} h={48} lines={['Public Citizens']} />
          <E x={18} y={672} w={150} h={44} lines={['Email / SMTP']} />

          {/* Processes (center) */}
          <P x={388} y={40} num="1.0" lines={['Authenticate &', 'Manage Users']} />
          <P x={388} y={118} num="2.0" lines={['Manage Programs']} />
          <P x={388} y={196} num="3.0" lines={['Manage Budgets', '& Expenses']} />
          <P x={388} y={286} num="4.0" lines={['Process Liquidations']} />
          <P x={388} y={376} num="5.0" lines={['Manage Documents']} />
          <P x={388} y={466} num="6.0" lines={['Register Youth']} />
          <P x={388} y={556} num="7.0" lines={['Reports & Analytics']} />
          <P x={388} y={646} num="8.0" lines={['Public Portal &', 'Notifications']} />

          {/* Data stores (right) */}
          <S x={804} y={50} id="D1" label="Users" />
          <S x={804} y={128} id="D2" label="Programs" />
          <S x={804} y={196} id="D3" label="Budgets" />
          <S x={804} y={240} id="D4" label="Expenses" />
          <S x={804} y={298} id="D5" label="Liquidations" />
          <S x={804} y={386} id="D6" label="Documents" />
          <S x={804} y={476} id="D7" label="Youth Members" />
          <S x={804} y={566} id="D8" label="Announcements" />
          <S x={804} y={650} id="D9" label="Notifications" />
          <S x={804} y={712} id="D10" label="Audit Logs" />

          {/* Process ↔ store (right side) */}
          <Arr d="M612,66 L802,68" both />
          <Lbl x={708} y={58} lines={['credentials · profiles']} />
          <Arr d="M612,146 L802,146" both />
          <Lbl x={708} y={138} lines={['program records']} />
          <Arr d="M612,214 L802,214" both />
          <Lbl x={706} y={206} lines={['allocations']} />
          <Arr d="M612,236 L802,258" both />
          <Lbl x={712} y={252} lines={['expense records']} />
          <Arr d="M612,316 L802,316" both />
          <Lbl x={708} y={308} lines={['liquidation reports']} />
          <Arr d="M612,406 L802,404" both />
          <Lbl x={708} y={398} lines={['document metadata']} />
          <Arr d="M612,496 L802,494" both />
          <Lbl x={708} y={488} lines={['youth records']} />
          <Arr d="M612,662 L802,584" dashed />
          <Lbl x={716} y={624} lines={['announcements']} />
          <Arr d="M612,680 L802,668" both />
          <Lbl x={708} y={692} lines={['notifications']} />

          {/* Reports (7.0) aggregate reads */}
          <Arr d="M612,570 L802,258" dashed />
          <Arr d="M612,580 L802,316" dashed />
          <Arr d="M612,590 L802,494" dashed />
          <Lbl x={706} y={540} lines={['aggregate reads']} />

          {/* Audit trail writes (representative — see flow index for all writers) */}
          <Arr d="M612,690 L802,724" dashed />
          <Lbl x={742} y={702} lines={['audit trail']} />

          {/* Administrators → processes */}
          <Arr d="M168,58 L386,58" />
          <Lbl x={278} y={50} lines={['approve users · roles']} />
          <Arr d="M168,80 L386,574" dashed />
          <Lbl x={276} y={470} lines={['monitor / view']} />

          {/* SK Officials fan-out (create / update) */}
          <Arr d="M168,258 L386,64" />
          <Arr d="M168,260 L386,140" />
          <Arr d="M168,262 L386,220" />
          <Arr d="M168,264 L386,310" />
          <Arr d="M168,266 L386,400" />
          <Arr d="M168,268 L386,490" />
          <Lbl x={262} y={250} lines={['create / update', 'records']} />

          {/* DILG → processes / reports */}
          <Arr d="M168,368 L386,226" />
          <Lbl x={264} y={300} lines={['approve', 'budget / expense']} />
          <Arr d="M168,382 L386,312" />
          <Lbl x={264} y={356} lines={['approve liq.']} />
          <Arr d="M386,586 L168,392" />
          <Lbl x={266} y={452} lines={['financial reports']} />

          {/* Public ↔ portal */}
          <Arr d="M168,580 L386,662" />
          <Lbl x={266} y={634} lines={['portal request']} />
          <Arr d="M386,684 L168,600" />
          <Lbl x={266} y={694} lines={['public info']} />

          {/* Notifications → Email */}
          <Arr d="M386,700 L170,700" />
          <Lbl x={282} y={686} lines={['emails']} />
        </svg>
      </div>
    </div>

    {/* ── Flow index (textual completeness) ── */}
    <div className="grid md:grid-cols-3 gap-4">
      <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-4">
        <p className="text-xs font-bold text-navy-800 dark:text-navy-200 mb-2">External Entities</p>
        <ul className="space-y-1.5">
          {DFD_ENTITIES.map((e) => (
            <li key={e.name} className="text-[11px] text-gray-600 dark:text-gray-300">
              <span className="font-semibold">{e.name}</span>
              <span className="block text-gray-400 dark:text-gray-500">{e.note}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-4 md:col-span-2">
        <p className="text-xs font-bold text-navy-800 dark:text-navy-200 mb-2">Processes → Data Stores &amp; Outputs</p>
        <div className="overflow-x-auto">
          <table className="w-full text-[11px]">
            <thead className="text-gray-500 dark:text-gray-400 border-b border-gray-200 dark:border-gray-700">
              <tr>
                <th className="text-left py-1 pr-2 font-semibold whitespace-nowrap">#</th>
                <th className="text-left py-1 pr-2 font-semibold">Process</th>
                <th className="text-left py-1 pr-2 font-semibold">Data Stores</th>
                <th className="text-left py-1 font-semibold">External Output</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
              {DFD_PROCESSES.map((p) => (
                <tr key={p.id}>
                  <td className="py-1 pr-2 font-mono text-navy-600 dark:text-navy-300 align-top">{p.id}</td>
                  <td className="py-1 pr-2 text-gray-700 dark:text-gray-200 align-top">{p.name}</td>
                  <td className="py-1 pr-2 text-emerald-700 dark:text-emerald-400 align-top">{p.stores}</td>
                  <td className="py-1 text-gray-500 dark:text-gray-400 align-top">{p.out}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-[10px] text-gray-400 dark:text-gray-500 mt-2">
          Data stores: {DFD_STORES.join(' · ')}. Files for D6 are stored in Cloudinary; D10 (Audit Logs) is written by processes 1, 3, 4, 5 &amp; 8 for every financial mutation, role change and document operation.
        </p>
      </div>
    </div>
  </div>
);

export default function SystemReference() {
  const { user } = useAuthStore();

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-950">
      <div className="max-w-6xl mx-auto px-6 py-10">

        {/* Header */}
        <div className="mb-10">
          <div className="flex items-center gap-3 mb-1">
            <div className="w-9 h-9 rounded-lg overflow-hidden bg-white border border-gray-200 shadow-sm">
              <img src="/main_logo.jfif" alt="SKIMS" className="w-full h-full object-contain" />
            </div>
            <div>
              <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{SYSTEM.full}</h1>
              <p className="text-xs text-gray-400">{SYSTEM.name} v{SYSTEM.version} · Internal System Reference · No navigation link</p>
            </div>
          </div>
          <div className="ml-12 mt-2 text-xs text-gray-500 dark:text-gray-400">
            Viewing as <span className="font-semibold text-navy-700 dark:text-navy-300">{user?.firstName} {user?.lastName}</span> ({user?.role})
            &nbsp;·&nbsp; {SYSTEM.context}
          </div>
          <div className="ml-12 mt-1 text-xs text-gray-400">
            Municipalities: {SYSTEM.municipalities.join(' · ')}
          </div>
        </div>

        {/* Tech Stack */}
        <Section title="Technology Stack">
          <Table
            headers={['Layer', 'Technology', 'Notes']}
            rows={STACK.map((s) => (
              <tr key={s.layer}>
                <td className="px-3 py-2 font-medium text-gray-700 dark:text-gray-200 whitespace-nowrap">{s.layer}</td>
                <td className="px-3 py-2 font-mono text-navy-700 dark:text-navy-300 whitespace-nowrap">{s.tech}</td>
                <td className="px-3 py-2 text-gray-500 dark:text-gray-400">{s.note}</td>
              </tr>
            ))}
          />
        </Section>

        {/* Data Flow Diagram (DFD) */}
        <Section title="Data Flow Diagram (DFD)">
          <p className="text-xs text-gray-500 dark:text-gray-400 mb-4">
            Structured-analysis DFD showing how data moves through SKIMS — external entities (sources/sinks), processes (transformations), data stores, and labeled data flows. Level 0 (Context) gives the high-level overview; Level 1 decomposes the system into its major processes. Diagrams scroll horizontally on small screens.
          </p>
          <SystemDFD />
        </Section>

        {/* Roles */}
        <Section title="Roles &amp; Scope">
          <Table
            headers={['Role Key', 'Display Name', 'Data Scope', 'Auto-Approved', 'Can Assign']}
            rows={ROLES.map((r) => (
              <tr key={r.role} className={r.role === user?.role ? 'bg-navy-50 dark:bg-navy-900/30' : ''}>
                <td className="px-3 py-2 font-mono text-navy-700 dark:text-navy-300">{r.role}</td>
                <td className="px-3 py-2 font-medium text-gray-800 dark:text-gray-100">{r.label}</td>
                <td className="px-3 py-2 text-gray-500 dark:text-gray-400">{r.scope}</td>
                <td className="px-3 py-2">
                  {r.autoApproved
                    ? <Pill text="Yes — on register" color="green" />
                    : <Pill text="No — admin required" color="yellow" />}
                </td>
                <td className="px-3 py-2 text-gray-500 dark:text-gray-400">{r.canAssign}</td>
              </tr>
            ))}
          />
          <div className="mt-4">
            <p className="text-xs font-semibold text-gray-600 dark:text-gray-300 mb-2">Role Groups (backend/src/constants/roles.js + frontend/src/utils/constants.js)</p>
            <Table
              headers={['Group Name', 'Roles Included', 'Used For']}
              rows={ROLE_GROUPS.map((g) => (
                <tr key={g.name}>
                  <td className="px-3 py-2 font-mono text-green-700 dark:text-green-400">{g.name}</td>
                  <td className="px-3 py-2 text-gray-600 dark:text-gray-300">{g.roles}</td>
                  <td className="px-3 py-2 text-gray-500 dark:text-gray-400">{g.use}</td>
                </tr>
              ))}
            />
          </div>
        </Section>

        {/* Auth Flow */}
        <Section title="Authentication Flow">
          <div className="space-y-2 mb-4">
            {AUTH_FLOW.map((s) => (
              <div key={s.step} className="flex gap-3 bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-3">
                <div className="w-6 h-6 rounded-full bg-navy-900 text-white text-xs font-bold flex items-center justify-center flex-shrink-0">{s.step}</div>
                <div>
                  <p className="font-semibold text-gray-900 dark:text-white text-xs">{s.label}</p>
                  <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">{s.detail}</p>
                </div>
              </div>
            ))}
          </div>
          <div className="bg-yellow-50 dark:bg-yellow-900/20 border border-yellow-200 dark:border-yellow-800 rounded-xl p-3 text-xs text-yellow-800 dark:text-yellow-300">
            <strong>protect</strong> re-checks isEmailVerified + isActive + isApproved on every protected request. JWT in httpOnly cookie; Bearer header fallback. 15-min access token, refreshed via a 30-day DB-backed refresh token that is revoked on logout.
          </div>
        </Section>

        {/* Financial Flow */}
        <Section title="Financial Workflow">
          <div className="flex flex-wrap gap-2 mb-4 bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-4">
            {['Purchase Request', 'Purchase Order', 'Delivery Receipt', 'Inspection Report', 'Sales Invoice', 'Disbursement Voucher', 'Official Receipt', 'Liquidation'].map((s, i, arr) => (
              <span key={s} className="flex items-center gap-1 text-xs">
                <span className="bg-navy-100 dark:bg-navy-900 text-navy-800 dark:text-navy-200 px-2 py-0.5 rounded font-medium">{s}</span>
                {i < arr.length - 1 && <span className="text-gray-400">→</span>}
              </span>
            ))}
          </div>
          <div className="space-y-2 mb-4">
            {FINANCIAL_FLOW.map((s) => (
              <div key={s.step} className="flex gap-3 bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-3">
                <div className="w-6 h-6 rounded-full bg-yellow-400 text-navy-900 text-xs font-bold flex items-center justify-center flex-shrink-0">{s.step}</div>
                <div>
                  <p className="font-semibold text-gray-900 dark:text-white text-xs">{s.label}</p>
                  <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">{s.detail}</p>
                </div>
              </div>
            ))}
          </div>
          <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-4">
            <p className="text-xs font-semibold text-gray-600 dark:text-gray-300 mb-2">Document Management Flow</p>
            <ul className="space-y-1">
              {DOC_WORKFLOW.map((d, i) => (
                <li key={i} className="text-xs text-gray-500 dark:text-gray-400 flex gap-2"><span className="text-navy-400">→</span>{d}</li>
              ))}
            </ul>
          </div>
        </Section>

        {/* API Endpoints */}
        <Section title="Backend API Endpoints">
          <div className="space-y-4">
            {API_ENDPOINTS.map((group) => (
              <div key={group.group}>
                <p className="text-xs font-bold text-gray-700 dark:text-gray-200 mb-1.5">{group.group}</p>
                <Table
                  headers={['Method', 'Path', 'Auth', 'Roles', 'Notes']}
                  rows={group.routes.map((r, i) => (
                    <tr key={i}>
                      <td className="px-3 py-2">
                        <Pill text={r.method} color={r.method === 'GET' ? 'navy' : r.method === 'DELETE' ? 'red' : r.method === 'POST' ? 'green' : 'orange'} />
                      </td>
                      <td className="px-3 py-2 font-mono text-gray-700 dark:text-gray-300 whitespace-nowrap">{r.path}</td>
                      <td className="px-3 py-2 text-gray-500 dark:text-gray-400 whitespace-nowrap">{r.auth}</td>
                      <td className="px-3 py-2 text-gray-600 dark:text-gray-400">{r.roles}</td>
                      <td className="px-3 py-2 text-gray-400 dark:text-gray-500 italic">{r.note}</td>
                    </tr>
                  ))}
                />
              </div>
            ))}
          </div>
        </Section>

        {/* Data Models */}
        <Section title="Data Models">
          <div className="space-y-3">
            {MODELS.map((m) => (
              <div key={m.name} className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-4">
                <p className="font-bold text-sm text-navy-800 dark:text-navy-200 mb-1">{m.name}</p>
                <p className="text-xs text-gray-600 dark:text-gray-300 mb-1"><span className="font-medium text-gray-500 dark:text-gray-400">Fields: </span>{m.key_fields}</p>
                <p className="text-xs text-gray-400 dark:text-gray-500 italic">{m.notes}</p>
              </div>
            ))}
          </div>
        </Section>

        {/* Frontend Routes */}
        <Section title="Frontend Routes">
          <Table
            headers={['Path', 'Allowed Roles', 'Notes']}
            rows={FRONTEND_ROUTES.map((r) => (
              <tr key={r.path} className={r.path === '/ref' ? 'bg-navy-50 dark:bg-navy-900/30' : ''}>
                <td className="px-3 py-2 font-mono text-navy-700 dark:text-navy-300 whitespace-nowrap">{r.path}</td>
                <td className="px-3 py-2 text-gray-600 dark:text-gray-300">{r.roles}</td>
                <td className="px-3 py-2 text-gray-400 dark:text-gray-500 italic">{r.note}</td>
              </tr>
            ))}
          />
        </Section>

        {/* Module Permissions */}
        <Section title="Module Permissions Matrix">
          <Table
            headers={['Module / Action', 'Allowed Roles']}
            rows={PERMISSIONS_TABLE.map((p) => (
              <tr key={p.module}>
                <td className="px-3 py-2 font-medium text-gray-800 dark:text-gray-100">{p.module}</td>
                <td className="px-3 py-2 text-gray-500 dark:text-gray-400">{p.access}</td>
              </tr>
            ))}
          />
        </Section>

        <Section title="Youth Access — deny by default">
          <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-4">
            <p className="text-xs text-gray-600 dark:text-gray-300 mb-3">
              middleware/auth.js refuses the <code>youth</code> role everything except this allowlist.
              Most of the API is guarded by <code>authorize()</code> whitelists a new role fails
              automatically — but a large set of read routes carry only <code>protect</code>: budgets,
              expenses, liquidations, documents, <code>/users/:id</code>, dashboard and the youth
              registry itself. A route added later is denied to youth until someone lists it. If a
              youth feature 403s unexpectedly, look here first, not for a missing authorize().
            </p>
            <ul className="space-y-1">
              {YOUTH_ALLOWLIST.map((entry, i) => (
                <li key={i} className="text-xs text-gray-600 dark:text-gray-300 flex gap-2">
                  <span className="text-green-500 flex-shrink-0">✓</span>{entry}
                </li>
              ))}
            </ul>
          </div>
        </Section>

        {/* Security Measures */}
        <Section title="Security Measures Implemented">
          <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-4">
            <ul className="space-y-1">
              {SECURITY_MEASURES.map((s, i) => (
                <li key={i} className="text-xs text-gray-600 dark:text-gray-300 flex gap-2">
                  <span className="text-green-500 flex-shrink-0">✓</span>{s}
                </li>
              ))}
            </ul>
          </div>
        </Section>

        {/* Cron Jobs */}
        <Section title="Background Jobs (node-cron)">
          <div className="space-y-2">
            {CRON_JOBS.map((c) => (
              <div key={c.schedule} className="flex gap-3 bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-3">
                <code className="text-xs bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300 px-2 py-0.5 rounded whitespace-nowrap self-start">{c.schedule}</code>
                <p className="text-xs text-gray-600 dark:text-gray-300">{c.description}</p>
              </div>
            ))}
          </div>
        </Section>

        {/* Test Accounts */}
        <Section title="Test Accounts (post-seed)">
          <Table
            headers={['Role', 'Email', 'Password', 'Municipality']}
            rows={TEST_ACCOUNTS.map((a) => (
              <tr key={a.email}>
                <td className="px-3 py-2 font-mono text-navy-700 dark:text-navy-300">{a.role}</td>
                <td className="px-3 py-2 text-gray-700 dark:text-gray-200">{a.email}</td>
                <td className="px-3 py-2 font-mono text-gray-500 dark:text-gray-400">{a.password}</td>
                <td className="px-3 py-2 text-gray-500 dark:text-gray-400">{a.municipality}</td>
              </tr>
            ))}
          />
          <p className="text-xs text-gray-400 dark:text-gray-500 mt-2">Re-seed: <code className="bg-gray-100 dark:bg-gray-800 px-1 rounded">cd backend && npm run seed</code> — wipes all data and rebuilds from seeder.</p>
        </Section>

        {/* Known Gaps */}
        <Section title="Known Remaining Gaps">
          <div className="space-y-2">
            {KNOWN_GAPS.map((g, i) => (
              <div key={i} className="flex gap-3 bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-3">
                <Pill
                  text={g.severity}
                  color={g.severity === 'High' ? 'red' : g.severity === 'Medium' ? 'orange' : g.severity === 'Low' ? 'yellow' : 'gray'}
                />
                <p className="text-xs text-gray-600 dark:text-gray-300">{g.item}</p>
              </div>
            ))}
          </div>
        </Section>

        {/* Confirm Dialogs */}
        <Section title="SweetAlert2 Confirm Utilities (frontend/src/utils/confirm.js)">
          <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-4">
            <p className="text-xs text-gray-500 dark:text-gray-400 mb-2">Import: <code className="bg-gray-100 dark:bg-gray-700 px-1 rounded">{'import { confirm } from \'../../utils/confirm\''}</code></p>
            <div className="flex flex-wrap gap-2">
              {['confirm.delete()', 'confirm.create()', 'confirm.save()', 'confirm.submit()', 'confirm.approve()', 'confirm.reject()', 'confirm.archive()', 'confirm.upload()', 'confirm.financial()', 'confirm.statusChange()', 'confirm.logout()', 'confirm.register()', 'confirm.password()'].map((f) => (
                <code key={f} className="text-xs bg-navy-50 dark:bg-navy-900/40 text-navy-700 dark:text-navy-300 px-2 py-0.5 rounded">{f}</code>
              ))}
            </div>
            <p className="text-xs text-gray-400 dark:text-gray-500 mt-2">All return a Promise. Check <code className="bg-gray-100 dark:bg-gray-700 px-1 rounded">result.isConfirmed</code> before executing the action. Never use <code className="bg-gray-100 dark:bg-gray-700 px-1 rounded">window.confirm()</code>.</p>
          </div>
        </Section>

        <p className="text-xs text-gray-300 dark:text-gray-600 text-center mt-8 pb-4">
          SKIMS · Sangguniang Kabataan Integrated Program and Fund Management System · Internal Reference · No nav link · /ref
        </p>
      </div>
    </div>
  );
}
