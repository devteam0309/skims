import { useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Plus, X } from 'lucide-react';
import { programService } from '../../services/programService';
import { municipalityService } from '../../services/documentService';
import { budgetService } from '../../services/budgetService';
import ComboInput from '../../components/shared/ComboInput';
import { ProofPicker } from '../../components/shared/Attachments';
import { PROGRAM_CATEGORIES, BARANGAY_BOUND_ROLES } from '../../utils/constants';
import { toast } from '../../components/ui/toaster';
import { confirm } from '../../utils/confirm';
import { formatCurrency } from '../../utils/formatters';
import { toFormData } from '../../utils/formData';
import { currentFiscalYear, allocationFor, normalizeLabel } from '../../utils/fiscalYear';
import { Field, RequiredNote, control } from '../../components/shared/FormField';
import useAuthStore from '../../store/authStore';

// The two roles that genuinely span municipalities. Mirrors the server-side check in
// programController.createProgram, which forces the municipality for everyone else.
const CROSS_MUNICIPALITY_ROLES = ['super_admin', 'provincial_admin'];

/** What a programme's attachments usually are; any other kind can be typed. */
export const ATTACHMENT_TYPES = [
  { value: 'activity_proposal', label: 'Activity proposal' },
  { value: 'letter', label: 'Letter or request' },
  { value: 'resolution', label: 'Resolution' },
  { value: 'program_design', label: 'Program design' },
  { value: 'photo', label: 'Photo' },
];

const prettify = (v) => String(v || '').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

/**
 * Why a programme cannot be created against this budget and category yet, or null when it can.
 * The same rule the server applies (programController `resolveFunding`), so the form can say so in a
 * dialog before anything is sent.
 */
export const fundingProblem = ({ budget, fiscalYear, category, level }) => {
  if (!budget) {
    return `There is no fiscal year ${fiscalYear} budget for ${level} yet. Programs are planned against the year's approved budget, so it has to be created and approved first.`;
  }
  if (budget.status !== 'approved') {
    return `The fiscal year ${fiscalYear} budget for ${level} is ${budget.status === 'pending_approval' ? 'still awaiting approval' : `a ${budget.status} budget`}. A program can be created only after the budget is approved.`;
  }
  if (category && !allocationFor(budget, category)) {
    return `The fiscal year ${fiscalYear} budget has no allocation for "${prettify(normalizeLabel(category))}". Choose a category the budget allocates money to.`;
  }
  return null;
};

const schema = z.object({
  title: z.string().min(5, 'Title must be at least 5 characters'),
  description: z.string().min(20, 'Description must be at least 20 characters'),
  category: z.string().min(1, 'Category is required'),
  /*
   * The programme's own amount, still optional. What is required since December 2026 is the budget
   * it is funded FROM: the fiscal year's approved budget, which is found for the user below.
   */
  budget: z.coerce.number().min(0, 'Budget cannot be negative'),
  startDate: z.string().min(1, 'Start date is required'),
  endDate: z.string().min(1, 'End date is required'),
  // The day the activity actually happens — never derived from the preparation period, and never
  // before it opens. Optional while the exact day is still being fixed.
  implementationDate: z.string().optional(),
  targetParticipants: z.coerce.number().min(1, 'Target participants required'),
  municipality: z.string().optional(),
  isPublic: z.boolean().optional(),
}).refine((d) => !d.startDate || !d.endDate || new Date(d.endDate) > new Date(d.startDate), {
  message: 'End date must be after start date',
  path: ['endDate'],
}).refine((d) => !d.implementationDate || !d.startDate || new Date(d.implementationDate) >= new Date(d.startDate), {
  message: 'The implementation date cannot be before the preparation period starts',
  path: ['implementationDate'],
});

export default function ProgramCreate() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useAuthStore();
  const isCrossMunicipality = CROSS_MUNICIPALITY_ROLES.includes(user?.role);
  const [objectives, setObjectives] = useState(['']);
  const [files, setFiles] = useState([]);
  const [fiscalYear, setFiscalYear] = useState(currentFiscalYear());
  const objectiveRefs = useRef([]);
  const isBound = BARANGAY_BOUND_ROLES.includes(user?.role) && Boolean(user?.barangay);

  const { data: munData } = useQuery({
    queryKey: ['municipalities'],
    queryFn: () => municipalityService.getAll().then((r) => r.data.data),
    enabled: isCrossMunicipality,
  });

  const { register, handleSubmit, setFocus, watch, formState: { errors } } = useForm({
    resolver: zodResolver(schema),
    defaultValues: { isPublic: true },
  });
  const category = watch('category');
  const chosenMunicipality = watch('municipality');

  /*
   * The budget this programme is funded from (December 2026 panel round): the chosen fiscal year's
   * budget at the programme's own level — a barangay officer's barangay allocation, otherwise the
   * municipal budget. One per level and year, so there is nothing to pick; it is shown, not chosen.
   */
  const level = isBound ? `Barangay ${user.barangay?.name || ''}` : 'the municipality';
  const scopeReady = !isCrossMunicipality || Boolean(chosenMunicipality);
  const { data: budget, isFetched: budgetFetched } = useQuery({
    queryKey: ['program-funding-budget', fiscalYear, isBound ? 'barangay' : 'municipal', chosenMunicipality || ''],
    queryFn: () => budgetService.getAll({
      fiscalYear,
      limit: 5,
      ...(isBound ? {} : { level: 'municipal' }),
      ...(isCrossMunicipality ? { municipality: chosenMunicipality } : {}),
    }).then((r) => r.data.data?.[0] || null),
    enabled: scopeReady,
  });
  // What approved programmes have already committed from each category, for "available".
  const { data: breakdown } = useQuery({
    queryKey: ['budget-breakdown', budget?._id],
    queryFn: () => budgetService.getBreakdown(budget._id).then((r) => r.data.data),
    enabled: budget?.status === 'approved',
  });

  // This year and next. Past years are not offered: the panel asked that last year's budget stop
  // appearing once a new year is in use.
  const yearChoices = useMemo(() => {
    const now = currentFiscalYear();
    return [now, now + 1];
  }, []);

  const allocation = allocationFor(budget, category);
  const allocationRow = breakdown?.categories?.find((c) => allocation && c._id === allocation._id);
  const available = allocation ? allocation.amount - (allocationRow?.committed || 0) : 0;
  const problem = scopeReady && budgetFetched ? fundingProblem({ budget, fiscalYear, category, level }) : null;
  const allocatedCategories = (budget?.allocations || []).filter((a) => !a.program).map((a) => prettify(a.category));

  const blocked = (text) => confirm.notice({ title: 'This program cannot be created yet', text, icon: 'warning' });

  const mutation = useMutation({
    mutationFn: (values) => {
      const body = toFormData(values);
      files.forEach(({ file, type }) => {
        body.append('attachments', file);
        body.append('documentTypes', type || 'attachment');
      });
      return programService.create(body);
    },
    onSuccess: () => {
      toast.success('Program created successfully!');
      queryClient.invalidateQueries({ queryKey: ['programs'] });
      navigate('/programs');
    },
    // The server applies the same funding rule; its answer is shown the same way.
    onError: (err) => (err.status === 400 ? blocked(err.message) : toast.error(err.message || 'Failed to create program')),
  });

  const onSubmit = async (data) => {
    if (!scopeReady) return blocked('Choose the municipality the program belongs to first.');
    const reason = fundingProblem({ budget, fiscalYear, category: data.category, level });
    if (reason) return blocked(reason);
    const result = await confirm.create({ title: 'Create Program?', text: 'You are about to create a new SK program.' });
    if (result.isConfirmed) mutation.mutate({ ...data, fiscalYear, objectives: objectives.filter(Boolean) });
    return undefined;
  };

  /*
   * On a rejected submit the page previously stayed where it was, so on a form this long the
   * failing field could be entirely off screen and the user saw nothing happen at all.
   * Moving focus to the first invalid field both scrolls it into view and announces it.
   */
  const onInvalid = (formErrors) => {
    const first = Object.keys(formErrors)[0];
    if (first) setFocus(first);
  };

  const addObjective = () => {
    setObjectives((prev) => [...prev, '']);
    // Focus the row that was just added, so adding several in a row does not mean
    // reaching for the mouse between each one.
    requestAnimationFrame(() => objectiveRefs.current[objectives.length]?.focus());
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => navigate(-1)}
          aria-label="Go back"
          className="rounded-lg p-2 text-gray-500 transition-colors hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-700"
        >
          <ArrowLeft size={20} aria-hidden="true" />
        </button>
        <div>
          <h1 className="page-title">Create New Program</h1>
          <p className="page-subtitle">Fill in the program details below</p>
        </div>
      </div>

      <form onSubmit={handleSubmit(onSubmit, onInvalid)} noValidate className="space-y-5">
        <section className="rounded-xl border border-gray-200 bg-white p-6 dark:border-gray-700 dark:bg-gray-800">
          <h2 className="border-b border-gray-200 pb-3 text-sm font-semibold text-gray-900 dark:border-gray-700 dark:text-white">
            Basic Information
          </h2>
          {/* The asterisk convention was never explained anywhere on the page. */}
          <RequiredNote />

          <div className="mt-5 space-y-5">
            <Field id="title" label="Program Title" required error={errors.title}>
              <input {...register('title')} placeholder="e.g., Youth Leadership Summit 2026" className={control} />
            </Field>

            <Field id="description" label="Description" required error={errors.description} hint="At least 20 characters.">
              <textarea {...register('description')} rows={4} placeholder="Describe the program objectives and activities..." className={`${control} resize-y`} />
            </Field>

            {/* Single column on phones: two date/select columns at 360px wide left each control
                too narrow to read its own value. */}
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="category" label="Category" required error={errors.category}>
                {/* Pick one of the usual categories or type your own — a program that is none of
                    them no longer has to be filed as "Other". */}
                <ComboInput
                  {...register('category')}
                  options={PROGRAM_CATEGORIES}
                  placeholder="Select or type a category..."
                />
              </Field>
              {/*
                * A scoped user's programs always belong to their own municipality — the server
                * forces it and ignores whatever the body says. Offering them a dropdown of all
                * four was therefore a choice that silently did nothing: pick Gasan as a Boac
                * chairperson and the program was still filed under Boac. They now see the
                * municipality it will actually be filed under, and only the two province-wide
                * roles get to choose.
                */}
              <Field
                id="municipality"
                label="Municipality"
                error={errors.municipality}
                hint={isCrossMunicipality ? undefined : 'Programs are filed under your own municipality.'}
              >
                {isCrossMunicipality ? (
                  <select {...register('municipality')} className={control}>
                    <option value="">Select municipality...</option>
                    {munData?.map((m) => <option key={m._id} value={m._id}>{m.name}</option>)}
                  </select>
                ) : (
                  <input
                    value={user?.municipality?.name || ''}
                    readOnly
                    disabled
                    className={`${control} cursor-not-allowed bg-gray-50 text-gray-500 dark:bg-gray-700 dark:text-gray-400`}
                  />
                )}
              </Field>
            </div>

            {/*
              * Funding (December 2026 panel round). Not optional, and not a list to pick from: the
              * fiscal year decides the budget, and the category decides the allotment shown beside it.
              */}
            <div className="grid gap-4 sm:grid-cols-3">
              <Field id="fiscalYear" label="Fiscal Year" required hint="The year whose budget funds it.">
                <select value={fiscalYear} onChange={(e) => setFiscalYear(Number(e.target.value))} className={control}>
                  {yearChoices.map((y) => <option key={y} value={y}>FY {y}</option>)}
                </select>
              </Field>
              <div className="sm:col-span-2">
                <p className="form-label">Linked Budget <span aria-hidden="true" className="text-red-600">*</span></p>
                <div
                  aria-live="polite"
                  data-testid="program-funding"
                  className={`mt-1 rounded-xl border p-3 text-sm ${problem
                    ? 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-700 dark:bg-amber-900/20 dark:text-amber-200'
                    : 'border-gray-200 bg-gray-50 text-gray-800 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100'}`}
                >
                  {!scopeReady && 'Choose the municipality first.'}
                  {scopeReady && !budgetFetched && 'Looking for the year\'s budget…'}
                  {scopeReady && budgetFetched && budget && (
                    <p className="font-medium">{budget.title} <span className="font-normal text-gray-500 dark:text-gray-400">— FY {budget.fiscalYear} · {isBound ? level : 'Municipal budget'}</span></p>
                  )}
                  {scopeReady && budgetFetched && allocation && budget?.status === 'approved' && (
                    <p className="mt-1">
                      Allotted for {prettify(allocation.category)}: <strong className="numeric">{formatCurrency(allocation.amount)}</strong>
                      {allocationRow && <> · available <strong className="numeric">{formatCurrency(available)}</strong></>}
                    </p>
                  )}
                  {scopeReady && budgetFetched && !category && budget?.status === 'approved' && (
                    <p className="mt-1 meta-text">Choose a category to see its allotment. This budget allocates to: {allocatedCategories.join(', ') || 'no category yet'}.</p>
                  )}
                  {problem && <p className="mt-1">{problem}</p>}
                </div>
              </div>
            </div>

            <fieldset>
              <legend className="form-label">Program Objectives</legend>
              <p className="field-hint">Optional. Add one objective per line.</p>
              <div className="mt-2 space-y-2">
                {objectives.map((obj, i) => (
                  <div key={i} className="flex gap-2">
                    {/* Each row previously relied on its placeholder as its only name, and a
                        placeholder disappears the moment you type. */}
                    <label htmlFor={`objective-${i}`} className="sr-only">Objective {i + 1}</label>
                    <input
                      id={`objective-${i}`}
                      ref={(el) => { objectiveRefs.current[i] = el; }}
                      value={obj}
                      onChange={(e) => {
                        const next = [...objectives];
                        next[i] = e.target.value;
                        setObjectives(next);
                      }}
                      className={`${control} mt-0 flex-1`}
                      placeholder={`Objective ${i + 1}`}
                    />
                    {objectives.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setObjectives(objectives.filter((_, j) => j !== i))}
                        aria-label={`Remove objective ${i + 1}`}
                        className="shrink-0 rounded-xl border border-gray-300 p-2.5 text-gray-500 transition-colors hover:border-red-300 hover:text-red-600 dark:border-gray-600 dark:text-gray-400"
                      >
                        <X size={15} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                ))}
                <button
                  type="button"
                  onClick={addObjective}
                  className="flex items-center gap-2 text-sm font-medium text-navy-700 hover:underline dark:text-navy-300"
                >
                  <Plus size={14} aria-hidden="true" /> Add Objective
                </button>
              </div>
            </fieldset>
          </div>
        </section>

        <section className="rounded-xl border border-gray-200 bg-white p-6 dark:border-gray-700 dark:bg-gray-800">
          <h2 className="border-b border-gray-200 pb-3 text-sm font-semibold text-gray-900 dark:border-gray-700 dark:text-white">
            Timeline &amp; Budget
          </h2>

          <div className="mt-5 grid gap-4 sm:grid-cols-2">
            <Field
              id="startDate"
              label="Start Date"
              required
              error={errors.startDate}
              hint="When preparation and the submission of requirements begin."
            >
              <input {...register('startDate')} type="date" className={control} />
            </Field>
            <Field
              id="endDate"
              label="End Date"
              required
              error={errors.endDate}
              hint="Deadline for preparation and requirements."
            >
              <input {...register('endDate')} type="date" className={control} />
            </Field>
            <Field
              id="implementationDate"
              label="Implementation Date"
              optional
              error={errors.implementationDate}
              hint="The day the activity itself takes place. Required before the programme can be marked completed."
            >
              <input {...register('implementationDate')} type="date" className={control} />
            </Field>
            <Field
              id="budget"
              label="Budget (₱)"
              optional
              error={errors.budget}
              hint={allocation ? `What this program will use from the ${prettify(allocation.category)} allotment (${formatCurrency(available)} available).` : 'What this program will use from its category\'s allotment.'}
            >
              <input {...register('budget')} type="number" min="0" step="0.01" placeholder="0.00" className={`${control} numeric`} />
            </Field>
            <Field id="targetParticipants" label="Target Participants" required error={errors.targetParticipants}>
              <input {...register('targetParticipants')} type="number" min="1" placeholder="e.g., 100" className={`${control} numeric`} />
            </Field>
          </div>

          <div className="mt-5 flex items-start gap-3">
            <input
              {...register('isPublic')}
              type="checkbox"
              id="isPublic"
              className="mt-0.5 h-4 w-4 rounded border-gray-300 text-navy-700"
            />
            <div>
              <label htmlFor="isPublic" className="text-sm font-medium text-gray-700 dark:text-gray-300">
                Show on Public Transparency Portal
              </label>
              {/* This publishes to a page anyone on the internet can read. That consequence was
                  not stated anywhere, on a control that defaults to on. */}
              <p className="field-hint">Visible to the public without signing in.</p>
            </div>
          </div>
        </section>

        <section className="rounded-xl border border-gray-200 bg-white p-6 dark:border-gray-700 dark:bg-gray-800">
          <h2 className="border-b border-gray-200 pb-3 text-sm font-semibold text-gray-900 dark:border-gray-700 dark:text-white">
            Attachments <span className="font-normal text-gray-500">(optional)</span>
          </h2>
          <p className="field-hint mt-3">A proposal, letter, resolution or anything else that goes with the program. More can be added later.</p>
          <div className="mt-3">
            <ProofPicker id="program-attachments" value={files} onChange={setFiles} typeOptions={ATTACHMENT_TYPES} onReject={(m) => toast.error(m)} />
          </div>
        </section>

        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={() => navigate(-1)}
            className="rounded-xl border border-gray-300 px-5 py-2.5 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-50 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-700"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={mutation.isPending}
            className="rounded-xl bg-navy-900 px-6 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-navy-800 disabled:opacity-60"
          >
            {mutation.isPending ? 'Creating...' : 'Create Program'}
          </button>
        </div>
      </form>
    </div>
  );
}
