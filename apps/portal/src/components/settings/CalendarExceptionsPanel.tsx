'use client';

import { useRef, useState, type FormEvent } from 'react';
import { CheckCircle2, CircleAlert, Plus } from 'lucide-react';
import {
  Alert,
  AlertTitle,
  Badge,
  Button,
  Card,
  CardContent,
  Checkbox,
  ConfirmDialog,
  DataList,
  DataListItem,
  DatePicker,
  EmptyState,
  FormSectionTitle,
  Input,
  Panel,
  Select,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TimePicker,
  type SelectOption,
} from '@iwana/ui';
import { organizationApi, type OrganizationBusinessHoursExceptionSnapshot } from '@/lib/api-client';
import { formatDateOnlyEsCo } from '@/lib/format-date';
import type { CalendarSiteOption } from './CalendarSiteHoursPanel';
import { CALENDAR_SETTINGS_COPY } from './mod00-settings-labels';

function normalizeTime(value: string | null): string {
  if (!value) return '';
  return value.slice(0, 5);
}

function toLocalDateValue(date: Date | undefined): string {
  if (!date) {
    return '';
  }

  const year = date.getFullYear();
  const month = `${date.getMonth() + 1}`.padStart(2, '0');
  const day = `${date.getDate()}`.padStart(2, '0');

  return `${year}-${month}-${day}`;
}

function toDateFromLocalDateValue(value: string): Date | undefined {
  const trimmed = value.trim();
  if (!trimmed) {
    return undefined;
  }

  const [year, month, day] = trimmed.split('-').map((segment) => Number(segment));
  if (!year || !month || !day) {
    return undefined;
  }

  return new Date(year, month - 1, day);
}

function getExceptionSiteName(
  exception: OrganizationBusinessHoursExceptionSnapshot,
  sites: CalendarSiteOption[],
): string {
  const site = exception.organizationSiteId
    ? sites.find((candidate) => candidate.id === exception.organizationSiteId)
    : null;

  return site
    ? site.name
    : exception.organizationSiteId
      ? CALENDAR_SETTINGS_COPY.exceptionsSiteUnavailableLabel
      : CALENDAR_SETTINGS_COPY.exceptionsSiteAllLabel;
}

/**
 * Hora de apertura o cierre con su etiqueta y error. `FormField` no sirve aquí: `TimePicker`
 * no recibe `aria-describedby` del envoltorio, así que el error se enlaza con `ariaDescribedBy`.
 */
function ExceptionTimeField({
  id,
  label,
  value,
  error,
  testId,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  error: string | undefined;
  testId: string;
  onChange: (nextValue: string) => void;
}) {
  return (
    <div>
      <label
        htmlFor={id}
        className="block text-sm font-medium text-iwana-primary dark:text-white/90"
      >
        {label}
      </label>
      <TimePicker
        id={id}
        value={value}
        step={5}
        aria-label={label}
        invalid={Boolean(error)}
        aria-describedby={error ? `${id}-error` : undefined}
        onValueChange={onChange}
        data-testid={testId}
      />
      {error ? (
        <p
          id={`${id}-error`}
          role="alert"
          className="mt-1 text-xs text-error-700 dark:text-error-400"
        >
          {error}
        </p>
      ) : null}
    </div>
  );
}

interface Props {
  exceptions: OrganizationBusinessHoursExceptionSnapshot[];
  sites: CalendarSiteOption[];
  canEdit: boolean;
  onCreated: (exception: OrganizationBusinessHoursExceptionSnapshot) => void;
  onDeleted: (id: string) => void;
  className?: string | undefined;
}

interface NewExceptionDraft {
  name: string;
  exceptionDate: string;
  isOpen: boolean;
  isRecurring: boolean;
  opensAt: string;
  closesAt: string;
  organizationSiteId: string;
}

interface ExceptionValidationErrors {
  name?: string;
  exceptionDate?: string;
  opensAt?: string;
  closesAt?: string;
}

const emptyDraft: NewExceptionDraft = {
  name: '',
  exceptionDate: '',
  isOpen: false,
  isRecurring: false,
  opensAt: '',
  closesAt: '',
  organizationSiteId: '',
};

export function CalendarExceptionsPanel({
  exceptions,
  sites,
  canEdit,
  onCreated,
  onDeleted,
  className,
}: Props) {
  const siteOptions: SelectOption[] = [
    { value: '', label: CALENDAR_SETTINGS_COPY.exceptionsSiteAllLabel },
    ...sites.map((site) => ({ value: site.id, label: site.name })),
  ];
  const [newException, setNewException] = useState<NewExceptionDraft>(emptyDraft);
  const [isSaving, setIsSaving] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [validationErrors, setValidationErrors] = useState<ExceptionValidationErrors>({});
  const [exceptionToDelete, setExceptionToDelete] = useState<string | null>(null);
  // Ancla del foco: al eliminar, el botón de la fila desaparece.
  const panelTitleRef = useRef<HTMLHeadingElement>(null);
  const exceptionFormRegionId = 'calendar-exception-form-region';
  const exceptionFormHeadingId = 'calendar-exception-form-heading';
  const exceptionNameId = 'calendar-exception-name';
  const exceptionDateId = 'calendar-exception-date';
  const exceptionSiteId = 'calendar-exception-site';
  const exceptionOpenId = 'calendar-exception-is-open';
  const exceptionRecurringId = 'calendar-exception-is-recurring';
  const exceptionOpensAtId = 'calendar-exception-opens-at';
  const exceptionClosesAtId = 'calendar-exception-closes-at';

  function handleCloseForm() {
    setShowForm(false);
    setNewException(emptyDraft);
    setError(null);
    setValidationErrors({});
  }

  function focusFirstExceptionError(errors: ExceptionValidationErrors) {
    const firstField = errors.name
      ? exceptionNameId
      : errors.exceptionDate
        ? exceptionDateId
        : errors.opensAt
          ? exceptionOpensAtId
          : exceptionClosesAtId;
    requestAnimationFrame(() => document.getElementById(firstField)?.focus());
  }

  async function handleCreate(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    const nextErrors: ExceptionValidationErrors = {};

    if (!newException.name.trim()) nextErrors.name = CALENDAR_SETTINGS_COPY.exceptionsNameRequired;
    if (!newException.exceptionDate) {
      nextErrors.exceptionDate = CALENDAR_SETTINGS_COPY.exceptionsDateRequired;
    }

    if (newException.isOpen && (!newException.opensAt || !newException.closesAt)) {
      if (!newException.opensAt)
        nextErrors.opensAt = CALENDAR_SETTINGS_COPY.exceptionsOpenAtRequired;
      if (!newException.closesAt)
        nextErrors.closesAt = CALENDAR_SETTINGS_COPY.exceptionsCloseAtRequired;
    }

    if (newException.isOpen && newException.opensAt >= newException.closesAt) {
      nextErrors.closesAt = CALENDAR_SETTINGS_COPY.exceptionsOpenHoursOrder;
    }

    if (Object.keys(nextErrors).length > 0) {
      setValidationErrors(nextErrors);
      setError(
        newException.isOpen && (!newException.opensAt || !newException.closesAt)
          ? CALENDAR_SETTINGS_COPY.exceptionsOpenHoursRequired
          : null,
      );
      setFeedback(null);
      focusFirstExceptionError(nextErrors);
      return;
    }

    setIsSaving(true);
    setError(null);
    setValidationErrors({});
    setFeedback(null);

    try {
      const created = await organizationApi.createException({
        exceptionDate: newException.exceptionDate,
        name: newException.name.trim(),
        isOpen: newException.isOpen,
        isRecurring: newException.isRecurring,
        opensAt: newException.isOpen ? newException.opensAt || null : null,
        closesAt: newException.isOpen ? newException.closesAt || null : null,
        organizationSiteId: newException.organizationSiteId || null,
      });
      onCreated(created);
      setNewException(emptyDraft);
      setShowForm(false);
      setFeedback(CALENDAR_SETTINGS_COPY.exceptionsCreated);
    } catch {
      setError(CALENDAR_SETTINGS_COPY.exceptionsCreateError);
    } finally {
      setIsSaving(false);
    }
  }

  async function handleDeleteConfirmed(id: string) {
    setIsSaving(true);
    setError(null);
    setFeedback(null);

    try {
      await organizationApi.deleteException(id);
      onDeleted(id);
      setFeedback(CALENDAR_SETTINGS_COPY.exceptionsDeleted);
      requestAnimationFrame(() => panelTitleRef.current?.focus());
    } catch {
      setError(CALENDAR_SETTINGS_COPY.exceptionsDeleteError);
    } finally {
      setIsSaving(false);
    }
  }

  function handleDelete(id: string) {
    setExceptionToDelete(id);
  }

  return (
    <>
      <Panel
        {...(className ? { className } : {})}
        titleRef={panelTitleRef}
        title={CALENDAR_SETTINGS_COPY.exceptionsTitle}
        description={CALENDAR_SETTINGS_COPY.exceptionsDescription}
      >
        <div className="space-y-4">
          <FormSectionTitle>{CALENDAR_SETTINGS_COPY.exceptionsEyebrow}</FormSectionTitle>
          {feedback ? (
            <Alert variant="success" icon={<CheckCircle2 />}>
              <AlertTitle>{feedback}</AlertTitle>
            </Alert>
          ) : null}
          {error ? (
            <Alert variant="error" live="assertive" icon={<CircleAlert />}>
              <AlertTitle>{error}</AlertTitle>
            </Alert>
          ) : null}

          {exceptions.length === 0 ? (
            <EmptyState
              variant="block"
              title={CALENDAR_SETTINGS_COPY.exceptionsEmptyTitle}
              message={CALENDAR_SETTINGS_COPY.exceptionsEmptyDescription}
            />
          ) : (
            <>
              <div data-testid="exceptions-desktop-table" className="@max-xl/settings:hidden">
                <Card padding="none" className="overflow-hidden">
                  <Table caption={`${CALENDAR_SETTINGS_COPY.exceptionsTitle} · tabla`}>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{CALENDAR_SETTINGS_COPY.exceptionsTableNameColumn}</TableHead>
                        <TableHead>{CALENDAR_SETTINGS_COPY.exceptionsTableDateColumn}</TableHead>
                        <TableHead>{CALENDAR_SETTINGS_COPY.exceptionsTableStatusColumn}</TableHead>
                        <TableHead>{CALENDAR_SETTINGS_COPY.exceptionsTableSiteColumn}</TableHead>
                        {canEdit ? (
                          <TableHead>
                            {CALENDAR_SETTINGS_COPY.eventualitiesTableActionsColumn}
                          </TableHead>
                        ) : null}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {exceptions.map((exc) => {
                        const excSiteName = getExceptionSiteName(exc, sites);

                        return (
                          <TableRow key={exc.id}>
                            <TableCell rowHeader>
                              <div className="flex flex-wrap items-center gap-2">
                                <span>{exc.name}</span>
                                {exc.isRecurring ? (
                                  <Badge variant="neutral">
                                    {CALENDAR_SETTINGS_COPY.exceptionsRecurringBadge}
                                  </Badge>
                                ) : null}
                              </div>
                            </TableCell>
                            <TableCell mono>{formatDateOnlyEsCo(exc.exceptionDate)}</TableCell>
                            <TableCell>
                              {exc.isOpen ? (
                                <Badge variant="success">
                                  {CALENDAR_SETTINGS_COPY.exceptionsOpenStatus}{' '}
                                  <span className="font-mono tabular-nums">
                                    {exc.opensAt
                                      ? `${normalizeTime(exc.opensAt)} – ${normalizeTime(exc.closesAt)}`
                                      : ''}
                                  </span>
                                </Badge>
                              ) : (
                                <Badge variant="error">
                                  {CALENDAR_SETTINGS_COPY.exceptionsClosedStatus}
                                </Badge>
                              )}
                            </TableCell>
                            <TableCell>{excSiteName}</TableCell>
                            {canEdit ? (
                              <TableCell>
                                <Button
                                  type="button"
                                  variant="secondary"
                                  size="lg"
                                  onClick={() => void handleDelete(exc.id)}
                                  disabled={isSaving}
                                >
                                  {CALENDAR_SETTINGS_COPY.exceptionsDeleteAction}
                                </Button>
                              </TableCell>
                            ) : null}
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </Card>
              </div>
              <div data-testid="exceptions-mobile-list">
                <DataList
                  label={`${CALENDAR_SETTINGS_COPY.exceptionsTitle} · lista`}
                  className="md:block @xl/settings:hidden"
                >
                  {exceptions.map((exc) => (
                    <DataListItem
                      key={exc.id}
                      title={exc.name}
                      actions={
                        canEdit ? (
                          <Button
                            type="button"
                            variant="secondary"
                            size="lg"
                            onClick={() => void handleDelete(exc.id)}
                            disabled={isSaving}
                            data-testid={`delete-exception-mobile-${exc.id}`}
                          >
                            {CALENDAR_SETTINGS_COPY.exceptionsDeleteAction}
                          </Button>
                        ) : undefined
                      }
                      meta={
                        <>
                          {exc.isRecurring ? (
                            <Badge variant="neutral">
                              {CALENDAR_SETTINGS_COPY.exceptionsRecurringBadge}
                            </Badge>
                          ) : null}
                          {exc.isOpen ? (
                            <Badge variant="success">
                              {CALENDAR_SETTINGS_COPY.exceptionsOpenStatus}
                            </Badge>
                          ) : (
                            <Badge variant="error">
                              {CALENDAR_SETTINGS_COPY.exceptionsClosedStatus}
                            </Badge>
                          )}
                        </>
                      }
                      fields={[
                        {
                          label: CALENDAR_SETTINGS_COPY.exceptionsTableDateColumn,
                          value: formatDateOnlyEsCo(exc.exceptionDate),
                          numeric: true,
                        },
                        {
                          label: CALENDAR_SETTINGS_COPY.exceptionsTableStatusColumn,
                          value:
                            exc.isOpen && exc.opensAt
                              ? `${normalizeTime(exc.opensAt)} – ${normalizeTime(exc.closesAt)}`
                              : exc.isOpen
                                ? CALENDAR_SETTINGS_COPY.exceptionsOpenStatus
                                : CALENDAR_SETTINGS_COPY.exceptionsClosedStatus,
                        },
                        {
                          label: CALENDAR_SETTINGS_COPY.exceptionsTableSiteColumn,
                          value: getExceptionSiteName(exc, sites),
                        },
                      ]}
                    />
                  ))}
                </DataList>
              </div>
            </>
          )}

          {canEdit ? (
            <div className="space-y-3 border-t border-line-subtle pt-4">
              <Card variant="soft" density="compact">
                <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <FormSectionTitle id={exceptionFormHeadingId}>
                      {CALENDAR_SETTINGS_COPY.exceptionsCreateTitle}
                    </FormSectionTitle>
                    <p className="mt-1 text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                      {CALENDAR_SETTINGS_COPY.exceptionsFormDescription}
                    </p>
                  </div>
                  {!showForm ? (
                    <Button
                      type="button"
                      variant="secondary"
                      size="lg"
                      aria-expanded={false}
                      aria-controls={exceptionFormRegionId}
                      onClick={() => setShowForm(true)}
                    >
                      <Plus aria-hidden={true} />
                      {CALENDAR_SETTINGS_COPY.exceptionsShowFormAction}
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      variant="ghost"
                      size="lg"
                      aria-expanded={true}
                      aria-controls={exceptionFormRegionId}
                      onClick={handleCloseForm}
                    >
                      {CALENDAR_SETTINGS_COPY.exceptionsHideFormAction}
                    </Button>
                  )}
                </CardContent>
              </Card>

              {showForm ? (
                <form
                  id={exceptionFormRegionId}
                  aria-labelledby={exceptionFormHeadingId}
                  data-testid="exception-form"
                  onSubmit={(event) => void handleCreate(event)}
                >
                  <Card variant="soft" density="compact">
                    <CardContent className="space-y-4">
                      <div className="grid gap-3 sm:grid-cols-2 @3xl/settings:grid-cols-3">
                        <Input
                          id={exceptionNameId}
                          name={exceptionNameId}
                          type="text"
                          label={CALENDAR_SETTINGS_COPY.exceptionsNameLabel}
                          error={validationErrors.name}
                          placeholder={CALENDAR_SETTINGS_COPY.exceptionsNamePlaceholder}
                          value={newException.name}
                          onChange={(e) =>
                            setNewException((prev) => ({ ...prev, name: e.target.value }))
                          }
                        />
                        <DatePicker
                          id={exceptionDateId}
                          name={exceptionDateId}
                          label={CALENDAR_SETTINGS_COPY.exceptionsDateLabel}
                          error={validationErrors.exceptionDate}
                          placeholder="dd/mm/aaaa"
                          value={toDateFromLocalDateValue(newException.exceptionDate)}
                          onChange={(date) =>
                            setNewException((prev) => ({
                              ...prev,
                              exceptionDate: toLocalDateValue(date),
                            }))
                          }
                          className="w-full"
                        />
                        <Select
                          id={exceptionSiteId}
                          name={exceptionSiteId}
                          label={CALENDAR_SETTINGS_COPY.exceptionsSiteLabel}
                          value={newException.organizationSiteId}
                          onChange={(e) =>
                            setNewException((prev) => ({
                              ...prev,
                              organizationSiteId: e.target.value,
                            }))
                          }
                          options={siteOptions}
                        />
                        <div className="flex flex-wrap items-center gap-3 self-end">
                          <Checkbox
                            id={exceptionOpenId}
                            name={exceptionOpenId}
                            label={CALENDAR_SETTINGS_COPY.exceptionsOpenLabel}
                            checked={newException.isOpen}
                            onChange={(e) =>
                              setNewException((prev) => ({ ...prev, isOpen: e.target.checked }))
                            }
                          />
                          <Checkbox
                            id={exceptionRecurringId}
                            name={exceptionRecurringId}
                            label={CALENDAR_SETTINGS_COPY.exceptionsRecurringLabel}
                            checked={newException.isRecurring}
                            onChange={(e) =>
                              setNewException((prev) => ({
                                ...prev,
                                isRecurring: e.target.checked,
                              }))
                            }
                          />
                        </div>
                        {newException.isOpen ? (
                          <>
                            <ExceptionTimeField
                              id={exceptionOpensAtId}
                              label={CALENDAR_SETTINGS_COPY.exceptionsOpensAtLabel}
                              value={newException.opensAt}
                              error={validationErrors.opensAt}
                              testId="exception-opens-at"
                              onChange={(nextValue) =>
                                setNewException((prev) => ({ ...prev, opensAt: nextValue }))
                              }
                            />
                            <ExceptionTimeField
                              id={exceptionClosesAtId}
                              label={CALENDAR_SETTINGS_COPY.exceptionsClosesAtLabel}
                              value={newException.closesAt}
                              error={validationErrors.closesAt}
                              testId="exception-closes-at"
                              onChange={(nextValue) =>
                                setNewException((prev) => ({ ...prev, closesAt: nextValue }))
                              }
                            />
                            <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400 sm:col-span-2">
                              {CALENDAR_SETTINGS_COPY.exceptionsOpenHoursHelper}
                            </p>
                          </>
                        ) : null}
                      </div>
                      <div className="flex justify-end">
                        <Button type="submit" size="lg" disabled={isSaving}>
                          <Plus aria-hidden={true} />
                          {CALENDAR_SETTINGS_COPY.exceptionsCreateAction}
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                </form>
              ) : null}
            </div>
          ) : null}
        </div>
      </Panel>

      <ConfirmDialog
        open={exceptionToDelete !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            setExceptionToDelete(null);
          }
        }}
        title={CALENDAR_SETTINGS_COPY.exceptionsDeleteConfirm}
        description={CALENDAR_SETTINGS_COPY.exceptionsDeleteDialogDescription}
        confirmLabel={CALENDAR_SETTINGS_COPY.exceptionsDeleteAction}
        tone="destructive"
        onConfirm={() => {
          const id = exceptionToDelete;
          setExceptionToDelete(null);
          if (id) {
            void handleDeleteConfirmed(id);
          }
        }}
      />
    </>
  );
}
