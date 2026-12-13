'use client';

import Link from 'next/link';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Panel,
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Card,
  Checkbox,
  EmptyState,
  Input,
  ListToolbar,
  PulseStrip,
  Select,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TablePageSizeSelect,
  TablePager,
  TableRow,
  TableSkeletonRows,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  SkeletonBlock,
} from '@iwana/ui';
import type { ListMeta } from '@iwana/shared';
import { AccessPermissionKey, AcquisitionChannel, CustomerSegment } from '@iwana/shared';
import { ArrowRight, Building2, CircleDashed, Plus, User } from 'lucide-react';
import { crmApi, usersApi, type ExpedienteRecord, type InternalUser } from '@/lib/api-client';
import { EMPTY_LIST_META, listPageWindow, normalizeListMeta } from '@/lib/list-meta';
import { PORTAL_DEFAULT_PAGE_SIZE } from '@/lib/portal-page-size';
import { getSafeCrmErrorMessage } from './crm-error-message';
import { useTableQueryState } from '@/lib/use-table-query-state';
import { usePermissions } from '@/components/access-control/permissions-context';
import {
  RestrictedByRole,
  useSubscriberFieldAccess,
} from '@/components/crm/subscribers/subscriber-field-access';
import { PageHeader } from '@/components/layout/PageHeader';
import { PrivacyMarks } from '@/components/privacy/PrivacyMarks';
import { privacyDisplayValue } from '@/components/privacy/privacy-display';
import {
  ACQUISITION_CHANNEL_OPTIONS,
  CUSTOMER_SEGMENT_OPTIONS,
  formatAcquisitionChannel,
  formatCrmDate,
  formatMunicipio,
  getStatusMeta,
} from '@/components/crm/expedientes/expediente-ui';
import {
  EXPEDIENTE_TAB_VIEWS,
  getDefaultExpedienteView,
  getExpedienteEmptyActionKind,
  getExpedienteEmptyCopy,
  getExpedienteViewIcon,
  getExpedienteViewLabel,
  getOriginViewFromStatus,
  parseExpedienteViewFromSearchParams,
  type ExpedienteListView,
} from '@/components/crm/expedientes/expediente-list-view';

const OPEN_STATUSES = [
  'NUEVO_POTENCIAL',
  'PRECALIFICADO',
  'VALIDANDO_COBERTURA',
  'EN_COTIZACION',
  'LISTO_PARA_INSTALACION',
] as const;
const CONVERTED_STATUSES = ['INSTALACION_AGENDADA'] as const;
const ARCHIVE_STATUSES = ['CLIENTE_ACTIVO', 'DESCARTADO'] as const;

const FILTER_KEYS = ['view', 'search', 'documentNumber', 'allViews'] as const;
const OPPORTUNITIES_RESOURCE = { singular: 'oportunidad', plural: 'oportunidades' } as const;
const PAGE_OUT_OF_RANGE_NOTICE = 'Esa página ya no existe. Mostrando la última página disponible.';
const CREATE_FORM_NAME_ID = 'expediente-full-name';

function getTabCount(
  view: 'open' | 'converted' | 'archive',
  summary: Record<string, number>,
): number {
  if (view === 'open') return OPEN_STATUSES.reduce((sum, key) => sum + (summary[key] ?? 0), 0);
  if (view === 'converted') {
    return CONVERTED_STATUSES.reduce((sum, key) => sum + (summary[key] ?? 0), 0);
  }
  return ARCHIVE_STATUSES.reduce((sum, key) => sum + (summary[key] ?? 0), 0);
}

function validateCreateValues(values: {
  fullName: string;
  acquisitionChannel: string;
  customerSegment: string;
}): string | null {
  const fullName = values.fullName.trim();

  if (!fullName || !values.acquisitionChannel) {
    return 'Nombre completo y origen son obligatorios para crear la oportunidad.';
  }

  if (!values.customerSegment) {
    return 'Selecciona el tipo de cliente.';
  }

  if (fullName.length > 160) {
    return 'El nombre completo no puede superar 160 caracteres.';
  }

  return null;
}

function mapListError(error: unknown): string {
  return getSafeCrmErrorMessage(error, 'No fue posible cargar las oportunidades de la empresa.');
}

function parseViewFilter(raw: string | undefined): ExpedienteListView {
  if (!raw) return getDefaultExpedienteView();
  return parseExpedienteViewFromSearchParams(new URLSearchParams({ view: raw }));
}

function ExpedientesLandingClientInner() {
  const tableShellRef = useRef<HTMLDivElement | null>(null);
  const outOfRangeShownRef = useRef(false);
  const hasLoadedOnceRef = useRef(false);
  const createNameRef = useRef<HTMLInputElement | null>(null);

  const { page, pageSize, filters, setPage, setPageSize, setFilters, setQuery } =
    useTableQueryState({
      filterKeys: FILTER_KEYS,
      defaultPageSize: PORTAL_DEFAULT_PAGE_SIZE,
    });

  const activeView = parseViewFilter(filters.view);
  const urlSearch = filters.search ?? '';
  const allViewsEnabled = filters.allViews === '1';

  // El resumen del pipeline exige `crm.expedientes.read` (el listado, solo `list`) y el alta, `manage`.
  const { hasPermission } = usePermissions();
  // ADR-120 ola 7: la API responde 403 a `documentNumber` sin `crm.subscribers.lookup`; sin él se ignora.
  const canLookupDocument = hasPermission(AccessPermissionKey.CRM_SUBSCRIBERS_LOOKUP);
  const urlDocument = canLookupDocument ? (filters.documentNumber ?? '') : '';
  const canRead = hasPermission(AccessPermissionKey.CRM_EXPEDIENTES_READ);
  const canCreate = hasPermission(AccessPermissionKey.CRM_EXPEDIENTES_MANAGE);
  // D-3: sin `address.list` el municipio no llega; no es «Sin municipio».
  const { addressList } = useSubscriberFieldAccess();
  const expedienteName = (expediente: ExpedienteRecord) =>
    privacyDisplayValue(expediente.anonymizedAt ? null : expediente.fullName, {
      privacyRestricted: expediente.privacyRestricted,
      anonymizedAt: expediente.anonymizedAt,
    });

  const [documentDraft, setDocumentDraft] = useState(urlDocument);
  const [expedientes, setExpedientes] = useState<ExpedienteRecord[]>([]);
  const [meta, setMeta] = useState<ListMeta>(EMPTY_LIST_META);
  const [summary, setSummary] = useState<Record<string, number> | null>(null);
  const [summaryError, setSummaryError] = useState(false);
  const [initialLoading, setInitialLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [createError, setCreateError] = useState<string | null>(null);
  const [attributionWarningExpedienteId, setAttributionWarningExpedienteId] = useState<
    string | null
  >(null);
  const [outOfRangeNotice, setOutOfRangeNotice] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [employees, setEmployees] = useState<InternalUser[]>([]);
  const [createValues, setCreateValues] = useState({
    fullName: '',
    customerSegment: '',
    acquisitionChannel: 'OTRO',
    originadorId: '',
  });

  const hasQueryText = Boolean(urlSearch || urlDocument);
  const effectiveView: ExpedienteListView = allViewsEnabled && hasQueryText ? 'all' : activeView;
  const hasActiveFilters = Boolean(urlSearch || urlDocument || allViewsEnabled);
  const emptyCopy = getExpedienteEmptyCopy(effectiveView, hasActiveFilters);
  const emptyActionKind = getExpedienteEmptyActionKind(effectiveView, hasActiveFilters);

  useEffect(() => {
    setDocumentDraft(urlDocument);
  }, [urlDocument]);

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      const nextDocument = documentDraft.trim();
      if (nextDocument === urlDocument) return;
      setFilters({ documentNumber: nextDocument || null });
    }, 350);

    return () => window.clearTimeout(timeout);
  }, [documentDraft, setFilters, urlDocument]);

  const loadPage = useCallback(
    async (opts?: { soft?: boolean }) => {
      const soft = opts?.soft === true && hasLoadedOnceRef.current;
      if (soft) {
        setRefreshing(true);
      } else {
        setInitialLoading(true);
      }
      setListError(null);
      setSummaryError(false);

      const listFilters: {
        view: ExpedienteListView;
        page: number;
        limit: number;
        search?: string;
        documentNumber?: string;
      } = { view: effectiveView, page, limit: pageSize };
      if (urlSearch) listFilters.search = urlSearch;
      if (urlDocument) listFilters.documentNumber = urlDocument;

      try {
        const [summaryResult, listResult] = await Promise.allSettled([
          canRead ? crmApi.getPipelineSummary() : Promise.resolve(null),
          crmApi.listExpedientes(listFilters),
        ]);
        setSummary(
          summaryResult.status === 'fulfilled' ? (summaryResult.value?.data ?? null) : null,
        );
        setSummaryError(summaryResult.status === 'rejected');
        if (listResult.status === 'rejected') throw listResult.reason;
        const listRes = listResult.value;

        const nextMeta = normalizeListMeta(
          {
            ...listRes.meta,
            page: listRes.meta?.page ?? page,
            limit: listRes.meta?.limit ?? pageSize,
            total: listRes.meta?.total ?? listRes.total ?? listRes.data.length,
            mode: 'page',
            capabilities: listRes.meta?.capabilities ?? {
              randomAccess: true,
              sortableFields: [],
            },
          },
          { dataLength: listRes.data.length, limit: pageSize },
        );
        const requestedPage = page;
        const totalPages = nextMeta.totalPages ?? 0;

        if (totalPages > 0 && requestedPage > totalPages) {
          if (!outOfRangeShownRef.current) {
            outOfRangeShownRef.current = true;
            setOutOfRangeNotice(PAGE_OUT_OF_RANGE_NOTICE);
          }
          setQuery({ page: totalPages }, { history: 'replace' });
          return;
        }

        if (listRes.data.length === 0 && requestedPage > 1 && nextMeta.total > 0) {
          const fallback = Math.max(1, totalPages || requestedPage - 1);
          setQuery({ page: fallback }, { history: 'replace' });
          return;
        }

        setExpedientes(listRes.data);
        setMeta(nextMeta);
        hasLoadedOnceRef.current = true;
      } catch (error) {
        setListError(mapListError(error));
        if (!soft) {
          setExpedientes([]);
          setMeta(EMPTY_LIST_META);
        }
      } finally {
        setInitialLoading(false);
        setRefreshing(false);
      }
    },
    [canRead, effectiveView, page, pageSize, setQuery, urlDocument, urlSearch],
  );

  useEffect(() => {
    void loadPage({ soft: true });
  }, [loadPage]);

  useEffect(() => {
    const loadEmployees = async () => {
      try {
        let cursor: string | undefined;
        const all: InternalUser[] = [];
        do {
          const resp = await usersApi.list({ limit: 200, ...(cursor ? { cursor } : {}) });
          all.push(...resp.data);
          cursor = resp.meta.nextCursor ?? undefined;
        } while (cursor);
        setEmployees(all);
      } catch {
        // El alta sigue disponible sin el listado de asesores.
      }
    };
    void loadEmployees();
  }, []);

  const prevPageRef = useRef(page);
  useEffect(() => {
    if (prevPageRef.current === page) return;
    prevPageRef.current = page;
    const el = tableShellRef.current;
    if (el && typeof el.scrollIntoView === 'function') {
      try {
        el.scrollIntoView({ block: 'start', behavior: 'smooth' });
      } catch {
        // jsdom / entornos sin layout
      }
    }
  }, [page]);

  const counts = summary ?? {};
  const summaryLoading = canRead && summary === null && !summaryError;
  const pageCount = meta.totalPages ?? (meta.total > 0 ? 1 : 0);
  const effectivePage = meta.page ?? page;
  const { from, to } = listPageWindow({
    page: effectivePage,
    limit: meta.limit || pageSize,
    total: meta.total,
  });
  const showPager = !initialLoading && meta.total > 0;
  const showPageSize = showPager && meta.total > Math.min(...[10, 20, 50]);

  const summaryCells = [
    {
      id: 'total',
      label: 'Total de oportunidades',
      hint: 'En todas las vistas',
      value: Object.values(counts).reduce((sum, value) => sum + value, 0),
      onRetry: summaryError && !listError ? () => void loadPage({ soft: true }) : undefined,
    },
    {
      id: 'captacion',
      label: 'Captación inicial',
      hint: 'Nuevas y precalificadas',
      value: (counts.NUEVO_POTENCIAL ?? 0) + (counts.PRECALIFICADO ?? 0),
    },
    {
      id: 'calificacion',
      label: 'Calificación',
      hint: 'Cobertura y cotización',
      value: (counts.VALIDANDO_COBERTURA ?? 0) + (counts.EN_COTIZACION ?? 0),
    },
    {
      id: 'instalacion',
      label: 'Instalación y activación',
      hint: 'Listas, agendadas y activas',
      value:
        (counts.LISTO_PARA_INSTALACION ?? 0) +
        (counts.INSTALACION_AGENDADA ?? 0) +
        (counts.CLIENTE_ACTIVO ?? 0),
    },
  ].map((cell) => ({
    ...cell,
    value: summary === null ? null : cell.value,
    state: summary === null ? ('error' as const) : ('idle' as const),
  }));

  function focusCreateForm() {
    createNameRef.current?.focus();
    createNameRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }

  function handleTabChange(view: (typeof EXPEDIENTE_TAB_VIEWS)[number]) {
    setFilters({
      view: view === 'open' ? null : view,
      allViews: null,
    });
  }

  function handleClearFilters() {
    setDocumentDraft('');
    setFilters({
      search: null,
      documentNumber: null,
      allViews: null,
    });
  }

  async function handleCreateNew(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const validationError = validateCreateValues(createValues);
    if (validationError) {
      setCreateError(validationError);
      return;
    }

    try {
      setCreating(true);
      setCreateError(null);
      setAttributionWarningExpedienteId(null);
      const payload: {
        fullName: string;
        customerSegment: CustomerSegment;
        acquisitionChannel: AcquisitionChannel;
      } = {
        fullName: createValues.fullName.trim(),
        customerSegment: createValues.customerSegment as CustomerSegment,
        acquisitionChannel: createValues.acquisitionChannel as AcquisitionChannel,
      };

      const created = await crmApi.createExpediente(payload);

      if (createValues.originadorId) {
        try {
          await crmApi.createAttribution(created.id, {
            actorId: createValues.originadorId,
            acquisitionChannel: createValues.acquisitionChannel as AcquisitionChannel,
          });
        } catch {
          setAttributionWarningExpedienteId(created.id);
          await loadPage({ soft: true });
          return;
        }
      }

      setCreateValues({
        fullName: '',
        customerSegment: '',
        acquisitionChannel: 'OTRO',
        originadorId: '',
      });
      await loadPage({ soft: true });
    } catch (err) {
      setCreateError(getSafeCrmErrorMessage(err, 'No fue posible crear la oportunidad.'));
      setAttributionWarningExpedienteId(null);
    } finally {
      setCreating(false);
    }
  }

  const loadingAnnouncement =
    initialLoading && expedientes.length === 0
      ? 'Cargando oportunidades'
      : refreshing
        ? 'Actualizando listado de oportunidades'
        : `${expedientes.length} oportunidades mostradas`;

  const tabValue = effectiveView === 'all' ? 'all' : activeView;

  return (
    <div className="min-w-0 space-y-3 pb-6">
      <PageHeader
        title="Oportunidades"
        subtitle="Registra y da seguimiento a tus oportunidades comerciales."
        className="border-0 bg-transparent px-0 py-1 shadow-none dark:bg-transparent"
      />

      {canRead ? (
        <PulseStrip
          cells={summaryCells}
          loading={summaryLoading}
          ariaLabel="Resumen de oportunidades"
          labels={{
            unavailable: 'No disponible',
            noData: 'Sin dato disponible',
            retry: 'Reintentar',
            updating: 'Actualizando',
          }}
          className="grid-cols-2 lg:grid-cols-4 [&>article]:min-h-28 [&>article]:px-3 [&>article]:py-3 sm:[&>article]:px-4 [&>article>*]:max-w-full [&>article>.tabular-nums]:wrap-anywhere max-sm:[&>article>.tabular-nums]:text-2xl"
        />
      ) : null}

      {canCreate ? (
        <Panel title="Nueva oportunidad">
          <form
            id="nueva-oportunidad"
            onSubmit={handleCreateNew}
            className="scroll-mt-24 space-y-4"
            noValidate
          >
            <div className="grid grid-cols-2 items-end gap-3 xl:grid-cols-[minmax(0,1.35fr)_repeat(3,minmax(0,1fr))_auto]">
              <Input
                id={CREATE_FORM_NAME_ID}
                ref={createNameRef}
                label="Nombre completo"
                value={createValues.fullName}
                onChange={(event) =>
                  setCreateValues((current) => ({ ...current, fullName: event.target.value }))
                }
                placeholder="Ej. Empresa Demo SAS"
                maxLength={160}
                containerClassName="max-sm:col-span-2"
              />
              <Select
                id="expediente-customer-segment"
                label="Tipo de cliente"
                value={createValues.customerSegment}
                onChange={(event) =>
                  setCreateValues((current) => ({
                    ...current,
                    customerSegment: event.target.value,
                  }))
                }
                placeholder="Selecciona"
                options={CUSTOMER_SEGMENT_OPTIONS.map(({ value, label }) => ({ value, label }))}
              />
              <Select
                id="expediente-acquisition-channel"
                label="Origen"
                value={createValues.acquisitionChannel}
                onChange={(event) =>
                  setCreateValues((current) => ({
                    ...current,
                    acquisitionChannel: event.target.value,
                  }))
                }
                options={ACQUISITION_CHANNEL_OPTIONS.map(({ value, label }) => ({ value, label }))}
              />
              <Select
                id="expediente-originador"
                label="Asesor de origen"
                value={createValues.originadorId}
                onChange={(event) =>
                  setCreateValues((current) => ({
                    ...current,
                    originadorId: event.target.value,
                  }))
                }
                options={[
                  { value: '', label: 'Sin asignar' },
                  ...employees.map((employee) => ({
                    value: employee.id,
                    label: [
                      employee.firstName,
                      employee.lastName,
                      employee.firstName || employee.lastName ? '—' : '',
                      employee.email,
                    ]
                      .filter(Boolean)
                      .join(' ')
                      .trim(),
                  })),
                ]}
              />
              <Button
                type="submit"
                loading={creating}
                className="col-span-2 w-full sm:w-fit xl:col-span-1"
              >
                {!creating && <Plus aria-hidden="true" />}
                {creating ? 'Creando…' : 'Crear'}
              </Button>
            </div>

            {createError ? (
              <Alert variant="error">
                <AlertTitle>No se pudo crear la oportunidad</AlertTitle>
                <AlertDescription>{createError}</AlertDescription>
              </Alert>
            ) : null}

            {attributionWarningExpedienteId ? (
              <Alert
                variant="warning"
                live="assertive"
                action={
                  canRead ? (
                    <Button variant="secondary" size="sm" asChild>
                      <Link href={`/dashboard/crm/expedientes/${attributionWarningExpedienteId}`}>
                        Abrir detalle para corregirlo
                      </Link>
                    </Button>
                  ) : undefined
                }
              >
                <AlertTitle>La oportunidad se creó, pero falta el asesor de origen</AlertTitle>
                <AlertDescription>
                  La oportunidad se creó, pero no se pudo guardar el asesor de origen. Puedes
                  corregirlo desde el detalle.
                </AlertDescription>
              </Alert>
            ) : null}
          </form>
        </Panel>
      ) : null}

      {listError ? (
        <Alert
          variant="error"
          action={
            <Button type="button" variant="secondary" size="sm" onClick={() => void loadPage()}>
              Reintentar
            </Button>
          }
        >
          <AlertTitle>No fue posible cargar las oportunidades</AlertTitle>
          <AlertDescription>{listError}</AlertDescription>
        </Alert>
      ) : null}

      {outOfRangeNotice ? (
        <Alert variant="warning" live="polite">
          <AlertTitle>Página fuera de rango</AlertTitle>
          <AlertDescription>{outOfRangeNotice}</AlertDescription>
        </Alert>
      ) : null}

      <Tabs
        variant="underline"
        value={tabValue}
        onValueChange={(view) => handleTabChange(view as (typeof EXPEDIENTE_TAB_VIEWS)[number])}
      >
        <TabsList aria-label="Vistas de oportunidades">
          {EXPEDIENTE_TAB_VIEWS.map((view) => {
            const ViewIcon = getExpedienteViewIcon(view);
            return (
              <TabsTrigger key={view} value={view}>
                <ViewIcon aria-hidden="true" />
                <span>{getExpedienteViewLabel(view)}</span>
                {/* El conteo se muestra también en 0: sin él, «En instalación» parecía sin cargar. */}
                {summary !== null && (
                  <Badge variant="primary" className="tabular-nums">
                    {getTabCount(view, counts)}
                  </Badge>
                )}
              </TabsTrigger>
            );
          })}
        </TabsList>
        <Card ref={tableShellRef} padding="none" busy={refreshing} className="overflow-hidden">
          <ListToolbar
            search={{
              value: urlSearch,
              onSearchChange: (value) => setFilters({ search: value.trim() || null }),
              label: 'Buscar oportunidad',
              placeholder: 'Buscar por nombre…',
            }}
          />

          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 pb-4 md:px-5">
            {canLookupDocument && (
              <Input
                id="expediente-document-filter"
                aria-label="Documento"
                value={documentDraft}
                onChange={(event) => setDocumentDraft(event.target.value)}
                placeholder="Número de documento"
                containerClassName="min-w-56 flex-1 basis-56"
              />
            )}

            <Checkbox
              label="Buscar en todas las pestañas"
              checked={allViewsEnabled}
              disabled={!urlSearch && !documentDraft.trim() && !allViewsEnabled}
              onChange={(event) => setFilters({ allViews: event.target.checked ? '1' : null })}
            />

            {hasActiveFilters ? (
              <Button type="button" variant="ghost" onClick={handleClearFilters}>
                Limpiar filtros
              </Button>
            ) : null}
          </div>

          <div className="sr-only" aria-live="polite" aria-atomic="true">
            {loadingAnnouncement}
          </div>

          <TabsContent
            value={tabValue}
            tabIndex={-1}
            className="mt-0"
            {...(tabValue === 'all'
              ? {
                  'aria-labelledby': undefined,
                  'aria-label': 'Resultados de todas las pestañas',
                }
              : {})}
          >
            {!initialLoading && !listError && expedientes.length === 0 ? (
              <EmptyState
                variant="embedded"
                icon={<CircleDashed />}
                title={emptyCopy.title}
                message={emptyCopy.description}
                action={
                  emptyActionKind === 'clear-filters' ? (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={handleClearFilters}
                    >
                      Limpiar filtros
                    </Button>
                  ) : emptyActionKind === 'create' && canCreate ? (
                    <Button type="button" variant="primary" size="sm" onClick={focusCreateForm}>
                      Nueva oportunidad
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <Table
                caption="Listado de oportunidades"
                busy={initialLoading || refreshing}
                busyLabel={
                  initialLoading ? 'Cargando oportunidades…' : 'Actualizando oportunidades…'
                }
              >
                <TableHeader>
                  <tr>
                    <TableHead>Nombre</TableHead>
                    <TableHead>Estado</TableHead>
                    <TableHead>Fuente</TableHead>
                    <TableHead>Ubicación</TableHead>
                    <TableHead>Creado</TableHead>
                    <TableHead align="right">Acción</TableHead>
                  </tr>
                </TableHeader>
                <TableBody>
                  {initialLoading && expedientes.length === 0 ? (
                    <TableSkeletonRows columns={6} rows={5} />
                  ) : null}

                  {expedientes.map((expediente) => (
                    <TableRow key={expediente.id}>
                      <TableCell>
                        <div className="flex items-center gap-3">
                          <span
                            aria-hidden="true"
                            className="grid size-9 shrink-0 place-items-center rounded-xl bg-iwana-primary-100 text-iwana-primary dark:bg-dark-surface-4 dark:text-white"
                          >
                            {expediente.personType === 'PERSONA_NATURAL' ? (
                              <User className="size-5" />
                            ) : (
                              <Building2 className="size-5" />
                            )}
                          </span>
                          {canRead ? (
                            <Button asChild variant="link">
                              <Link href={`/dashboard/crm/expedientes/${expediente.id}`}>
                                {expedienteName(expediente)}
                              </Link>
                            </Button>
                          ) : (
                            <span className="block min-w-0 truncate font-medium">
                              {expedienteName(expediente)}
                            </span>
                          )}
                          <PrivacyMarks marks={expediente.privacyMarks ?? []} />
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-col items-start gap-1">
                          <Badge variant={getStatusMeta(expediente.status).variant}>
                            {getStatusMeta(expediente.status).label}
                          </Badge>
                          {effectiveView === 'all' ? (
                            <Badge variant="neutral">
                              {getExpedienteViewLabel(getOriginViewFromStatus(expediente.status))}
                            </Badge>
                          ) : null}
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant="neutral">
                          {formatAcquisitionChannel(expediente.acquisitionChannel)}
                        </Badge>
                        {expediente.sourceDetail &&
                        !expediente.privacyRestricted &&
                        !expediente.anonymizedAt ? (
                          <p className="mt-1 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                            {expediente.sourceDetail}
                          </p>
                        ) : null}
                      </TableCell>
                      <TableCell>
                        {addressList || expediente.anonymizedAt || expediente.privacyRestricted ? (
                          privacyDisplayValue(
                            expediente.anonymizedAt
                              ? null
                              : formatMunicipio(expediente.municipality || ''),
                            {
                              privacyRestricted: expediente.privacyRestricted,
                              anonymizedAt: expediente.anonymizedAt,
                              emptyValue: 'Sin municipio',
                            },
                          )
                        ) : (
                          <RestrictedByRole />
                        )}
                      </TableCell>
                      <TableCell>{formatCrmDate(expediente.createdAt)}</TableCell>
                      <TableCell className="text-right">
                        {canRead ? (
                          <Button variant="ghost" asChild>
                            <Link
                              href={`/dashboard/crm/expedientes/${expediente.id}`}
                              aria-label={`Abrir oportunidad de ${
                                expediente.anonymizedAt || expediente.privacyRestricted
                                  ? 'datos protegidos'
                                  : expediente.fullName
                              }`}
                            >
                              Abrir
                              <ArrowRight aria-hidden="true" />
                            </Link>
                          </Button>
                        ) : null}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </TabsContent>

          {showPager ? (
            <TablePager
              page={effectivePage}
              pageCount={Math.max(1, pageCount)}
              onPageChange={setPage}
              from={from}
              to={to}
              total={meta.total}
              resource={OPPORTUNITIES_RESOURCE}
              totalIsEstimate={meta.totalIsEstimate}
              loading={refreshing}
              pageSizeControl={
                showPageSize ? (
                  <TablePageSizeSelect
                    value={pageSize}
                    onChange={setPageSize}
                    disabled={refreshing}
                  />
                ) : undefined
              }
            />
          ) : null}
        </Card>
      </Tabs>
    </div>
  );
}

export function ExpedientesLandingClient() {
  return (
    <Suspense
      fallback={
        <div className="space-y-4" aria-busy="true">
          <SkeletonBlock className="h-20 rounded-2xl" />
          <SkeletonBlock className="h-28 rounded-2xl" />
          <SkeletonBlock className="h-64 rounded-2xl" />
        </div>
      }
    >
      <ExpedientesLandingClientInner />
    </Suspense>
  );
}
