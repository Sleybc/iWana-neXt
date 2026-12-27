'use client';

import { useId, useState, type FormEvent, type RefObject } from 'react';
import {
  SLA_POLICY_ERROR_CODES,
  SLA_POLICY_TICKET_TYPES,
  TicketPriority,
  TicketType,
  type CreateSlaPolicyInput,
  type SlaPolicy,
} from '@iwana/shared';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  ChangeSummary,
  ConfirmDialog,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Select,
  useLeaveGuard,
} from '@iwana/ui';
import { CircleAlert } from 'lucide-react';
import {
  getAssuranceTicketPriorityLabel,
  getAssuranceTicketTypeLabel,
} from '@/components/assurance/assurance-labels';
import { ApiError, assuranceApi } from '@/lib/api-client';
import { SETTINGS_SAVE_COPY } from './mod00-settings-labels';
import {
  DURATION_UNIT_OPTIONS,
  SERVICE_TIMES_COPY as COPY,
  draftMinutes,
  durationError,
  formatDuration,
  formatScope,
  sameScope,
  toDurationDraft,
  type DurationDraft,
  type DurationUnit,
} from './service-times-model';
import { useRevealAlert } from './use-reveal-alert';

export type RuleChange = 'created' | 'saved' | 'deactivated';

interface ServiceRuleDialogProps {
  open: boolean;
  /** `null`: regla nueva. */
  policy: SlaPolicy | null;
  /** Reglas activas, para avisar de una repetida antes de enviar. */
  policies: readonly SlaPolicy[];
  /** Vuelve a leer las reglas; `null` si la lectura falla. */
  onReload: () => Promise<SlaPolicy[] | null>;
  onClose: () => void;
  onDone: (change: RuleChange, policy: SlaPolicy) => Promise<void>;
  returnFocusFallbackRef: RefObject<HTMLElement | null>;
}

type FieldKey = 'firstResponseMinutes' | 'resolutionMinutes';
type Problem = { kind: 'error'; message: string } | { kind: 'conflict' } | { kind: 'gone' };

const typeOptions = [
  { value: '', label: COPY.anyType },
  ...SLA_POLICY_TICKET_TYPES.map((value) => ({
    value: value as string,
    label: getAssuranceTicketTypeLabel(value),
  })),
];

const priorityOptions = [
  { value: '', label: COPY.anyPriority },
  ...Object.values(TicketPriority).map((value) => ({
    value: value as string,
    label: getAssuranceTicketPriorityLabel(value),
  })),
];

const EMPTY_DURATION: DurationDraft = { value: '', unit: 'hours' };

function DurationField({
  label,
  unitLabel,
  draft,
  error,
  onChange,
}: {
  label: string;
  unitLabel: string;
  draft: DurationDraft;
  error: string | undefined;
  onChange: (draft: DurationDraft) => void;
}) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_9rem] items-start gap-2">
      <Input
        size="lg"
        type="number"
        inputMode="decimal"
        min={0}
        step="any"
        label={label}
        value={draft.value}
        error={error}
        onChange={(event) => onChange({ ...draft, value: event.target.value })}
      />
      {/* El margen iguala la altura de la etiqueta de la cantidad. */}
      <div className="pt-6.5">
        <Select
          size="lg"
          aria-label={unitLabel}
          options={DURATION_UNIT_OPTIONS}
          value={draft.unit}
          onChange={(event) => onChange({ ...draft, unit: event.target.value as DurationUnit })}
        />
      </div>
    </div>
  );
}

/** Crear, cambiar o desactivar una regla de tiempos de atención (spec MOD00 §14.2). */
export function ServiceRuleDialog({
  open,
  policy,
  policies,
  onReload,
  onClose,
  onDone,
  returnFocusFallbackRef,
}: ServiceRuleDialogProps) {
  const formId = useId();
  const errorId = useId();
  const reasonId = useId();
  // La versión contra la que se compara y se guarda; tras un conflicto pasa a ser la vigente.
  const [baseline, setBaseline] = useState(policy);
  const [type, setType] = useState('');
  const [priority, setPriority] = useState('');
  const [first, setFirst] = useState<DurationDraft>(() =>
    policy ? toDurationDraft(policy.firstResponseMinutes) : EMPTY_DURATION,
  );
  const [resolution, setResolution] = useState<DurationDraft>(() =>
    policy ? toDurationDraft(policy.resolutionMinutes) : EMPTY_DURATION,
  );
  const [attempted, setAttempted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const problemRef = useRevealAlert(problem);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<FieldKey, string>>>({});
  const [confirming, setConfirming] = useState(false);

  const firstMinutes = draftMinutes(first);
  const resolutionMinutes = draftMinutes(resolution);
  const firstChanged = !baseline || firstMinutes !== baseline.firstResponseMinutes;
  const resolutionChanged = !baseline || resolutionMinutes !== baseline.resolutionMinutes;
  const dirty = baseline
    ? firstChanged || resolutionChanged
    : Boolean(type || priority || first.value || resolution.value);
  const { guarded, dialog: leaveDialog } = useLeaveGuard(open && dirty);
  const requestClose = () => guarded(onClose);

  const scope = {
    appliesToType: (type || null) as TicketType | null,
    appliesToPriority: (priority || null) as TicketPriority | null,
  };
  const validationError =
    durationError(firstMinutes) ??
    durationError(resolutionMinutes) ??
    (resolutionMinutes < firstMinutes ? COPY.errorOrder : undefined) ??
    (!baseline && policies.some((item) => sameScope(item, scope)) ? COPY.errorTaken : undefined);
  const unchanged = baseline !== null && !dirty;
  // Una regla nueva no muestra errores antes de que se escriba un plazo.
  const showError =
    !unchanged &&
    (baseline !== null || attempted || Boolean(first.value) || Boolean(resolution.value));
  const gone = problem?.kind === 'gone';
  const blocked = gone || unchanged || (showError && Boolean(validationError));

  const items = (
    [
      {
        id: 'first',
        label: COPY.firstResponse,
        before: baseline?.firstResponseMinutes,
        after: firstMinutes,
        changed: firstChanged,
      },
      {
        id: 'resolution',
        label: COPY.resolution,
        before: baseline?.resolutionMinutes,
        after: resolutionMinutes,
        changed: resolutionChanged,
      },
    ] as const
  ).flatMap(({ id, label, before, after, changed }) =>
    changed && Number.isFinite(after)
      ? [
          {
            id,
            label,
            before: before === undefined ? COPY.noRule : formatDuration(before),
            after: formatDuration(after),
          },
        ]
      : [],
  );

  function edit(change: () => void) {
    change();
    setFieldErrors({});
    if (problem?.kind === 'error') setProblem(null);
  }

  /** La regla cambió en el servidor: se conserva lo que la persona había cambiado. */
  async function rebase() {
    const current = (await onReload())?.find((item) => item.id === baseline?.id);
    if (!current || !baseline) {
      setProblem({ kind: 'gone' });
      return;
    }
    if (!firstChanged) setFirst(toDurationDraft(current.firstResponseMinutes));
    if (!resolutionChanged) setResolution(toDurationDraft(current.resolutionMinutes));
    setBaseline(current);
    setProblem({ kind: 'conflict' });
  }

  async function fail(error: unknown) {
    const code = error instanceof ApiError ? error.code : '';

    if (code === SLA_POLICY_ERROR_CODES.CHANGED) return rebase();
    if (error instanceof ApiError && error.status === 404) {
      await onReload();
      setProblem({ kind: 'gone' });
      return;
    }
    if (code === SLA_POLICY_ERROR_CODES.SCOPE_TAKEN) {
      await onReload();
      setProblem({ kind: 'error', message: COPY.errorTaken });
      return;
    }
    if (code === SLA_POLICY_ERROR_CODES.RESOLUTION_BEFORE_RESPONSE) {
      setProblem({ kind: 'error', message: COPY.errorOrder });
      return;
    }
    if (error instanceof ApiError && code === 'VALIDATION_ERROR') {
      const received = (error.details as { fieldErrors?: Record<string, string[]> } | undefined)
        ?.fieldErrors;
      const next = {
        firstResponseMinutes: received?.firstResponseMinutes?.[0],
        resolutionMinutes: received?.resolutionMinutes?.[0],
      };
      if (next.firstResponseMinutes || next.resolutionMinutes) {
        setFieldErrors(next as Partial<Record<FieldKey, string>>);
        return;
      }
    }
    setProblem({ kind: 'error', message: COPY.saveError });
  }

  async function run(change: RuleChange, request: () => Promise<SlaPolicy>) {
    setSaving(true);
    setProblem(null);
    setFieldErrors({});
    try {
      await onDone(change, await request());
    } catch (error) {
      setConfirming(false);
      await fail(error);
    } finally {
      setSaving(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || blocked) return;
    if (validationError) {
      setAttempted(true);
      return;
    }

    if (baseline) {
      void run('saved', () =>
        assuranceApi.slaPolicies.update(baseline.id, {
          expectedUpdatedAt: baseline.updatedAt,
          ...(firstChanged ? { firstResponseMinutes: firstMinutes } : {}),
          ...(resolutionChanged ? { resolutionMinutes } : {}),
        }),
      );
      return;
    }

    const payload: CreateSlaPolicyInput = {
      ...scope,
      firstResponseMinutes: firstMinutes,
      resolutionMinutes,
    };
    void run('created', () => assuranceApi.slaPolicies.create(payload));
  }

  function deactivate() {
    if (!baseline) return;
    void run('deactivated', () =>
      assuranceApi.slaPolicies.update(baseline.id, {
        expectedUpdatedAt: baseline.updatedAt,
        isActive: false,
      }),
    );
  }

  return (
    <>
      <Dialog open={open} onOpenChange={(next) => (!next && !saving ? requestClose() : undefined)}>
        <DialogContent size="md" busy={saving} returnFocusFallbackRef={returnFocusFallbackRef}>
          <DialogHeader>
            <DialogTitle>{baseline ? COPY.editTitle : COPY.newTitle}</DialogTitle>
          </DialogHeader>
          <DialogBody>
            <form id={formId} noValidate onSubmit={submit} className="space-y-4">
              {problem ? (
                <Alert
                  ref={problemRef}
                  tabIndex={-1}
                  variant={problem.kind === 'error' ? 'error' : 'warning'}
                  live="assertive"
                >
                  <AlertTitle>
                    {problem.kind === 'error'
                      ? problem.message
                      : problem.kind === 'conflict'
                        ? COPY.conflictTitle
                        : COPY.goneTitle}
                  </AlertTitle>
                  {problem.kind === 'error' && problem.message === COPY.saveError ? (
                    <AlertDescription>{COPY.saveErrorHint}</AlertDescription>
                  ) : null}
                  {problem.kind === 'conflict' && baseline ? (
                    <AlertDescription>
                      {COPY.conflictMessage} {COPY.firstResponse}:{' '}
                      {formatDuration(baseline.firstResponseMinutes)}. {COPY.resolution}:{' '}
                      {formatDuration(baseline.resolutionMinutes)}.
                    </AlertDescription>
                  ) : null}
                  {problem.kind === 'gone' ? (
                    <AlertDescription>{COPY.goneMessage}</AlertDescription>
                  ) : null}
                </Alert>
              ) : null}

              <div className="grid gap-4 sm:grid-cols-2">
                {policy ? (
                  <>
                    <Input
                      size="lg"
                      label={COPY.typeLabel}
                      readOnly
                      value={
                        policy.appliesToType
                          ? getAssuranceTicketTypeLabel(policy.appliesToType)
                          : COPY.anyType
                      }
                    />
                    <Input
                      size="lg"
                      label={COPY.priorityLabel}
                      readOnly
                      value={
                        policy.appliesToPriority
                          ? getAssuranceTicketPriorityLabel(policy.appliesToPriority)
                          : COPY.anyPriority
                      }
                    />
                  </>
                ) : (
                  <>
                    <Select
                      size="lg"
                      label={COPY.typeLabel}
                      options={typeOptions}
                      value={type}
                      onChange={(event) => edit(() => setType(event.target.value))}
                    />
                    <Select
                      size="lg"
                      label={COPY.priorityLabel}
                      options={priorityOptions}
                      value={priority}
                      onChange={(event) => edit(() => setPriority(event.target.value))}
                    />
                  </>
                )}
              </div>

              <DurationField
                label={COPY.firstResponse}
                unitLabel={COPY.firstResponseUnit}
                draft={first}
                error={fieldErrors.firstResponseMinutes}
                onChange={(draft) => edit(() => setFirst(draft))}
              />
              <DurationField
                label={COPY.resolution}
                unitLabel={COPY.resolutionUnit}
                draft={resolution}
                error={fieldErrors.resolutionMinutes}
                onChange={(draft) => edit(() => setResolution(draft))}
              />

              <div>
                <ChangeSummary
                  items={items}
                  effect={COPY.effect}
                  error={showError ? validationError : undefined}
                  errorId={errorId}
                />
                {unchanged ? (
                  <p
                    id={reasonId}
                    className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300"
                  >
                    {SETTINGS_SAVE_COPY.noChanges}
                  </p>
                ) : null}
              </div>
            </form>
          </DialogBody>
          <DialogFooter>
            {baseline && !gone ? (
              <Button
                type="button"
                variant="ghost"
                size="lg"
                className="sm:mr-auto"
                disabled={saving}
                onClick={() => setConfirming(true)}
              >
                {COPY.deactivate}
              </Button>
            ) : null}
            <Button
              type="button"
              variant="secondary"
              size="lg"
              disabled={saving}
              onClick={requestClose}
            >
              {COPY.cancel}
            </Button>
            <Button
              type="submit"
              form={formId}
              size="lg"
              loading={saving && !confirming}
              className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
              {...(blocked
                ? { 'aria-disabled': true, 'aria-describedby': unchanged ? reasonId : errorId }
                : {})}
            >
              {saving && !confirming ? COPY.saving : baseline ? COPY.save : COPY.create}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {baseline ? (
        <ConfirmDialog
          open={open && confirming}
          onOpenChange={(next) => (!next && !saving ? setConfirming(false) : undefined)}
          title={COPY.deactivateTitle}
          description={COPY.deactivateDescription}
          note={`${COPY.scopeColumn}: ${formatScope(baseline)}.`}
          confirmLabel={COPY.deactivate}
          tone="destructive"
          loading={saving}
          onConfirm={deactivate}
          returnFocusFallbackRef={returnFocusFallbackRef}
        />
      ) : null}
      {leaveDialog}
    </>
  );
}
