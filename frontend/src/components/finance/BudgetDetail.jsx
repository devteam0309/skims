import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Printer } from 'lucide-react';
import { budgetService } from '../../services/budgetService';
import Modal from '../shared/Modal';
import StatusBadge from '../shared/StatusBadge';
import FilePreview from '../shared/FilePreview';
import { LoadingSpinner } from '../shared/LoadingSpinner';
import { formatCurrency, formatDate } from '../../utils/formatters';
import { confirm } from '../../utils/confirm';
import { refreshAll } from '../../utils/queryRefresh';
import { toast } from '../ui/toaster';
import useAuthStore from '../../store/authStore';
import { BUDGET_APPROVERS } from '../../utils/constants';

const label = (v) => (v ? String(v).replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) : '—');
const person = (u) => (u ? `${u.firstName} ${u.lastName}` : null);
const money = (n) => <span className="numeric">{formatCurrency(n || 0)}</span>;

const th = 'px-3 py-2 text-left text-xs font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400';
const td = 'px-3 py-2 text-sm text-gray-800 dark:text-gray-100';
const tdNum = `${td} text-right`;

/**
 * One budget in full (December 2026 panel round, items 1, 3, 4 and 9).
 *
 * The panel could not see how a budget was divided once it was sent for approval — the list said
 * "3 allocations" and nothing opened it. This is that view: the amounts by category with what
 * approved programmes have committed and approved expenses have spent from each; the programmes it
 * funds; for a municipal budget, every barangay's allocation; when it was submitted; and, if it was
 * rejected, why and by whom. The reviewer approves or rejects from here, having seen all of it.
 *
 * "Print proposal" opens the budget proposal PDF in the app first, to be printed or saved from there.
 */
export default function BudgetDetail({ budgetId, onClose }) {
  const queryClient = useQueryClient();
  const { user } = useAuthStore();
  const [printing, setPrinting] = useState(false);

  const { data, isLoading, error } = useQuery({
    queryKey: ['budget-breakdown', budgetId],
    queryFn: () => budgetService.getBreakdown(budgetId).then((r) => r.data.data),
    enabled: Boolean(budgetId),
  });
  const budget = data?.budget;

  const done = (message) => ({
    onSuccess: () => { toast.success(message); refreshAll(queryClient); },
    onError: (e) => toast.error(e.message || 'The action failed'),
  });
  const approve = useMutation({ mutationFn: () => budgetService.approve(budgetId), ...done('Budget approved') });
  const reject = useMutation({ mutationFn: (reason) => budgetService.reject(budgetId, reason), ...done('Budget rejected') });

  const canDecide = BUDGET_APPROVERS.includes(user?.role) && budget?.status === 'pending_approval';
  const busy = approve.isPending || reject.isPending;

  const onApprove = async () => {
    const r = await confirm.approve({ title: 'Approve this budget?', text: `${budget.title} — ${formatCurrency(budget.totalBudget)}. It becomes active for programmes and expenses.` });
    if (r.isConfirmed) approve.mutate();
  };
  const onReject = async () => {
    const r = await confirm.rejectWithReason({
      title: 'Reject this budget?', text: `${budget.title} — ${formatCurrency(budget.totalBudget)}`,
      inputLabel: 'Reason for rejecting it', confirmText: 'Reject with this reason',
    });
    if (r.isConfirmed) reject.mutate(r.value);
  };

  const level = budget?.barangay?.name ? `Barangay ${budget.barangay.name}` : `Municipal budget${budget?.municipality?.name ? ` — ${budget.municipality.name}` : ''}`;
  const facts = budget ? [
    ['Fiscal year', `FY ${budget.fiscalYear}`],
    ['Level', level],
    ['Total budget', money(budget.totalBudget)],
    ['Allocated by category', money(data.totals.allocated)],
    ['Not yet allocated', money(data.totals.unallocated)],
    ['Committed to programmes', money(budget.committedAmount)],
    ['Disbursed', money(budget.disbursedAmount)],
    ['Remaining', money((budget.totalBudget || 0) - (budget.disbursedAmount || 0))],
    ['Prepared by', person(budget.createdBy) || '—'],
    ['Date submitted', budget.submittedAt ? formatDate(budget.submittedAt) : (budget.status === 'draft' ? 'Not yet submitted' : 'Not recorded')],
    ...(budget.approvedBy && budget.status === 'approved' ? [['Approved', `${person(budget.approvedBy)} · ${formatDate(budget.approvedAt)}`]] : []),
  ] : [];

  return (
    <>
      <Modal
        isOpen={Boolean(budgetId)}
        onClose={onClose}
        title={budget ? budget.title : 'Budget'}
        size="xl"
        footer={budget && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => setPrinting(true)}
              className="flex items-center gap-2 rounded-xl border border-gray-200 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-700"
            >
              <Printer size={15} aria-hidden="true" />Print proposal
            </button>
            {canDecide && (
              <div className="flex gap-2">
                <button type="button" disabled={busy} onClick={onReject}
                  className="rounded-xl border border-red-200 px-4 py-2 text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-50 dark:border-red-800 dark:text-red-300">
                  Reject
                </button>
                <button type="button" disabled={busy} onClick={onApprove}
                  className="rounded-xl bg-green-700 px-5 py-2 text-sm font-semibold text-white hover:bg-green-800 disabled:opacity-50">
                  Approve
                </button>
              </div>
            )}
          </div>
        )}
      >
        {isLoading && <div className="flex h-48 items-center justify-center"><LoadingSpinner className="text-navy-700" /></div>}
        {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error.message || 'This budget could not be opened.'}</p>}
        {budget && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={budget.status} />
              <span className="meta-text">{level}</span>
            </div>

            {budget.status === 'rejected' && budget.rejectionReason && (
              <p role="status" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800 dark:border-red-800 dark:bg-red-900/20 dark:text-red-200">
                <strong>Rejected</strong>
                {budget.rejectedBy ? ` by ${person(budget.rejectedBy)}` : ''}
                {budget.rejectedAt ? ` on ${formatDate(budget.rejectedAt)}` : ''}: {budget.rejectionReason}
              </p>
            )}

            <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
              {facts.map(([k, v]) => (
                <div key={k}>
                  <dt className="meta-text">{k}</dt>
                  <dd className="font-medium text-gray-900 dark:text-white">{v}</dd>
                </div>
              ))}
            </dl>

            <section aria-labelledby="budget-by-category">
              <h3 id="budget-by-category" className="section-heading mb-2">Allocation by category</h3>
              {data.categories.length === 0 ? (
                <p className="meta-text">This budget has no category allocations.</p>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-gray-200 dark:border-gray-700">
                  <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
                    <thead className="bg-gray-50 dark:bg-gray-900">
                      <tr>
                        <th scope="col" className={th}>Category</th>
                        <th scope="col" className={`${th} text-right`}>Allocated</th>
                        <th scope="col" className={`${th} text-right`}>Committed</th>
                        <th scope="col" className={`${th} text-right`}>Spent</th>
                        <th scope="col" className={`${th} text-right`}>Remaining</th>
                        <th scope="col" className={`${th} text-right`}>Programs</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                      {data.categories.map((c) => (
                        <tr key={c._id}>
                          <th scope="row" className={`${td} text-left font-medium`}>
                            {label(c.category)}
                            {c.description && <span className="meta-text block font-normal">{c.description}</span>}
                          </th>
                          <td className={tdNum}>{money(c.allocated)}</td>
                          <td className={tdNum}>{money(c.committed)}</td>
                          <td className={tdNum}>{money(c.spent)}</td>
                          <td className={`${tdNum} ${c.remaining < 0 ? 'text-red-600 dark:text-red-400' : ''}`}>{money(c.remaining)}</td>
                          <td className={tdNum}>{c.programs}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {data.unallocatedSpending.length > 0 && (
                <p className="meta-text mt-2">
                  Also spent from this budget outside its category allocations:{' '}
                  {data.unallocatedSpending.map((u) => `${label(u.category)} ${formatCurrency(u.spent)}`).join(' · ')}
                </p>
              )}
            </section>

            <section aria-labelledby="budget-programs">
              <h3 id="budget-programs" className="section-heading mb-2">Programs funded from this budget</h3>
              {data.programs.length === 0 ? (
                <p className="meta-text">No program is funded from this budget yet.</p>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-gray-200 dark:border-gray-700">
                  <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
                    <thead className="bg-gray-50 dark:bg-gray-900">
                      <tr>
                        <th scope="col" className={th}>Program</th>
                        <th scope="col" className={th}>Category</th>
                        <th scope="col" className={th}>Approval</th>
                        <th scope="col" className={`${th} text-right`}>Budget</th>
                        <th scope="col" className={`${th} text-right`}>Spent</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                      {data.programs.map((p) => (
                        <tr key={p._id}>
                          <th scope="row" className={`${td} text-left font-medium`}>
                            <Link to={`/programs/${p._id}`} className="text-navy-700 hover:underline dark:text-navy-300">{p.title}</Link>
                            {p.barangay?.name && <span className="meta-text block font-normal">Barangay {p.barangay.name}</span>}
                          </th>
                          <td className={td}>{label(p.category)}</td>
                          <td className={td}><StatusBadge status={p.approvalStatus} /></td>
                          <td className={tdNum}>{money(p.budget)}</td>
                          <td className={tdNum}>{money(p.spent)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {!budget.barangay && (
              <section aria-labelledby="budget-barangays">
                <h3 id="budget-barangays" className="section-heading mb-2">Allocated to barangays</h3>
                {data.barangayAllocations.length === 0 ? (
                  <p className="meta-text">No barangay has an allocation from this budget yet.</p>
                ) : (
                  <div className="overflow-x-auto rounded-xl border border-gray-200 dark:border-gray-700">
                    <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
                      <thead className="bg-gray-50 dark:bg-gray-900">
                        <tr>
                          <th scope="col" className={th}>Barangay</th>
                          <th scope="col" className={th}>Status</th>
                          <th scope="col" className={`${th} text-right`}>Allocation</th>
                          <th scope="col" className={`${th} text-right`}>Disbursed</th>
                          <th scope="col" className={`${th} text-right`}>Remaining</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                        {data.barangayAllocations.map((b) => (
                          <tr key={b._id}>
                            <th scope="row" className={`${td} text-left font-medium`}>{b.barangay?.name || '—'}</th>
                            <td className={td}><StatusBadge status={b.status} /></td>
                            <td className={tdNum}>{money(b.totalBudget)}</td>
                            <td className={tdNum}>{money(b.disbursedAmount)}</td>
                            <td className={tdNum}>{money(b.remaining)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            )}

            {budget.notes && (
              <section aria-labelledby="budget-notes">
                <h3 id="budget-notes" className="section-heading mb-1">Notes</h3>
                <p className="whitespace-pre-wrap break-words text-sm text-gray-800 dark:text-gray-100">{budget.notes}</p>
              </section>
            )}
          </div>
        )}
      </Modal>

      <FilePreview
        file={printing && budget ? { key: `proposal-${budget._id}`, name: `Budget proposal FY ${budget.fiscalYear} - ${budget.title}.pdf`, type: 'application/pdf' } : null}
        load={() => budgetService.proposal(budget._id)}
        onClose={() => setPrinting(false)}
      />
    </>
  );
}
