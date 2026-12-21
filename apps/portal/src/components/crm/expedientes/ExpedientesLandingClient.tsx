'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Avatar,
  Badge,
  Button,
  Card,
  Checkbox,
  DataList,
  DataListItem,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  FilterChip,
  Input,
  ListToolbar,
  PageHeader,
  PulseStrip,
  Select,
  SkeletonBlock,
  StackedBar,
  StageBadge,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TablePageSizeSelect,
  TablePager,
  TableRow,
  TableSkeletonRows,
  TableSortableHead,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  getStageDisplay,
  type PulseCellData,
} from '@iwana/ui';
import type { ListMeta } from '@iwana/shared';
import {
  AccessPermissionKey,
  EXPEDIENTE_LIST_SORT_FIELDS,
  EXPEDIENTE_VIEW_STATUSES,
  ExpedienteStatus,
  resolveExpedienteViewForStatus,
  type ExpedienteListSortField,
} from '@iwana/shared';
import {
  Check,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  CircleDashed,
  Megaphone,
  MapPin,
  Plus,
  UserRound,
} from 'lucide-react';
import { crmApi, usersApi, type ExpedienteRecord, type InternalUser } from '@/lib/api-client';
import { EMPTY_LIST_META, listPageWindow, normalizeListMeta } from '@/lib/list-meta';
import { PORTAL_DEFAULT_PAGE_SIZE } from '@/lib/portal-page-size';
import { useTableQueryState } from '@/lib/use-table-query-state';
import { usePermissions } from '@/components/access-control/permissions-context';
import { useOptionalCompanyZone } from '@/components/shared/company-zone';
import {
  RestrictedByRole,
  useSubscriberFieldAccess,
} from '@/components/crm/subscribers/subscriber-field-access';
import { PrivacyMarks } from '@/components/privacy/PrivacyMarks';
import { privacyDisplayValue } from '@/components/privacy/privacy-display';
import {
  CUSTOMER_SEGMENT_OPTIONS,
  formatAcquisitionChannel,
  formatCrmShortDate,
  formatMunicipio,
  normalizeStatus,
} from '@/components/crm/expedientes/expediente-ui';
import {
  EXPEDIENTE_TAB_VIEWS,
  getDefaultExpedienteView,
  getExpedienteEmptyActionKind,
  getExpedienteEmptyCopy,
  getExpedienteViewIcon,
  getExpedienteViewLabel,
  parseExpedienteViewFromSearchParams,
  type ExpedienteListView,
} from '@/components/crm/expedientes/expediente-list-view';
import { getSafeCrmErrorMessage } from './crm-error-message';
import { ExpedienteCreateDialog, type ExpedienteCreatedResult } from './ExpedienteCreateDialog';

type TabView = (typeof EXPEDIENTE_TAB_VIEWS)[number];

const FILTER_KEYS = ['view', 'search', 'documentNumber', 'allViews', 'status'] as const;
const OPPORTUNITIES_RESOURCE = { singular: 'oportunidad', plural: 'oportunidades' } as const;
const PAGE_OUT_OF_RANGE_NOTICE = 'Esa página ya no existe. Mostrando la última página disponible.';
const ALL_STATUSES: readonly ExpedienteStatus[] = Object.values(ExpedienteStatus);
const STAGE_RAMP = [1, 2, 3, 4] as const;
const SORT_OPTIONS = [
  { value: 'createdAt:desc', label: 'Más recientes primero' },
  { value: 'createdAt:asc', label: 'Más antiguas primero' },
  { value: 'fullName:asc', label: 'Nombre, A a Z' },
  { value: 'fullName:desc', label: 'Nombre, Z a A' },
];

type Notice =
  | { kind: 'created'; fullName: string }
  | { kind: 'attribution'; id: string; fullName: string };

function statusesOf(view: ExpedienteListView): readonly ExpedienteStatus[] {
  return EXPEDIENTE_VIEW_STATUSES[view] ?? ALL_STATUSES;
}

function sumCounts(statuses: readonly string[], counts: Record<string, number>): number {
  return statuses.reduce((sum, status) => sum + (counts[status] ?? 0), 0);
}

function parseViewFilter(raw: string | undefined): ExpedienteListView {
  if (!raw) return getDefaultExpedienteView();
  return parseExpedienteViewFromSearchParams(new URLSearchParams({ view: raw }));
}

function employeeName(employee: InternalUser): string {
  return [employee.firstName, employee.lastName].filter(Boolean).join(' ') || employee.email;
}

function plural(count: number): string {
  return `${count} ${count === 1 ? 'oportunidad' : 'oportunidades'}`;
}

const CREATE_HASH = '#nueva-oportunidad';

function ExpedientesLandingClientInner() {
  const router = useRouter();
  const tableShellRef = useRef<HTMLDivElement | null>(null);
  const outOfRangeShownRef = useRef(false);
  const hasLoadedOnceRef = useRef(false);
  const createButtonRef = useRef<HTMLButtonElement | null>(null);
  const moreButtonRef = useRef<HTMLButtonElement | null>(null);

  const { page, pageSize, filters, sort, setPage, setPageSize, setFilters, setSort, setQuery } =
    useTableQueryState({
      filterKeys: FILTER_KEYS,
      defaultPageSize: PORTAL_DEFAULT_PAGE_SIZE,
    });

  const activeView = parseViewFilter(filters.view);
  const urlSearch = filters.search ?? '';
  const allViewsEnabled = filters.allViews === '1';

  // Las cifras exigen `crm.expedientes.read` (el listado, solo `list`) y el alta, `manage`.
  const { hasPermission } = usePermissions();
  const companyZone = useOptionalCompanyZone();
  // Mientras la zona carga se ve el esqueleto, no «Fecha no disponible»; con error o sin permiso, sí.
  const createdAtLabel = (iso: string) =>
    companyZone.loading ? (
      <SkeletonBlock className="inline-block h-4 w-20 rounded-lg align-middle" />
    ) : (
      formatCrmShortDate(iso, companyZone.timeZone)
    );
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
  const [listError, setListError] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [outOfRangeNotice, setOutOfRangeNotice] = useState<string | null>(null);
  const [employees, setEmployees] = useState<InternalUser[]>([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);

  const hasQueryText = Boolean(urlSearch || urlDocument);
  const effectiveView: ExpedienteListView = allViewsEnabled && hasQueryText ? 'all' : activeView;
  const stageOptions = statusesOf(effectiveView);
  const urlStatus = filters.status as ExpedienteStatus | undefined;
  const statusFilter = urlStatus && stageOptions.includes(urlStatus) ? urlStatus : null;
  const sortField: ExpedienteListSortField | null =
    sort && (EXPEDIENTE_LIST_SORT_FIELDS as readonly string[]).includes(sort.by)
      ? (sort.by as ExpedienteListSortField)
      : null;
  const activeSort = sortField && sort ? { by: sortField, dir: sort.dir } : null;
  const hasActiveFilters = Boolean(urlSearch || urlDocument || allViewsEnabled || statusFilter);
  const emptyCopy = getExpedienteEmptyCopy(effectiveView, hasActiveFilters);
  const emptyActionKind = getExpedienteEmptyActionKind(effectiveView, hasActiveFilters);

  useEffect(() => {
    setDocumentDraft(urlDocument);
  }, [urlDocument]);

  // Entradas externas (alta de suscriptor, alertas) llegan con `#nueva-oportunidad`; el hash se lee en efecto por la hidratación.
  useEffect(() => {
    if (canCreate && window.location.hash === CREATE_HASH) setCreateOpen(true);
  }, [canCreate]);

  const closeCreate = () => {
    setCreateOpen(false);
    if (window.location.hash === CREATE_HASH) {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
  };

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
      setListError(false);
      setSummaryError(false);

      const listFilters: Parameters<typeof crmApi.listExpedientes>[0] = {
        view: effectiveView,
        page,
        limit: pageSize,
      };
      if (urlSearch) listFilters.search = urlSearch;
      if (urlDocument) listFilters.documentNumber = urlDocument;
      if (statusFilter) listFilters.status = statusFilter;
      if (sortField && sort) {
        listFilters.sortBy = sortField;
        listFilters.sortOrder = sort.dir;
      }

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
      } catch {
        setListError(true);
        if (!soft) {
          setExpedientes([]);
          setMeta(EMPTY_LIST_META);
        }
      } finally {
        setInitialLoading(false);
        setRefreshing(false);
      }
    },
    [
      canRead,
      effectiveView,
      page,
      pageSize,
      setQuery,
      sort,
      sortField,
      statusFilter,
      urlDocument,
      urlSearch,
    ],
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
  const groupCount = (view: ExpedienteListView) => sumCounts(statusesOf(view), counts);
  const stageCount = (status: ExpedienteStatus) => counts[status] ?? 0;

  function changeView(view: ExpedienteListView) {
    setFilters({ view: view === 'open' ? null : view, status: null, allViews: null });
  }

  function chooseStage(status: ExpedienteStatus | null) {
    if (!status) {
      setFilters({ status: null });
      return;
    }
    // Fuera de «Total» y de la búsqueda en todas las pestañas, la etapa lleva a su grupo.
    const group = resolveExpedienteViewForStatus(status);
    setFilters(
      effectiveView === 'all'
        ? { status }
        : { view: group === 'open' ? null : group, status, allViews: null },
    );
  }

  function clearFilters() {
    setDocumentDraft('');
    setFilters({ search: null, documentNumber: null, allViews: null, status: null });
  }

  function removeChip(patch: Record<string, string | null>) {
    setFilters(patch);
    window.requestAnimationFrame(() => moreButtonRef.current?.focus());
  }

  function handleCreated(result: ExpedienteCreatedResult) {
    closeCreate();
    setNotice(
      result.attributionFailed
        ? { kind: 'attribution', id: result.id, fullName: result.fullName }
        : { kind: 'created', fullName: result.fullName },
    );
    // La lista vuelve a «Abiertas», sin filtros y por «Creada» descendente (spec §9.4).
    const alreadyDefault =
      !filters.view &&
      !urlSearch &&
      !filters.documentNumber &&
      !filters.allViews &&
      !filters.status &&
      !sort &&
      page === 1;
    if (alreadyDefault) {
      void loadPage({ soft: true });
      return;
    }
    setDocumentDraft('');
    setQuery({
      page: 1,
      sortBy: null,
      sortDir: null,
      filters: { view: null, search: null, documentNumber: null, allViews: null, status: null },
    });
  }

  const loadingCell = summary === null;
  const cell = (
    view: ExpedienteListView,
    label: string,
    hint: string | undefined,
    visual?: React.ReactNode,
  ): PulseCellData => ({
    id: view,
    label,
    hint,
    value: loadingCell ? null : groupCount(view),
    // §9.1: «{rótulo}, {n} oportunidades»; sin dato la primitive dice «No disponible».
    ...(loadingCell ? {} : { accessibleName: `${label}, ${plural(groupCount(view))}` }),
    state: loadingCell ? 'error' : 'idle',
    onClick: () => changeView(view),
    pressed: effectiveView === view,
    ...(visual ? { visual } : {}),
    ...(view === 'open' && summaryError && !listError
      ? { onRetry: () => void loadPage({ soft: true }) }
      : {}),
  });

  const openStages = statusesOf('open');
  const summaryCells: PulseCellData[] = [
    cell(
      'open',
      'Abiertas',
      'Sin instalar ni cerrar',
      loadingCell ? undefined : (
        <StackedBar
          ariaLabel="Reparto por etapa"
          size="sm"
          showValue
          segments={openStages.map((status, index) => ({
            key: status,
            label: getStageDisplay(status).label,
            value: stageCount(status),
            ramp: STAGE_RAMP[index] ?? 4,
          }))}
        />
      ),
    ),
    cell(
      'converted',
      'En instalación',
      `Listas ${stageCount(ExpedienteStatus.LISTO_PARA_INSTALACION)} · Agendadas ${stageCount(ExpedienteStatus.INSTALACION_AGENDADA)}`,
    ),
    cell(
      'archive',
      'Cerradas',
      `Activo ${stageCount(ExpedienteStatus.CLIENTE_ACTIVO)} · Descartado ${stageCount(ExpedienteStatus.DESCARTADO)}`,
    ),
    {
      ...cell('all', 'Total', 'En las tres pestañas'),
      value: loadingCell ? null : sumCounts(ALL_STATUSES, counts),
    },
  ];

  const activeSortValue = `${activeSort?.by ?? 'createdAt'}:${activeSort?.dir ?? 'desc'}`;
  const responsibleName = (expediente: ExpedienteRecord): string => {
    if (!expediente.assignedTo) return 'Sin asignar';
    const employee = employees.find((item) => item.id === expediente.assignedTo);
    return employee ? employeeName(employee) : 'No disponible';
  };

  const groupLabel = (expediente: ExpedienteRecord) =>
    getExpedienteViewLabel(
      resolveExpedienteViewForStatus(normalizeStatus(expediente.status) as ExpedienteStatus),
    );
  const protectedRow = (expediente: ExpedienteRecord) =>
    Boolean(expediente.anonymizedAt || expediente.privacyRestricted);
  const segmentLabel = (expediente: ExpedienteRecord) =>
    CUSTOMER_SEGMENT_OPTIONS.find((option) => option.value === expediente.customerSegment)?.label ??
    'Sin tipo de cliente';
  const municipality = (expediente: ExpedienteRecord) =>
    addressList || protectedRow(expediente) ? (
      privacyDisplayValue(
        expediente.anonymizedAt ? null : formatMunicipio(expediente.municipality || ''),
        {
          privacyRestricted: expediente.privacyRestricted,
          anonymizedAt: expediente.anonymizedAt,
          emptyValue: 'Sin municipio',
        },
      )
    ) : (
      <RestrictedByRole />
    );
  const detailHref = (expediente: ExpedienteRecord) =>
    `/dashboard/crm/expedientes/${expediente.id}`;
  const rowLink = (expediente: ExpedienteRecord) =>
    canRead ? (
      <Button asChild variant="bare" className="min-w-0 max-w-full">
        <Link href={detailHref(expediente)} title={expedienteName(expediente)}>
          <span className="min-w-0 truncate text-sm font-semibold text-iwana-primary underline-offset-4 group-hover/row:underline dark:text-white/90">
            {expedienteName(expediente)}
          </span>
        </Link>
      </Button>
    ) : (
      <span
        className="block min-w-0 truncate text-sm font-semibold"
        title={expedienteName(expediente)}
      >
        {expedienteName(expediente)}
      </span>
    );
  const stageStatus = (expediente: ExpedienteRecord) => normalizeStatus(expediente.status);

  const announcement =
    initialLoading && expedientes.length === 0
      ? 'Cargando oportunidades…'
      : refreshing
        ? 'Actualizando oportunidades…'
        : listError
          ? ''
          : `${plural(meta.total)}${
              effectiveView === 'all'
                ? ' en todas las pestañas'
                : ` en «${getExpedienteViewLabel(effectiveView)}»`
            }${hasActiveFilters ? ', con los filtros aplicados' : ''}`;

  const tabValue = effectiveView === 'all' ? 'all' : activeView;
  const loadingRows = initialLoading && expedientes.length === 0;
  const stageTrigger = statusFilter ? `Etapa: ${getStageDisplay(statusFilter).label}` : 'Etapa';
  const activeChips = [
    statusFilter
      ? {
          key: 'status',
          text: `Etapa: ${getStageDisplay(statusFilter).label}`,
          patch: { status: null },
        }
      : null,
    urlDocument
      ? { key: 'document', text: `Documento: ${urlDocument}`, patch: { documentNumber: null } }
      : null,
    allViewsEnabled ? { key: 'all', text: 'Todas las pestañas', patch: { allViews: null } } : null,
  ].filter((chip): chip is NonNullable<typeof chip> => chip !== null);

  const stageFilter = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="secondary" size="md">
          {stageTrigger}
          <ChevronDown aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent width="w-64" aria-label="Etapa">
        {[null, ...stageOptions].map((status) => {
          const checked = status === statusFilter;
          return (
            <DropdownMenuItem
              key={status ?? 'todas'}
              role="menuitemradio"
              aria-checked={checked}
              onClick={() => chooseStage(status)}
            >
              {status ? getStageDisplay(status).label : 'Todas las etapas'}
              {status && summary ? (
                <span className="ml-auto tabular-nums text-iwana-neutral-700 dark:text-iwana-neutral-400">
                  {stageCount(status)}
                </span>
              ) : null}
              {checked ? <Check aria-hidden="true" className="ml-1" /> : null}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const mobileSort = (
    <div className="md:hidden">
      <Select
        aria-label="Ordenar por"
        value={activeSortValue}
        onChange={(event) => {
          const [by, dir] = event.target.value.split(':');
          setSort(
            event.target.value === 'createdAt:desc'
              ? null
              : { by: by as string, dir: dir === 'asc' ? 'asc' : 'desc' },
          );
        }}
        options={SORT_OPTIONS}
      />
    </div>
  );

  return (
    <div className="min-w-0 space-y-3 pb-6">
      <PageHeader
        title="Oportunidades"
        description="Registra y da seguimiento a tus oportunidades comerciales."
        actions={
          canCreate ? (
            <Button ref={createButtonRef} type="button" onClick={() => setCreateOpen(true)}>
              <Plus aria-hidden="true" />
              Nueva oportunidad
            </Button>
          ) : undefined
        }
      />

      {notice ? (
        <Alert
          variant={notice.kind === 'created' ? 'success' : 'warning'}
          live={notice.kind === 'created' ? 'polite' : 'assertive'}
          onClose={() => setNotice(null)}
          action={
            notice.kind === 'attribution' && canRead ? (
              <Button variant="secondary" size="sm" asChild>
                <Link href={`/dashboard/crm/expedientes/${notice.id}`}>
                  Abrir detalle para corregirlo
                </Link>
              </Button>
            ) : undefined
          }
        >
          <AlertTitle>
            {notice.kind === 'created'
              ? 'Oportunidad creada'
              : 'La oportunidad se creó, pero falta el asesor de origen'}
          </AlertTitle>
          <AlertDescription>
            {notice.kind === 'created'
              ? `«${notice.fullName}» quedó en «Nuevo», en la pestaña Abiertas.`
              : 'La oportunidad se creó, pero no se pudo guardar el asesor de origen. Puedes corregirlo desde el detalle.'}
          </AlertDescription>
        </Alert>
      ) : null}

      {canRead ? (
        <PulseStrip
          cells={summaryCells}
          loading={summaryLoading}
          density="compact"
          ariaLabel="Cifras de oportunidades"
          labels={{
            unavailable: 'No disponible',
            noData: 'Sin dato disponible',
            retry: 'Reintentar',
            updating: 'Actualizando',
          }}
        />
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
          <AlertTitle>No pudimos cargar las oportunidades</AlertTitle>
          <AlertDescription>
            Revisa tu conexión e inténtalo de nuevo. Si el problema continúa, avisa a soporte.
          </AlertDescription>
        </Alert>
      ) : null}

      {outOfRangeNotice ? (
        <Alert variant="warning" live="polite">
          <AlertTitle>Página fuera de rango</AlertTitle>
          <AlertDescription>{outOfRangeNotice}</AlertDescription>
        </Alert>
      ) : null}

      <Card ref={tableShellRef} padding="none" busy={refreshing} className="overflow-hidden">
        <Tabs
          variant="underline"
          value={tabValue}
          onValueChange={(view) => changeView(view as TabView)}
        >
          <TabsList
            aria-label="Grupos de oportunidades"
            className="border-b border-line-subtle px-2 sm:px-4 md:px-5"
          >
            {EXPEDIENTE_TAB_VIEWS.map((view) => {
              const ViewIcon = getExpedienteViewIcon(view);
              return (
                // El nombre va en `aria-label`: un sufijo `sr-only` dentro del rótulo suma un espacio antes de la coma
                // en los navegadores (el texto con `position: absolute` se trata como bloque). El nombre empieza por el rótulo visible (2.5.3).
                <TabsTrigger
                  key={view}
                  value={view}
                  className="max-sm:gap-1.5 max-sm:px-2"
                  {...(summary !== null
                    ? {
                        'aria-label': `${getExpedienteViewLabel(view)}, ${plural(groupCount(view))}`,
                      }
                    : {})}
                >
                  <ViewIcon aria-hidden="true" className="max-sm:hidden" />
                  <span>{getExpedienteViewLabel(view)}</span>
                  {/* El conteo se muestra también en 0: sin él, «En instalación» parecía sin cargar. Bajo `sm` se oculta (como el icono, que a 375 px desborda 9 px) para que las tres pestañas quepan; sigue en el `aria-label`. */}
                  {summary !== null ? (
                    <Badge
                      variant="primary"
                      className="tabular-nums max-sm:hidden"
                      aria-hidden="true"
                    >
                      {groupCount(view)}
                    </Badge>
                  ) : null}
                </TabsTrigger>
              );
            })}
          </TabsList>

          <ListToolbar
            className="py-3"
            search={{
              value: urlSearch,
              onSearchChange: (value) => setFilters({ search: value.trim() || null }),
              label: 'Buscar oportunidad',
              placeholder: 'Buscar por nombre…',
            }}
            filters={
              <>
                {stageFilter}
                {mobileSort}
              </>
            }
            moreFilters={{
              activeCount: (urlDocument ? 1 : 0) + (allViewsEnabled ? 1 : 0),
              onOpen: () => setMoreOpen(true),
              buttonRef: moreButtonRef,
            }}
          />

          {activeChips.length > 0 ? (
            <div
              role="group"
              aria-label="Filtros activos"
              className="flex flex-wrap items-center gap-2 px-4 pb-4 md:px-5"
            >
              {activeChips.map((chip) => (
                <FilterChip
                  key={chip.key}
                  removable
                  removeLabel={`Quitar el filtro ${chip.text}`}
                  onRemove={() => removeChip(chip.patch)}
                >
                  {chip.text}
                </FilterChip>
              ))}
              <Button type="button" variant="ghost" size="sm" onClick={clearFilters}>
                Limpiar filtros
              </Button>
            </div>
          ) : null}

          <div className="sr-only" aria-live="polite" aria-atomic="true">
            {announcement}
          </div>

          <TabsContent
            value={tabValue}
            tabIndex={-1}
            className="mt-0"
            {...(tabValue === 'all'
              ? { 'aria-labelledby': undefined, 'aria-label': 'Total de oportunidades' }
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
                    <Button type="button" variant="secondary" size="sm" onClick={clearFilters}>
                      Limpiar filtros
                    </Button>
                  ) : emptyActionKind === 'create' && canCreate ? (
                    <Button type="button" size="sm" onClick={() => setCreateOpen(true)}>
                      Nueva oportunidad
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <>
                <div className="hidden md:block">
                  <Table
                    caption="Oportunidades"
                    busy={initialLoading || refreshing}
                    busyLabel={
                      initialLoading ? 'Cargando oportunidades…' : 'Actualizando oportunidades…'
                    }
                  >
                    <TableHeader>
                      <tr>
                        <TableSortableHead
                          field="fullName"
                          activeSort={activeSort}
                          onSortChange={setSort}
                        >
                          Oportunidad
                        </TableSortableHead>
                        <TableHead>Etapa</TableHead>
                        <TableHead>Origen</TableHead>
                        <TableSortableHead
                          field="createdAt"
                          activeSort={activeSort}
                          onSortChange={setSort}
                        >
                          Creada
                        </TableSortableHead>
                        <TableHead>
                          <span className="sr-only">Abrir la ficha</span>
                        </TableHead>
                      </tr>
                    </TableHeader>
                    <TableBody>
                      {loadingRows ? <TableSkeletonRows columns={5} rows={5} identity /> : null}

                      {expedientes.map((expediente) => (
                        <TableRow
                          key={expediente.id}
                          {...(canRead
                            ? { onActivate: () => router.push(detailHref(expediente)) }
                            : {})}
                        >
                          <TableCell className="w-full max-w-0">
                            <div className="flex min-w-0 items-center gap-3">
                              <span aria-hidden="true">
                                <Avatar name={expedienteName(expediente)} shape="tile" size="md" />
                              </span>
                              <div className="min-w-0">
                                <div className="flex min-w-0 items-center gap-2">
                                  {rowLink(expediente)}
                                  <PrivacyMarks marks={expediente.privacyMarks ?? []} />
                                </div>
                                <p className="truncate text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                                  {segmentLabel(expediente)}
                                </p>
                              </div>
                            </div>
                          </TableCell>
                          <TableCell>
                            <div className="flex flex-col items-start gap-1">
                              <StageBadge status={stageStatus(expediente)} />
                              {effectiveView === 'all' ? (
                                <span className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                                  {groupLabel(expediente)}
                                </span>
                              ) : null}
                            </div>
                          </TableCell>
                          <TableCell className="min-w-44">
                            <p className="whitespace-nowrap text-sm">
                              {formatAcquisitionChannel(expediente.acquisitionChannel)}
                            </p>
                            <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                              {municipality(expediente)}
                            </p>
                          </TableCell>
                          <TableCell>
                            <span className="whitespace-nowrap tabular-nums">
                              {createdAtLabel(expediente.createdAt)}
                            </span>
                          </TableCell>
                          <TableCell className="w-10 text-right">
                            {canRead ? (
                              <ChevronRight
                                aria-hidden="true"
                                className="ml-auto size-4 text-iwana-neutral-700 dark:text-iwana-neutral-400"
                              />
                            ) : null}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>

                <div className="md:hidden">
                  <DataList
                    label="Oportunidades"
                    loading={loadingRows}
                    loadingLabel="Cargando oportunidades…"
                  >
                    {expedientes.map((expediente) => (
                      <DataListItem
                        key={expediente.id}
                        avatar={<Avatar name={expedienteName(expediente)} shape="tile" size="md" />}
                        title={rowLink(expediente)}
                        subtitle={segmentLabel(expediente)}
                        {...(canRead
                          ? { onActivate: () => router.push(detailHref(expediente)) }
                          : {})}
                        meta={
                          <>
                            <StageBadge status={stageStatus(expediente)} />
                            {effectiveView === 'all' ? (
                              <span className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                                {groupLabel(expediente)}
                              </span>
                            ) : null}
                            <dl className="mt-1 grid w-full gap-1.5 border-t border-line-subtle pt-3 text-sm">
                              {[
                                {
                                  label: 'Origen',
                                  icon: Megaphone,
                                  value: formatAcquisitionChannel(expediente.acquisitionChannel),
                                },
                                {
                                  label: 'Responsable',
                                  icon: UserRound,
                                  value: responsibleName(expediente),
                                },
                                {
                                  label: 'Municipio',
                                  icon: MapPin,
                                  value: municipality(expediente),
                                },
                                {
                                  label: 'Creada',
                                  icon: CalendarDays,
                                  value: createdAtLabel(expediente.createdAt),
                                },
                              ].map(({ label, icon: Icon, value }) => (
                                <div key={label} className="flex items-center gap-2">
                                  <dt className="sr-only">{label}</dt>
                                  <Icon
                                    aria-hidden="true"
                                    className="size-4 shrink-0 text-iwana-neutral-700 dark:text-iwana-neutral-400"
                                  />
                                  <dd className="min-w-0 truncate">{value}</dd>
                                </div>
                              ))}
                            </dl>
                          </>
                        }
                      />
                    ))}
                  </DataList>
                </div>
              </>
            )}
          </TabsContent>
        </Tabs>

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

      {moreOpen ? (
        <Dialog open onOpenChange={(next) => !next && setMoreOpen(false)}>
          <DialogContent size="sm">
            <DialogHeader>
              <DialogTitle>Más filtros</DialogTitle>
            </DialogHeader>
            <DialogBody>
              <div className="space-y-4">
                {canLookupDocument ? (
                  <Input
                    id="expediente-document-filter"
                    label="Documento"
                    value={documentDraft}
                    onChange={(event) => setDocumentDraft(event.target.value)}
                    placeholder="Número de documento"
                    autoComplete="off"
                  />
                ) : null}
                <Checkbox
                  label="Buscar en todas las pestañas"
                  checked={allViewsEnabled}
                  disabled={!urlSearch && !documentDraft.trim() && !allViewsEnabled}
                  aria-describedby="expediente-all-views-help"
                  onChange={(event) =>
                    setFilters({ allViews: event.target.checked ? '1' : null, status: null })
                  }
                />
                <p
                  id="expediente-all-views-help"
                  className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400"
                >
                  {allViewsEnabled
                    ? 'Muestra coincidencias de las tres pestañas; la columna Etapa dice en cuál está cada una.'
                    : 'Se activa cuando escribes un nombre o un documento.'}
                </p>
              </div>
            </DialogBody>
            <DialogFooter>
              {hasActiveFilters ? (
                <Button type="button" variant="ghost" onClick={clearFilters}>
                  Limpiar filtros
                </Button>
              ) : null}
              <Button type="button" onClick={() => setMoreOpen(false)}>
                Listo
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}

      {createOpen ? (
        <ExpedienteCreateDialog
          employees={employees}
          returnFocusRef={createButtonRef}
          onClose={closeCreate}
          onCreated={handleCreated}
        />
      ) : null}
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
