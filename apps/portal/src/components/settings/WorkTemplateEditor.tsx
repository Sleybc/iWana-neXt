'use client';

import { useEffect, useId, useRef, useState } from 'react';
import {
  EXECUTION_ORDER_TEMPLATE_ERROR_CODES,
  EXECUTION_ORDER_TEMPLATE_MAX_REQUIREMENTS,
  type ExecutionOrderTemplateInUse,
  type PublishExecutionOrderTemplateResult,
} from '@iwana/shared';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Card,
  ChangeSummary,
  Checkbox,
  ConfirmDialog,
  FormActionBar,
  Input,
  PageHeader,
  Panel,
  Select,
  useLeaveGuard,
} from '@iwana/ui';
import { ChevronLeft, CircleAlert, Plus } from 'lucide-react';
import { ApiError, tasksApi } from '@/lib/api-client';
import { SettingsReadOnlyNotice } from './SettingsReadOnlyNotice';
import { useRevealAlert } from './use-reveal-alert';
import {
  REQUIREMENT_TYPE_OPTIONS,
  SIGNATURE_TYPE,
  WORK_TEMPLATES_COPY as COPY,
  becomesOptional,
  confirmTitle,
  editorTitle,
  isKept,
  keptKindLabel,
  newRow,
  rebaseDraft,
  templateChanges,
  templateError,
  toDraft,
  toPublication,
  versionLine,
  type EditableRow,
  type TemplateRow,
} from './work-templates-model';

interface Props {
  entry: ExecutionOrderTemplateInUse;
  canManage: boolean;
  onBack: () => void;
  onPublished: (result: PublishExecutionOrderTemplateResult) => void;
}

/** `loadFailed`: el aviso de conflicto sigue, con su botón para reintentar la carga. */
type Problem = 'conflict' | { loadFailed: true } | { message: string } | null;

export function WorkTemplateEditor({ entry, canManage, onBack, onPublished }: Props) {
  const { workType } = entry;
  const [current, setCurrent] = useState(entry.current);
  const [initial, setInitial] = useState(() => toDraft(workType, entry.current));
  const [draft, setDraft] = useState(initial);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [problem, setProblem] = useState<Problem>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [focus, setFocus] = useState<string | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const problemRef = useRevealAlert(problem);
  const addRef = useRef<HTMLButtonElement>(null);
  const publishRef = useRef<HTMLButtonElement>(null);
  const inputs = useRef(new Map<string, HTMLInputElement>());
  const sequence = useRef(1);
  const formId = useId();
  const errorId = useId();

  const dirty = canManage && !done && JSON.stringify(draft) !== JSON.stringify(initial);
  const { guarded, dialog } = useLeaveGuard(dirty);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  useEffect(() => {
    if (focus === null) return;
    const target = focus === 'add' ? addRef.current : inputs.current.get(focus);
    target?.focus();
    setFocus(null);
  }, [focus, draft]);

  const changes = templateChanges(draft, current);
  const error = templateError(draft);
  const blocked = changes.length === 0 ? COPY.noChanges : Boolean(error);
  const editable = draft.rows.filter((row): row is EditableRow => !isKept(row));
  const full = draft.rows.length >= EXECUTION_ORDER_TEMPLATE_MAX_REQUIREMENTS;

  function update(uid: string, patch: Partial<EditableRow>) {
    setDraft((value) => ({
      ...value,
      rows: value.rows.map((row) => (row.uid === uid ? { ...row, ...patch } : row)),
    }));
  }

  function add() {
    if (full) return;
    const uid = `n-${sequence.current++}`;
    setDraft((value) => ({ ...value, rows: [...value.rows, newRow(uid)] }));
    setFocus(uid);
  }

  function remove(uid: string) {
    const index = editable.findIndex((row) => row.uid === uid);
    const neighbour = editable[index + 1] ?? editable[index - 1];
    setDraft((value) => ({ ...value, rows: value.rows.filter((row) => row.uid !== uid) }));
    setFocus(neighbour?.uid ?? 'add');
  }

  async function publish() {
    setBusy(true);
    setProblem(null);
    try {
      const result = await tasksApi.executionOrderTemplates.publish(
        toPublication(workType, draft, current),
      );
      // Antes de salir del editor se retira la guarda de «¿Salir sin guardar?».
      setDone(true);
      onPublished(result);
    } catch (cause) {
      const code = cause instanceof ApiError ? cause.code : '';
      setProblem(
        code === EXECUTION_ORDER_TEMPLATE_ERROR_CODES.CHANGED
          ? 'conflict'
          : {
              message:
                code === EXECUTION_ORDER_TEMPLATE_ERROR_CODES.INVALID || code === 'VALIDATION_ERROR'
                  ? COPY.invalidError
                  : COPY.publishError,
            },
      );
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  }

  async function loadCurrent() {
    setBusy(true);
    try {
      const { data } = await tasksApi.executionOrderTemplates.inUse();
      const latest = data.find((item) => item.workType === workType)?.current ?? null;
      setCurrent(latest);
      setInitial(toDraft(workType, latest));
      setDraft((value) => rebaseDraft(value, latest));
      setProblem(null);
      headingRef.current?.focus();
    } catch {
      // Objeto nuevo en cada intento: el foco vuelve al aviso.
      setProblem({ loadFailed: true });
    } finally {
      setBusy(false);
    }
  }

  const keptItem = (row: TemplateRow) => {
    const requirement = isKept(row) ? row.kept : null;
    const label = requirement ? requirement.label : (row as EditableRow).label;
    const required = requirement ? requirement.required : (row as EditableRow).required;
    const kind = requirement
      ? keptKindLabel(requirement)
      : (REQUIREMENT_TYPE_OPTIONS.find((option) => option.value === (row as EditableRow).type)
          ?.label ?? 'Otro');
    return (
      <li key={row.uid} className="space-y-1 py-4 first:pt-0 last:pb-0">
        <p className="break-words text-sm font-semibold text-iwana-primary dark:text-white/90">
          {label}
        </p>
        <p className="flex flex-wrap items-center gap-2 text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
          <Badge variant="neutral">{kind}</Badge>
          {required ? COPY.required : COPY.optional}
          {requirement && canManage ? <span>· {COPY.kept}</span> : null}
        </p>
        {requirement && canManage && becomesOptional(requirement) ? (
          <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
            {COPY.keptOptional}
          </p>
        ) : null}
      </li>
    );
  };

  const editableItem = (row: EditableRow) => {
    const signatureTaken = editable.some(
      (other) => other.uid !== row.uid && other.type === SIGNATURE_TYPE,
    );
    const position = editable.indexOf(row) + 1;
    const labelError = touched[row.uid] && !row.label.trim() ? COPY.labelError : undefined;
    return (
      <li key={row.uid} className="py-4 first:pt-0 last:pb-0">
        <fieldset className="space-y-3">
          <legend className="sr-only">{`${COPY.requirement} ${position}`}</legend>
          <div className="grid gap-3 md:grid-cols-2">
            <Input
              ref={(node) => {
                if (node) inputs.current.set(row.uid, node);
                else inputs.current.delete(row.uid);
              }}
              size="lg"
              label={COPY.requirement}
              value={row.label}
              maxLength={200}
              error={labelError}
              onChange={(event) => update(row.uid, { label: event.target.value })}
              onBlur={() => setTouched((value) => ({ ...value, [row.uid]: true }))}
            />
            <Select
              size="lg"
              label={COPY.kind}
              value={row.type}
              {...(row.type ? {} : { error: COPY.kindError })}
              placeholder="Elige una opción"
              options={REQUIREMENT_TYPE_OPTIONS.filter(
                (option) => option.value !== SIGNATURE_TYPE || !signatureTaken,
              )}
              onChange={(event) => update(row.uid, { type: event.target.value })}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Checkbox
              size="lg"
              label={COPY.required}
              checked={row.required}
              onChange={(event) => update(row.uid, { required: event.target.checked })}
            />
            <Button
              type="button"
              variant="ghost"
              size="lg"
              aria-label={`${COPY.remove} el requisito ${row.label.trim() || position}`}
              onClick={() => remove(row.uid)}
            >
              {COPY.remove}
            </Button>
          </div>
        </fieldset>
      </li>
    );
  };

  return (
    <div className="space-y-6">
      {/* Alineado con el «volver» del marco, que se ve sobre él bajo `xl`. */}
      <Button
        type="button"
        variant="ghost"
        size="lg"
        className="-ml-4"
        onClick={() => guarded(onBack)}
      >
        <ChevronLeft aria-hidden="true" />
        {COPY.back}
      </Button>

      <PageHeader
        title={editorTitle(workType)}
        headingRef={headingRef}
        description={current ? versionLine(current.version) : COPY.noVersion}
      />

      {problem === 'conflict' || (problem && 'loadFailed' in problem) ? (
        <Alert
          ref={problemRef}
          tabIndex={-1}
          variant="warning"
          icon={<CircleAlert />}
          action={
            <Button
              type="button"
              variant="secondary"
              size="lg"
              loading={busy}
              onClick={() => void loadCurrent()}
            >
              {COPY.loadCurrent}
            </Button>
          }
        >
          <AlertTitle>{COPY.conflictTitle}</AlertTitle>
          <AlertDescription>{COPY.conflictText}</AlertDescription>
          {problem === 'conflict' ? null : (
            <AlertDescription>{COPY.loadCurrentError}</AlertDescription>
          )}
        </Alert>
      ) : problem ? (
        <Alert ref={problemRef} tabIndex={-1} variant="error" icon={<CircleAlert />}>
          <AlertDescription>{problem.message}</AlertDescription>
        </Alert>
      ) : null}

      {!canManage ? (
        <>
          <SettingsReadOnlyNotice />
          <Panel title={COPY.requirementsTitle}>
            <ul className="divide-y divide-iwana-neutral-200 dark:divide-dark-border">
              {draft.rows.map(keptItem)}
            </ul>
          </Panel>
        </>
      ) : (
        <form
          id={formId}
          noValidate
          className="space-y-6"
          onSubmit={(event) => {
            event.preventDefault();
            if (!blocked && !busy) setConfirming(true);
          }}
        >
          <Card className="p-4 md:p-5">
            <Input
              size="lg"
              label={COPY.name}
              value={draft.name}
              maxLength={200}
              error={draft.name.trim() ? undefined : COPY.nameError}
              onChange={(event) => setDraft((value) => ({ ...value, name: event.target.value }))}
            />
          </Card>

          <Panel title={COPY.requirementsTitle} description={COPY.limit}>
            <ul className="divide-y divide-iwana-neutral-200 dark:divide-dark-border">
              {draft.rows.map((row) => (isKept(row) ? keptItem(row) : editableItem(row)))}
            </ul>
            <Button
              ref={addRef}
              type="button"
              variant="secondary"
              size="lg"
              className="mt-4"
              disabled={full}
              onClick={add}
            >
              <Plus aria-hidden="true" />
              {COPY.add}
            </Button>
          </Panel>

          <FormActionBar
            pinned={false}
            className="mx-0 rounded-2xl border md:mx-0 md:px-4"
            message={dirty || changes.length > 0 ? COPY.unsaved : ''}
            blocked={blocked}
            summary={
              <ChangeSummary
                items={changes}
                effect={COPY.effect}
                error={changes.length > 0 ? error : undefined}
                errorId={errorId}
              />
            }
            secondary={
              dirty ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="lg"
                  onClick={() => {
                    setDraft(initial);
                    setTouched({});
                    setProblem(null);
                    headingRef.current?.focus();
                  }}
                >
                  {COPY.discard}
                </Button>
              ) : undefined
            }
            primary={
              <Button
                ref={publishRef}
                type="submit"
                size="lg"
                loading={busy && !confirming}
                {...(error ? { 'aria-describedby': errorId } : {})}
              >
                {COPY.publish}
              </Button>
            }
          />
        </form>
      )}

      <ConfirmDialog
        open={confirming}
        onOpenChange={(open) => {
          if (!open && !busy) setConfirming(false);
        }}
        title={confirmTitle(workType)}
        description={COPY.effect}
        confirmLabel={COPY.confirm}
        cancelLabel={COPY.cancel}
        loading={busy}
        onConfirm={() => void publish()}
        returnFocusFallbackRef={headingRef}
      >
        <ChangeSummary items={changes} errorId={`${errorId}-confirm`} />
      </ConfirmDialog>
      {dialog}
    </div>
  );
}
