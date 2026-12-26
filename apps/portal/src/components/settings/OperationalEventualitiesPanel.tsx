'use client';

import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Alert,
  AlertDescription,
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
  FormField,
  Input,
  Select,
  SkeletonBlock,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TablePageSizeSelect,
  TablePager,
  TableRow,
  TimePicker,
  type SelectOption,
} from '@iwana/ui';
import { CheckCircle2, CircleAlert, Info, TriangleAlert } from 'lucide-react';
import type { ListMeta } from '@iwana/shared';
import {
  wfmApi,
  usersApi,
  type OperationalEventuality,
  type OperationalEventualityType,
  type OperationalEventualityStatus,
  type CreateOperationalEventualityDto,
  type InternalUser,
  type ListUsersResponse,
} from '@/lib/api-client';
import {
  CompanyZoneScope,
  CompanyZoneStatus,
  useCompanyZoneState,
} from '@/components/shared/company-zone';
import {
  dateTimeLocalToExactZonedIso,
  formatInstant,
  NONEXISTENT_TIME_MESSAGE,
  TIME_UNAVAILABLE_LABEL,
} from '@/lib/agenda-time';
import { EMPTY_LIST_META, listPageWindow, normalizeListMeta } from '@/lib/list-meta';
import { PORTAL_DEFAULT_PAGE_SIZE } from '@/lib/portal-page-size';
import { useTableQueryState } from '@/lib/use-table-query-state';
import { SettingsSectionPanel } from './SettingsSectionPanel';
import {
  CALENDAR_SETTINGS_COPY,
  OPERATIONAL_EVENTUALITY_STATUS_LABELS,
  OPERATIONAL_EVENTUALITY_TYPE_LABELS,
} from './mod00-settings-labels';

const EVENTUALITIES_RESOURCE = { singular: 'eventualidad', plural: 'eventualidades' } as const;
const EVENTUALITIES_NAMESPACE = 'eventualities';

const STATUS_BADGE_VARIANTS: Record<
  OperationalEventualityStatus,
  'warning' | 'success' | 'neutral'
> = {
  pending: 'warning',
  confirmed: 'success',
  cancelled: 'neutral',
};

interface EmptyDraft {
  userId: string;
  type: OperationalEventualityType | '';
  startsAt: string;
  endsAt: string;
  reason: string;
  origin: string;
  requiresHrReview: boolean;
}

const EMPTY_DRAFT: EmptyDraft = {
  userId: '',
  type: '',
  startsAt: '',
  endsAt: '',
  reason: '',
  origin: '',
  requiresHrReview: false,
};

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

  const [yearPart, monthPart, dayPart] = trimmed.split('-');
  if (!yearPart || !monthPart || !dayPart) {
    return undefined;
  }

  const year = Number(yearPart);
  const month = Number(monthPart);
  const day = Number(dayPart);

  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return undefined;
  }

  return new Date(year, month - 1, day);
}

function getLocalDatePart(value: string): string {
  const [datePart = ''] = value.split('T');
  return /^\d{4}-\d{2}-\d{2}$/.test(datePart) ? datePart : '';
}

function getLocalTimePart(value: string): string {
  const [, timePart = ''] = value.split('T');
  return /^\d{2}:\d{2}$/.test(timePart) ? timePart : '';
}

function mergeLocalDateTimeValue(datePart: string, timePart: string): string {
  if (!datePart && !timePart) {
    return '';
  }

  if (!datePart) {
    return '';
  }

  return timePart ? `${datePart}T${timePart}` : datePart;
}

function isCompleteLocalDateTime(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value);
}

interface Props {
  /** Alta, cambio de estado y baja (`wfm.eventualities.manage`). */
  canEdit: boolean;
  /** Listado (`wfm.dispatch.read`); sin él no se consulta. */
  canRead: boolean;
}

export function OperationalEventualitiesPanel({ canEdit, canRead }: Props) {
  if (!canRead) {
    return (
      <SettingsSectionPanel
        headingLevel={2}
        title={CALENDAR_SETTINGS_COPY.eventualitiesTitle}
        description={CALENDAR_SETTINGS_COPY.eventualitiesDescription}
      >
        <Alert variant="neutral" icon={<Info />}>
          <AlertTitle>
            Tu acceso actual no incluye consultar las eventualidades operativas.
          </AlertTitle>
        </Alert>
      </SettingsSectionPanel>
    );
  }

  return (
    <Suspense
      fallback={
        <SettingsSectionPanel
          headingLevel={2}
          title={CALENDAR_SETTINGS_COPY.eventualitiesTitle}
          description={CALENDAR_SETTINGS_COPY.eventualitiesDescription}
        >
          <SkeletonBlock className="h-48" />
        </SettingsSectionPanel>
      }
    >
      {/* Una sola lectura de la zona de la empresa para el listado y el alta. */}
      <CompanyZoneScope>
        <OperationalEventualitiesPanelInner canEdit={canEdit} />
      </CompanyZoneScope>
    </Suspense>
  );
}

function OperationalEventualitiesPanelInner({ canEdit }: Omit<Props, 'canRead'>) {
  const zoneState = useCompanyZoneState();
  const timeZone = zoneState.status === 'ready' ? zoneState.timeZone : null;
  const [items, setItems] = useState<OperationalEventuality[]>([]);
  const [meta, setMeta] = useState<ListMeta>(EMPTY_LIST_META);
  const [users, setUsers] = useState<InternalUser[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [usersUnavailable, setUsersUnavailable] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [draft, setDraft] = useState<EmptyDraft>(EMPTY_DRAFT);
  const [validationErrors, setValidationErrors] = useState<
    Partial<Record<'userId' | 'type' | 'startsAt' | 'endsAt', string>>
  >({});
  const [pendingActionId, setPendingActionId] = useState<string | null>(null);
  const [eventualityToDelete, setEventualityToDelete] = useState<string | null>(null);
  const anchorRef = useRef<HTMLDivElement>(null);
  const hasLoadedOnceRef = useRef(false);
  const loadRequestIdRef = useRef(0);
  const usersRequestIdRef = useRef(0);
  const eventualityFormRegionId = 'operational-eventuality-form-region';
  const eventualityFormHeadingId = 'operational-eventuality-form-heading';
  const eventualityUserId = 'eventuality-user-id';
  const eventualityTypeId = 'eventuality-type-id';
  const eventualityStartsAtId = 'eventuality-starts-at-id';
  const eventualityEndsAtId = 'eventuality-ends-at-id';
  const eventualityReasonId = 'eventuality-reason-id';
  const eventualityOriginId = 'eventuality-origin-id';

  const { page, pageSize, setPage, setPageSize, setQuery } = useTableQueryState({
    namespace: EVENTUALITIES_NAMESPACE,
    defaultPageSize: PORTAL_DEFAULT_PAGE_SIZE,
  });

  const canOpenCreateForm =
    canEdit && !isLoading && !loadFailed && !usersUnavailable && users.length > 0;
  const userOptions = useMemo<SelectOption[]>(
    () => [
      { value: '', label: CALENDAR_SETTINGS_COPY.eventualitiesUserPlaceholder },
      ...users.map((user) => ({
        value: user.id,
        label:
          user.firstName && user.lastName
            ? `${user.firstName} ${user.lastName}`
            : (user.email ?? user.id),
      })),
    ],
    [users],
  );
  const eventualityTypeOptions = useMemo<SelectOption[]>(
    () => [
      { value: '', label: CALENDAR_SETTINGS_COPY.eventualitiesTypePlaceholder },
      ...(Object.keys(OPERATIONAL_EVENTUALITY_TYPE_LABELS) as OperationalEventualityType[]).map(
        (key) => ({
          value: key,
          label: OPERATIONAL_EVENTUALITY_TYPE_LABELS[key],
        }),
      ),
    ],
    [],
  );

  const loadUsers = useCallback(async () => {
    const requestId = usersRequestIdRef.current + 1;
    usersRequestIdRef.current = requestId;
    try {
      const usersResult = await usersApi.list();
      const usersData = usersResult as ListUsersResponse | InternalUser[];
      if (usersRequestIdRef.current !== requestId) return;
      setUsers(
        Array.isArray(usersData) ? usersData : ((usersData as ListUsersResponse).data ?? []),
      );
      setUsersUnavailable(false);
    } catch {
      if (usersRequestIdRef.current === requestId) setUsersUnavailable(true);
    }
  }, []);

  const loadPage = useCallback(
    async (opts?: { soft?: boolean; withUsers?: boolean }) => {
      const requestId = loadRequestIdRef.current + 1;
      loadRequestIdRef.current = requestId;
      const soft = opts?.soft === true && hasLoadedOnceRef.current;
      const requestedPage = page;
      if (soft) {
        setIsRefreshing(true);
      } else {
        setIsLoading(true);
      }
      setError(null);
      setLoadFailed(false);

      try {
        const itemsPromise = wfmApi.operationalEventualities.list({
          page: requestedPage,
          limit: pageSize,
        });
        const usersPromise = opts?.withUsers ? loadUsers() : Promise.resolve();
        const [itemsResult] = await Promise.allSettled([itemsPromise, usersPromise]);

        if (loadRequestIdRef.current !== requestId) return;
        if (itemsResult.status === 'rejected') throw itemsResult.reason;

        const nextMeta = normalizeListMeta(itemsResult.value.meta, {
          dataLength: itemsResult.value.data.length,
          limit: pageSize,
        });
        // sortableFields: [] — no inventar orden.
        const totalPages = nextMeta.totalPages ?? 0;

        if (itemsResult.value.data.length === 0 && requestedPage > 1 && nextMeta.total > 0) {
          setQuery({ page: Math.max(1, totalPages || requestedPage - 1) }, { history: 'replace' });
          return;
        }

        setItems(itemsResult.value.data);
        setMeta(nextMeta);
        hasLoadedOnceRef.current = true;
        setLoadFailed(false);
      } catch {
        if (loadRequestIdRef.current !== requestId) return;
        setLoadFailed(true);
        setError(CALENDAR_SETTINGS_COPY.eventualitiesLoadError);
      } finally {
        if (loadRequestIdRef.current === requestId) {
          setIsLoading(false);
          setIsRefreshing(false);
        }
      }
    },
    [loadUsers, page, pageSize, setQuery],
  );

  useEffect(() => {
    void loadPage({ withUsers: !hasLoadedOnceRef.current });
  }, [loadPage]);

  function updateDraft<K extends keyof EmptyDraft>(key: K, value: EmptyDraft[K]) {
    setDraft((prev) => ({ ...prev, [key]: value }));
    if (key === 'userId' || key === 'type' || key === 'startsAt' || key === 'endsAt') {
      setValidationErrors((current) => ({ ...current, [key]: undefined }));
    }
  }

  function handleCloseForm() {
    setShowForm(false);
    setDraft(EMPTY_DRAFT);
    setValidationErrors({});
    setError(null);
  }

  async function handleCreate(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    const nextErrors: Partial<Record<'userId' | 'type' | 'startsAt' | 'endsAt', string>> = {};
    if (!draft.userId) nextErrors.userId = CALENDAR_SETTINGS_COPY.eventualitiesValidationRequired;
    if (!draft.type) nextErrors.type = CALENDAR_SETTINGS_COPY.eventualitiesValidationRequired;
    if (!isCompleteLocalDateTime(draft.startsAt)) {
      nextErrors.startsAt = CALENDAR_SETTINGS_COPY.eventualitiesValidationRequired;
    }
    if (!isCompleteLocalDateTime(draft.endsAt)) {
      nextErrors.endsAt = CALENDAR_SETTINGS_COPY.eventualitiesValidationRequired;
    }
    if (draft.startsAt && draft.endsAt && draft.startsAt >= draft.endsAt) {
      nextErrors.endsAt = CALENDAR_SETTINGS_COPY.eventualitiesValidationDates;
    }

    if (Object.keys(nextErrors).length > 0) {
      setValidationErrors(nextErrors);
      setError(null);
      const firstField = (['userId', 'type', 'startsAt', 'endsAt'] as const).find(
        (field) => nextErrors[field],
      );
      requestAnimationFrame(() => {
        if (firstField)
          document
            .getElementById(
              firstField === 'startsAt'
                ? eventualityStartsAtId
                : firstField === 'endsAt'
                  ? eventualityEndsAtId
                  : firstField === 'userId'
                    ? eventualityUserId
                    : eventualityTypeId,
            )
            ?.focus();
      });
      return;
    }

    // Las horas se escriben en la zona de la empresa; sin ella no se guarda nada.
    if (!timeZone) return;
    const startsAtIso = dateTimeLocalToExactZonedIso(draft.startsAt, timeZone);
    const endsAtIso = dateTimeLocalToExactZonedIso(draft.endsAt, timeZone);
    if (!startsAtIso || !endsAtIso) {
      // Una fecha y hora inexistentes (p. ej. el salto del cambio de horario) se avisan en el campo y no se envían.
      setValidationErrors({
        ...(startsAtIso ? {} : { startsAt: NONEXISTENT_TIME_MESSAGE }),
        ...(endsAtIso ? {} : { endsAt: NONEXISTENT_TIME_MESSAGE }),
      });
      setError(null);
      return;
    }

    setValidationErrors({});
    setError(null);
    setFeedback(null);
    setIsSaving(true);
    try {
      const dto: CreateOperationalEventualityDto = {
        userId: draft.userId,
        type: draft.type as OperationalEventualityType,
        startsAt: startsAtIso,
        endsAt: endsAtIso,
        reason: draft.reason.trim() || null,
        origin: draft.origin.trim() || null,
        requiresHrReview: draft.requiresHrReview,
      };
      await wfmApi.operationalEventualities.create(dto);
      setDraft(EMPTY_DRAFT);
      setValidationErrors({});
      setShowForm(false);
      setFeedback(CALENDAR_SETTINGS_COPY.eventualitiesCreated);
      await loadPage({ soft: true });
    } catch {
      setError(CALENDAR_SETTINGS_COPY.eventualitiesCreateError);
    } finally {
      setIsSaving(false);
    }
  }

  async function handleUpdateStatus(id: string, status: OperationalEventualityStatus) {
    setError(null);
    setFeedback(null);
    setPendingActionId(id);

    try {
      const updated = await wfmApi.operationalEventualities.updateStatus(id, { status });
      setItems((prev) =>
        prev.map((item) => (item.id === id ? (updated as OperationalEventuality) : item)),
      );
      setFeedback(
        status === 'confirmed'
          ? CALENDAR_SETTINGS_COPY.eventualitiesConfirmed
          : CALENDAR_SETTINGS_COPY.eventualitiesCancelled,
      );
    } catch {
      setError(CALENDAR_SETTINGS_COPY.eventualitiesStatusError);
    } finally {
      setPendingActionId((current) => (current === id ? null : current));
    }
  }

  async function handleDeleteConfirmed(id: string) {
    setError(null);
    setFeedback(null);
    setPendingActionId(id);

    try {
      await wfmApi.operationalEventualities.delete(id);
      setFeedback(CALENDAR_SETTINGS_COPY.eventualitiesDeleted);
      await loadPage({ soft: true });
      // La fila eliminada ya no existe: el foco no se pierde en `body`.
      anchorRef.current?.focus();
    } catch {
      setError(CALENDAR_SETTINGS_COPY.eventualitiesDeleteError);
    } finally {
      setPendingActionId((current) => (current === id ? null : current));
    }
  }

  function handleDelete(id: string) {
    setEventualityToDelete(id);
  }

  function getUserName(userId: string): string {
    const found = users.find((u) => u.id === userId);
    return found
      ? found.firstName && found.lastName
        ? `${found.firstName} ${found.lastName}`
        : (found.email ?? userId)
      : CALENDAR_SETTINGS_COPY.eventualitiesUnknownUserLabel;
  }

  function formatDateLocal(iso: string): string {
    if (!timeZone) return TIME_UNAVAILABLE_LABEL;
    try {
      return formatInstant(iso, timeZone, {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return iso;
    }
  }

  const pageCount = meta.totalPages ?? (meta.total > 0 ? 1 : 0);
  const effectivePage = meta.page ?? page;
  const { from, to } = listPageWindow({
    page: effectivePage,
    limit: meta.limit || pageSize,
    total: meta.total,
  });
  const randomAccess = meta.capabilities.randomAccess;
  const showPager = randomAccess && !isLoading && !loadFailed && meta.total > 0;
  const showPageSize = showPager && randomAccess && meta.total > Math.min(...[10, 20, 50]);

  function updateDraftDateTimeField(
    key: 'startsAt' | 'endsAt',
    part: 'date' | 'time',
    nextValue: Date | undefined | string,
  ) {
    const currentValue = draft[key];
    const nextDatePart =
      part === 'date'
        ? toLocalDateValue(nextValue as Date | undefined)
        : getLocalDatePart(currentValue);
    const nextTimePart =
      part === 'time' ? String(nextValue ?? '').trim() : getLocalTimePart(currentValue);

    updateDraft(key, mergeLocalDateTimeValue(nextDatePart, nextTimePart));
  }

  function renderRowActions(item: OperationalEventuality, variant: 'row' | 'mobile') {
    const testIdSuffix = variant === 'mobile' ? `mobile-${item.id}` : item.id;
    if (item.status === 'pending') {
      return (
        <>
          <Button
            type="button"
            variant="ghost"
            size="lg"
            onClick={() => void handleUpdateStatus(item.id, 'confirmed')}
            disabled={pendingActionId === item.id}
            data-testid={`confirm-eventuality-${testIdSuffix}`}
          >
            {CALENDAR_SETTINGS_COPY.eventualitiesConfirmAction}
          </Button>
          <Button
            type="button"
            variant="softDestructive"
            size="lg"
            onClick={() => void handleUpdateStatus(item.id, 'cancelled')}
            disabled={pendingActionId === item.id}
            data-testid={`cancel-eventuality-${testIdSuffix}`}
          >
            {CALENDAR_SETTINGS_COPY.eventualitiesCancelAction}
          </Button>
        </>
      );
    }
    return (
      <Button
        type="button"
        variant="softDestructive"
        size="lg"
        onClick={() => handleDelete(item.id)}
        disabled={pendingActionId === item.id}
        data-testid={`delete-eventuality-${testIdSuffix}`}
      >
        {CALENDAR_SETTINGS_COPY.eventualitiesDeleteAction}
      </Button>
    );
  }

  function renderDateTimeField(
    field: 'startsAt' | 'endsAt',
    ids: { date: string },
    labels: { label: string; timeTestId: string },
  ) {
    const fieldError = validationErrors[field];
    return (
      <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_9rem] sm:items-end">
        <DatePicker
          id={ids.date}
          label={labels.label}
          {...(fieldError ? { error: fieldError, errorOrigin: 'submit' as const } : {})}
          placeholder="dd/mm/aaaa"
          value={toDateFromLocalDateValue(getLocalDatePart(draft[field]))}
          onChange={(date) => updateDraftDateTimeField(field, 'date', date)}
          className="w-full"
        />
        <TimePicker
          id={`${ids.date}-time`}
          value={getLocalTimePart(draft[field])}
          step={5}
          aria-label={`${labels.label} · hora`}
          invalid={Boolean(fieldError)}
          aria-describedby={fieldError ? `${ids.date}-error` : undefined}
          onValueChange={(nextValue) => updateDraftDateTimeField(field, 'time', nextValue)}
          data-testid={labels.timeTestId}
        />
      </div>
    );
  }

  return (
    <>
      <SettingsSectionPanel
        headingLevel={2}
        eyebrow={CALENDAR_SETTINGS_COPY.eventualitiesEyebrow}
        title={CALENDAR_SETTINGS_COPY.eventualitiesTitle}
        description={CALENDAR_SETTINGS_COPY.eventualitiesDescription}
      >
        <div ref={anchorRef} tabIndex={-1} className="space-y-4 outline-none">
          {feedback ? (
            <Alert variant="success" icon={<CheckCircle2 />}>
              <AlertTitle>{feedback}</AlertTitle>
            </Alert>
          ) : null}
          {error ? (
            <Alert
              variant="error"
              live="assertive"
              icon={<CircleAlert />}
              action={
                loadFailed ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="lg"
                    onClick={() => void loadPage({ soft: true, withUsers: false })}
                  >
                    {CALENDAR_SETTINGS_COPY.calendarRetryAction}
                  </Button>
                ) : undefined
              }
            >
              <AlertTitle>{error}</AlertTitle>
            </Alert>
          ) : null}
          {usersUnavailable ? (
            <Alert
              variant="warning"
              icon={<TriangleAlert />}
              action={
                <Button
                  type="button"
                  variant="secondary"
                  size="lg"
                  onClick={() => void loadUsers()}
                >
                  {CALENDAR_SETTINGS_COPY.eventualitiesDirectoryRetryAction}
                </Button>
              }
            >
              <AlertTitle>{CALENDAR_SETTINGS_COPY.eventualitiesUsersUnavailableTitle}</AlertTitle>
              <AlertDescription>
                {CALENDAR_SETTINGS_COPY.eventualitiesUsersUnavailableDescription}
              </AlertDescription>
            </Alert>
          ) : null}
          {!isLoading && !loadFailed && !randomAccess ? (
            <Alert variant="warning" icon={<TriangleAlert />}>
              <AlertTitle>{CALENDAR_SETTINGS_COPY.eventualitiesCursorUnavailable}</AlertTitle>
            </Alert>
          ) : null}

          {isLoading ? (
            <SkeletonBlock className="h-48" />
          ) : loadFailed ? null : items.length === 0 ? (
            <EmptyState
              variant="block"
              title={CALENDAR_SETTINGS_COPY.eventualitiesEmptyTitle}
              message={CALENDAR_SETTINGS_COPY.eventualitiesEmptyDescription}
            />
          ) : (
            <div className="space-y-3">
              <Table
                caption={CALENDAR_SETTINGS_COPY.eventualitiesTitle}
                // La tabla (~930 px) solo cabe a una columna desde 1024; a dos (6xl), tarjetas.
                className="@max-5xl/settings:hidden @6xl/settings:hidden"
                busy={isRefreshing}
                busyLabel="Actualizando cambios puntuales…"
              >
                <TableHeader>
                  <TableRow>
                    <TableHead>{CALENDAR_SETTINGS_COPY.eventualitiesTableUserColumn}</TableHead>
                    <TableHead>{CALENDAR_SETTINGS_COPY.eventualitiesTableTypeColumn}</TableHead>
                    <TableHead>{CALENDAR_SETTINGS_COPY.eventualitiesTableStartsAtColumn}</TableHead>
                    <TableHead>{CALENDAR_SETTINGS_COPY.eventualitiesTableEndsAtColumn}</TableHead>
                    <TableHead>{CALENDAR_SETTINGS_COPY.eventualitiesTableStatusColumn}</TableHead>
                    {canEdit && (
                      <TableHead>
                        {CALENDAR_SETTINGS_COPY.eventualitiesTableActionsColumn}
                      </TableHead>
                    )}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {items.map((item) => (
                    <TableRow key={item.id}>
                      <TableCell>{getUserName(item.userId)}</TableCell>
                      <TableCell>
                        {OPERATIONAL_EVENTUALITY_TYPE_LABELS[item.type] ?? item.type}
                      </TableCell>
                      <TableCell mono className="whitespace-nowrap">
                        {formatDateLocal(item.startsAt)}
                      </TableCell>
                      <TableCell mono className="whitespace-nowrap">
                        {formatDateLocal(item.endsAt)}
                      </TableCell>
                      <TableCell>
                        <Badge variant={STATUS_BADGE_VARIANTS[item.status]}>
                          {OPERATIONAL_EVENTUALITY_STATUS_LABELS[item.status] ?? item.status}
                        </Badge>
                      </TableCell>
                      {canEdit && (
                        <TableCell>
                          <div className="flex items-center gap-2">
                            {renderRowActions(item, 'row')}
                          </div>
                        </TableCell>
                      )}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <DataList
                label={`${CALENDAR_SETTINGS_COPY.eventualitiesTitle} · lista`}
                className="md:block @5xl/settings:hidden @6xl/settings:block"
              >
                {items.map((item) => (
                  <DataListItem
                    key={item.id}
                    title={getUserName(item.userId)}
                    subtitle={OPERATIONAL_EVENTUALITY_TYPE_LABELS[item.type] ?? item.type}
                    meta={
                      <>
                        <Badge variant={STATUS_BADGE_VARIANTS[item.status]}>
                          {OPERATIONAL_EVENTUALITY_STATUS_LABELS[item.status] ?? item.status}
                        </Badge>
                        {canEdit ? renderRowActions(item, 'mobile') : null}
                      </>
                    }
                    fields={[
                      {
                        label: CALENDAR_SETTINGS_COPY.eventualitiesMobileScheduleLabel,
                        // Sin `numeric`: un rango no cabe sin partirse en un celular.
                        value: (
                          <span className="font-mono tabular-nums">
                            {formatDateLocal(item.startsAt)} — {formatDateLocal(item.endsAt)}
                          </span>
                        ),
                      },
                      {
                        label: CALENDAR_SETTINGS_COPY.eventualitiesMobileScopeLabel,
                        value: item.organizationSiteId
                          ? CALENDAR_SETTINGS_COPY.eventualitiesMobileScopeSite
                          : CALENDAR_SETTINGS_COPY.eventualitiesMobileScopeOrganization,
                      },
                    ]}
                  />
                ))}
              </DataList>
              {showPager ? (
                <TablePager
                  page={effectivePage}
                  pageCount={Math.max(1, pageCount)}
                  onPageChange={setPage}
                  from={from}
                  to={to}
                  total={meta.total}
                  resource={EVENTUALITIES_RESOURCE}
                  loading={isRefreshing}
                  pageSizeControl={
                    showPageSize ? (
                      <TablePageSizeSelect
                        value={pageSize}
                        onChange={setPageSize}
                        disabled={isRefreshing}
                      />
                    ) : undefined
                  }
                />
              ) : null}
            </div>
          )}

          {canOpenCreateForm && (
            <div className="space-y-3 border-t border-line-subtle pt-4">
              <Card variant="soft" density="compact">
                <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <p id={eventualityFormHeadingId} className="portal-eyebrow">
                      {CALENDAR_SETTINGS_COPY.eventualitiesFormTitle}
                    </p>
                    <p className="mt-1 text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                      {CALENDAR_SETTINGS_COPY.eventualitiesFormDescription}
                    </p>
                  </div>
                  {!showForm ? (
                    <Button
                      size="lg"
                      variant="secondary"
                      aria-expanded={false}
                      aria-controls={eventualityFormRegionId}
                      onClick={() => setShowForm(true)}
                      data-testid="add-eventuality-btn"
                    >
                      {CALENDAR_SETTINGS_COPY.eventualitiesShowFormAction}
                    </Button>
                  ) : (
                    <Button
                      size="lg"
                      variant="ghost"
                      aria-expanded={true}
                      aria-controls={eventualityFormRegionId}
                      onClick={handleCloseForm}
                    >
                      {CALENDAR_SETTINGS_COPY.eventualitiesHideFormAction}
                    </Button>
                  )}
                </CardContent>
              </Card>

              {showForm ? (
                <form
                  id={eventualityFormRegionId}
                  aria-labelledby={eventualityFormHeadingId}
                  data-testid="eventuality-form"
                  onSubmit={(event) => void handleCreate(event)}
                >
                  <Card variant="soft" density="compact">
                    <CardContent className="space-y-4">
                      <p className="text-xs text-iwana-neutral-800 dark:text-iwana-neutral-300">
                        {CALENDAR_SETTINGS_COPY.eventualitiesOperationalScopeHint}
                      </p>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <FormField
                          label={CALENDAR_SETTINGS_COPY.eventualitiesUserLabel}
                          errorOrigin="submit"
                          {...(validationErrors.userId ? { error: validationErrors.userId } : {})}
                        >
                          <Select
                            id={eventualityUserId}
                            value={draft.userId}
                            onChange={(e) => updateDraft('userId', e.target.value)}
                            options={userOptions}
                            data-testid="eventuality-user-select"
                          />
                        </FormField>
                        <FormField
                          label={CALENDAR_SETTINGS_COPY.eventualitiesTypeLabel}
                          errorOrigin="submit"
                          {...(validationErrors.type ? { error: validationErrors.type } : {})}
                        >
                          <Select
                            id={eventualityTypeId}
                            value={draft.type}
                            onChange={(e) =>
                              updateDraft('type', e.target.value as OperationalEventualityType | '')
                            }
                            options={eventualityTypeOptions}
                            data-testid="eventuality-type-select"
                          />
                        </FormField>
                        {renderDateTimeField(
                          'startsAt',
                          { date: eventualityStartsAtId },
                          {
                            label: CALENDAR_SETTINGS_COPY.eventualitiesStartsAtLabel,
                            timeTestId: 'eventuality-starts-at-time',
                          },
                        )}
                        {renderDateTimeField(
                          'endsAt',
                          { date: eventualityEndsAtId },
                          {
                            label: CALENDAR_SETTINGS_COPY.eventualitiesEndsAtLabel,
                            timeTestId: 'eventuality-ends-at-time',
                          },
                        )}
                        <FormField label={CALENDAR_SETTINGS_COPY.eventualitiesReasonLabel}>
                          <Input
                            id={eventualityReasonId}
                            type="text"
                            maxLength={320}
                            value={draft.reason}
                            onChange={(e) => updateDraft('reason', e.target.value)}
                            placeholder={CALENDAR_SETTINGS_COPY.eventualitiesReasonPlaceholder}
                            data-testid="eventuality-reason"
                          />
                        </FormField>
                        <FormField label={CALENDAR_SETTINGS_COPY.eventualitiesOriginLabel}>
                          <Input
                            id={eventualityOriginId}
                            type="text"
                            maxLength={80}
                            value={draft.origin}
                            onChange={(e) => updateDraft('origin', e.target.value)}
                            placeholder={CALENDAR_SETTINGS_COPY.eventualitiesOriginPlaceholder}
                            data-testid="eventuality-origin"
                          />
                        </FormField>
                      </div>
                      <Checkbox
                        id="requires-hr-review"
                        label={CALENDAR_SETTINGS_COPY.eventualitiesRequiresReviewLabel}
                        checked={draft.requiresHrReview}
                        onChange={(e) => updateDraft('requiresHrReview', e.target.checked)}
                        data-testid="eventuality-requires-hr"
                      />
                      {zoneState.status === 'ready' ? null : (
                        <CompanyZoneStatus state={zoneState} />
                      )}
                      <div className="flex justify-end">
                        <Button
                          size="lg"
                          type="submit"
                          disabled={isSaving || !timeZone}
                          data-testid="save-eventuality-btn"
                        >
                          {isSaving
                            ? CALENDAR_SETTINGS_COPY.eventualitiesSavingAction
                            : CALENDAR_SETTINGS_COPY.eventualitiesSaveAction}
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                </form>
              ) : null}
            </div>
          )}
        </div>
      </SettingsSectionPanel>

      <ConfirmDialog
        open={eventualityToDelete !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            setEventualityToDelete(null);
          }
        }}
        title={CALENDAR_SETTINGS_COPY.eventualitiesDeleteConfirm}
        description={CALENDAR_SETTINGS_COPY.eventualitiesDeleteDialogDescription}
        confirmLabel={CALENDAR_SETTINGS_COPY.eventualitiesDeleteAction}
        cancelLabel={CALENDAR_SETTINGS_COPY.cancelAction}
        tone="destructive"
        returnFocusFallbackRef={anchorRef}
        onConfirm={() => {
          const id = eventualityToDelete;
          setEventualityToDelete(null);
          if (id) {
            void handleDeleteConfirmed(id);
          }
        }}
      />
    </>
  );
}
