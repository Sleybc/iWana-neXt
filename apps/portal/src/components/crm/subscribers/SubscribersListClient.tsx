'use client';

import Link from 'next/link';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Panel,
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Card,
  EmptyState,
  ListToolbar,
  SkeletonBlock,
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
  PageHeader,
} from '@iwana/ui';
import type {
  ListMeta,
  SubscriberListItem,
  SubscriberLookupItem,
  SubscriberTag,
} from '@iwana/shared';
import {
  AccessPermissionKey,
  ACTIVATED_SUBSCRIBER_STATUSES,
  COUNTRY_PHONE_PREFIX,
  CustomerSegment,
  MAX_SUBSCRIBER_SEARCH_LENGTH,
  PersonType,
  SubscriberStatus,
} from '@iwana/shared';
import { CircleDashed, Plus } from 'lucide-react';
import {
  ApiError,
  type ListSubscribersParams,
  subscriberTagsApi,
  subscribersApi,
  tenantSelfApi,
} from '@/lib/api-client';
import { useAuth } from '@/components/auth/AuthProvider';
import { usePermissions } from '@/components/access-control/permissions-context';
import { EMPTY_LIST_META, listPageWindow, normalizeListMeta } from '@/lib/list-meta';
import { PORTAL_DEFAULT_PAGE_SIZE } from '@/lib/portal-page-size';
import { useTableQueryState } from '@/lib/use-table-query-state';
import { privacyDisplayValue } from '@/components/privacy/privacy-display';
import {
  CUSTOMER_SEGMENT_OPTIONS,
  PERSON_TYPE_OPTIONS,
  STRATUM_OPTIONS,
  SUBSCRIBER_STATUS_META,
  SUBSCRIBER_STATUS_OPTIONS,
  formatSubscriberDate,
  formatSubscriberName,
  formatSubscriberActivationPending,
  formatSubscriberPrimaryService,
} from './subscriber-ui';
import { SubscriberMobileCard } from './SubscriberMobileCard';
import { SubscriberDerivedBadges } from './SubscriberDerivedBadges';
import { SubscriberListIdentity } from './SubscriberListIdentity';
import { deriveSubscriberListBadges } from './subscriber-badges';
import { SubscriberMoreFilters, type SubscriberActiveFilter } from './SubscriberMoreFilters';
import { SubscriberPeek } from './SubscriberPeek';
import { SubscriberTagChips } from './tags/SubscriberTagChips';
import {
  SubscriberQueueChips,
  SUBSCRIBER_QUEUE_OPTIONS,
  type SubscriberQueueKey,
} from './SubscriberQueueChips';

const SUBSCRIBERS_RESOURCE = { singular: 'suscriptor', plural: 'suscriptores' } as const;

const FILTER_KEYS = [
  'search',
  'status',
  'personType',
  'customerSegment',
  'stratum',
  'tagId',
  'mode',
  'queue',
  'peek',
] as const;

/** Rótulos visibles por campo lógico — solo se activan si `sortableFields` los autoriza. */
const SORTABLE_COLUMN_LABELS: Record<string, string> = {
  createdAt: 'Creado',
  status: 'Estado',
  customerSegment: 'Segmento',
  personType: 'Tipo',
};

const PAGE_OUT_OF_RANGE_NOTICE = 'Esa página ya no existe. Mostrando la última página disponible.';
const SUBSCRIBER_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Colas que son un estado del suscriptor: el chip y el select «Estado» muestran lo mismo. */
const STATUS_QUEUES: Partial<Record<string, SubscriberStatus>> = {
  active: SubscriberStatus.ACTIVE,
  suspended: SubscriberStatus.SUSPENDED,
};

function statusQueueFor(status: string): SubscriberQueueKey | null {
  if (status === SubscriberStatus.ACTIVE) return 'active';
  return status === SubscriberStatus.SUSPENDED ? 'suspended' : null;
}

function getSupportedTenantPhonePrefix(countryCode: string | null | undefined): string | null {
  const normalizedCode = countryCode?.trim().toUpperCase();
  return normalizedCode ? (COUNTRY_PHONE_PREFIX[normalizedCode] ?? null) : null;
}

/** Errores propios de la búsqueda por identificador (SR-12): 429 con espera y 503 fail-closed. */
function mapError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 429 && error.code === 'SUBSCRIBER_LOOKUP_RATE_LIMITED') {
      const retryAfter = (error.details as { retryAfterSeconds?: unknown } | undefined)
        ?.retryAfterSeconds;
      const minutes =
        typeof retryAfter === 'number' ? Math.max(1, Math.ceil(retryAfter / 60)) : null;
      return `Hiciste muchas búsquedas por documento, teléfono o correo en la última hora.${
        minutes
          ? ` Podrás volver a buscar en ${minutes} ${minutes === 1 ? 'minuto' : 'minutos'}.`
          : ' Intenta de nuevo más tarde.'
      }`;
    }
    if (
      error.status === 503 &&
      (error.code === 'RATE_LIMIT_STORE_UNAVAILABLE' || error.code === 'PRIVACY_AUDIT_UNAVAILABLE')
    ) {
      return 'La búsqueda no está disponible en este momento. Intenta de nuevo en unos minutos.';
    }
  }
  return 'No fue posible cargar los suscriptores. Intenta de nuevo.';
}

function buildPageMetaFixture(
  partial: Partial<ListMeta>,
  dataLength: number,
  limit: number,
): ListMeta {
  return normalizeListMeta(
    {
      mode: 'page',
      page: partial.page ?? 1,
      limit: partial.limit ?? limit,
      total: partial.total ?? dataLength,
      ...(partial.totalPages !== undefined ? { totalPages: partial.totalPages } : {}),
      ...(partial.hasMore !== undefined ? { hasMore: partial.hasMore } : {}),
      nextCursor: null,
      totalIsEstimate: false,
      capabilities: partial.capabilities ?? {
        randomAccess: true,
        sortableFields: [],
      },
      sort: partial.sort ?? null,
    },
    { dataLength, limit },
  );
}

function SubscribersListClientInner() {
  const router = useRouter();
  const tableShellRef = useRef<HTMLDivElement | null>(null);
  const rowRefs = useRef(new Map<string, HTMLTableRowElement>());
  const mobileSummaryRefs = useRef(new Map<string, HTMLButtonElement>());
  const peekOriginRef = useRef<{
    subscriberId: string;
    index: number;
    trigger: HTMLElement;
  } | null>(null);
  const outOfRangeShownRef = useRef(false);
  const hasLoadedOnceRef = useRef(false);
  const requestIdRef = useRef(0);
  const queueCountsRequestIdRef = useRef(0);
  const { user } = useAuth();
  const { hasPermission } = usePermissions();
  const canSeeListPhones = hasPermission(AccessPermissionKey.CRM_SUBSCRIBERS_CONTACT_LIST);
  // El prefijo sale de GET /tenants/me, que se autoriza con `tenant.read` (ADR-120).
  const canReadTenantProfile = hasPermission(AccessPermissionKey.TENANT_READ);

  const {
    page,
    pageSize,
    sort,
    sortBy,
    sortDir,
    filters,
    setPage,
    setPageSize,
    setSort,
    setFilters,
    setQuery,
  } = useTableQueryState({
    filterKeys: FILTER_KEYS,
    defaultPageSize: PORTAL_DEFAULT_PAGE_SIZE,
  });
  const setQueryRef = useRef(setQuery);

  useEffect(() => {
    setQueryRef.current = setQuery;
  }, [setQuery]);

  const [records, setRecords] = useState<SubscriberListItem[]>([]);
  const [identifierMatches, setIdentifierMatches] = useState<SubscriberLookupItem[]>([]);
  // Catálogo de etiquetas para el filtro; si falla, el filtro simplemente no se muestra.
  const [tagCatalog, setTagCatalog] = useState<SubscriberTag[]>([]);
  useEffect(() => {
    let active = true;
    Promise.resolve()
      .then(() => subscriberTagsApi.list())
      .then((data) => {
        if (active) setTagCatalog(Array.isArray(data) ? data : []);
      })
      .catch(() => {
        if (active) setTagCatalog([]);
      });
    return () => {
      active = false;
    };
  }, []);
  const tagOptions = useMemo(
    () => tagCatalog.map((item) => ({ value: item.id, label: item.name })),
    [tagCatalog],
  );
  const [meta, setMeta] = useState<ListMeta>(EMPTY_LIST_META);
  const [initialLoading, setInitialLoading] = useState(true);
  const [showInitialSkeleton, setShowInitialSkeleton] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [queueCounts, setQueueCounts] = useState<Awaited<
    ReturnType<typeof subscribersApi.queueCounts>
  > | null>(null);
  const [queueCountsLoading, setQueueCountsLoading] = useState(true);
  const [queueCountsError, setQueueCountsError] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filtersButtonRef = useRef<HTMLButtonElement | null>(null);
  const [countryPrefix, setCountryPrefix] = useState<string | null>(null);
  const [activeRowId, setActiveRowId] = useState<string | null>(null);
  const [outOfRangeNotice, setOutOfRangeNotice] = useState<string | null>(null);
  const [searchDraft, setSearchDraft] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  useEffect(() => {
    let active = true;
    // El prefijo solo sirve para los teléfonos del listado: quien no los recibe, o no puede leer el
    // perfil de la empresa, no lo consulta (sin el prefijo las acciones de teléfono se ocultan).
    if (!canSeeListPhones || !canReadTenantProfile) {
      setCountryPrefix(null);
      return () => {
        active = false;
      };
    }

    setCountryPrefix(null);
    void tenantSelfApi
      .getMe()
      .then((tenant) => {
        if (active) setCountryPrefix(getSupportedTenantPhonePrefix(tenant.countryCode));
      })
      .catch(() => {
        // Un 403 (techo de rol) o un fallo se tratan igual: sin prefijo y sin aviso.
        if (active) setCountryPrefix(null);
      });

    return () => {
      active = false;
    };
  }, [canSeeListPhones, canReadTenantProfile, user?.tenantId]);

  const urlStatus = ACTIVATED_SUBSCRIBER_STATUSES.find((status) => status === filters.status) ?? '';
  const personTypeFilter = filters.personType ?? '';
  const segmentFilter = filters.customerSegment ?? '';
  const stratumFilter = filters.stratum ?? '';
  const tagFilter = filters.tagId ?? '';
  const queueFilter = filters.queue ?? '';
  const queueSlug = SUBSCRIBER_QUEUE_OPTIONS.some((item) => item.value === queueFilter)
    ? (queueFilter as SubscriberQueueKey)
    : null;
  const peekParam = filters.peek ?? '';
  const peekId = SUBSCRIBER_ID_PATTERN.test(peekParam) ? peekParam : null;

  const queueStatus = queueSlug ? (STATUS_QUEUES[queueSlug] ?? null) : null;
  // Con una cola de estado manda la cola: un `status` en la URL se ignora y se limpia.
  const statusFilter = queueStatus ? '' : urlStatus;

  const sortableFields = meta.capabilities.sortableFields;
  const canSort = sortableFields.length > 0;
  const activeSort = sort && sortableFields.includes(sort.by) ? sort : null;

  useEffect(() => {
    const obsoleteStatus = Boolean(filters.status && !urlStatus);
    const clearStatus = obsoleteStatus || Boolean(filters.status && queueStatus);
    if (filters.search || filters.mode || clearStatus) {
      setQuery(
        {
          ...(obsoleteStatus ? { page: 1 } : {}),
          filters: { search: null, mode: null, ...(clearStatus ? { status: null } : {}) },
        },
        { history: 'replace' },
      );
    }
  }, [filters.search, filters.mode, filters.status, urlStatus, queueStatus, setQuery]);

  useEffect(
    () => () => {
      ++requestIdRef.current;
    },
    [],
  );

  // La pausa al teclear es la de `ListToolbar` (200 ms): aquí no se suma otra.
  const debouncedSearch = searchDraft.trim();

  useEffect(() => {
    if (debouncedSearch === appliedSearch) return;
    if (page !== 1) {
      setQuery({ page: 1 }, { history: 'replace' });
      return;
    }
    setAppliedSearch(debouncedSearch);
  }, [appliedSearch, debouncedSearch, page, setQuery]);

  const searchTerm = page === 1 ? debouncedSearch : appliedSearch;
  const listParams = useMemo((): ListSubscribersParams => {
    const params: ListSubscribersParams = {
      page,
      limit: pageSize,
    };
    // `ListToolbar` no limita el largo del campo: el tope se aplica al pedir.
    // El campo ya limita lo que se escribe; el corte queda como frontera con la API (pegado, URL).
    if (searchTerm) params.search = searchTerm.slice(0, MAX_SUBSCRIBER_SEARCH_LENGTH);
    if (queueStatus) params.status = queueStatus;
    else if (statusFilter) params.status = statusFilter;
    if (personTypeFilter) params.personType = personTypeFilter as PersonType;
    if (segmentFilter) params.customerSegment = segmentFilter as CustomerSegment;
    if (stratumFilter) params.stratum = Number(stratumFilter);
    if (tagFilter) params.tagId = tagFilter;
    if (queueSlug === 'contactPending') params.contactPending = true;
    if (queueSlug === 'pendingActivation') params.pendingActivation = true;
    if (queueSlug === 'fiscalIncomplete') params.fiscalIncomplete = true;
    if (queueSlug === 'withoutLiveServices') params.withoutLiveServices = true;
    // El BE ignora sortBy fuera de sortableFields (Ola 2 deuda: hoy []).
    if (sortBy && sortDir) {
      params.sortBy = sortBy;
      params.sortDir = sortDir;
    }
    return params;
  }, [
    page,
    pageSize,
    personTypeFilter,
    segmentFilter,
    sortBy,
    sortDir,
    statusFilter,
    stratumFilter,
    tagFilter,
    searchTerm,
    queueSlug,
    queueStatus,
  ]);

  const loadQueueCounts = useCallback(async () => {
    const requestId = ++queueCountsRequestIdRef.current;
    setQueueCountsLoading(true);
    setQueueCountsError(false);
    try {
      const counts = await subscribersApi.queueCounts();
      if (requestId === queueCountsRequestIdRef.current) setQueueCounts(counts);
    } catch {
      if (requestId === queueCountsRequestIdRef.current) {
        setQueueCounts(null);
        setQueueCountsError(true);
      }
    } finally {
      if (requestId === queueCountsRequestIdRef.current) setQueueCountsLoading(false);
    }
  }, []);

  const invalidateQueueCountsRequest = useCallback(() => {
    ++queueCountsRequestIdRef.current;
  }, []);

  useEffect(() => {
    void loadQueueCounts();
    return invalidateQueueCountsRequest;
  }, [invalidateQueueCountsRequest, loadQueueCounts]);

  const loadPage = useCallback(async (params: ListSubscribersParams, opts?: { soft?: boolean }) => {
    const requestId = ++requestIdRef.current;
    const soft = opts?.soft === true && hasLoadedOnceRef.current;
    if (soft) {
      setRefreshing(true);
    } else {
      setInitialLoading(true);
    }
    setError(null);

    try {
      const response = await subscribersApi.list(params);
      if (requestId !== requestIdRef.current) return;
      const nextMeta = normalizeListMeta(response.meta, {
        dataLength: response.data.length,
        ...(params.limit !== undefined ? { limit: params.limit } : {}),
      });
      const requestedPage = params.page ?? 1;
      const totalPages = nextMeta.totalPages ?? 0;

      if (totalPages > 0 && requestedPage > totalPages) {
        if (!outOfRangeShownRef.current) {
          outOfRangeShownRef.current = true;
          setOutOfRangeNotice(PAGE_OUT_OF_RANGE_NOTICE);
        }
        setQueryRef.current({ page: totalPages }, { history: 'replace' });
        return;
      }

      if (response.data.length === 0 && requestedPage > 1 && nextMeta.total > 0) {
        const fallback = Math.max(1, totalPages || requestedPage - 1);
        setQueryRef.current({ page: fallback }, { history: 'replace' });
        return;
      }

      setRecords(response.data);
      setIdentifierMatches(response.identifierMatches ?? []);
      setMeta(
        buildPageMetaFixture(
          { ...nextMeta, page: nextMeta.page ?? requestedPage },
          response.data.length,
          params.limit ?? PORTAL_DEFAULT_PAGE_SIZE,
        ),
      );
      hasLoadedOnceRef.current = true;
    } catch (loadError) {
      if (requestId !== requestIdRef.current) return;
      setError(mapError(loadError));
      if (!soft) {
        setRecords([]);
        setIdentifierMatches([]);
        setMeta(EMPTY_LIST_META);
      }
    } finally {
      if (requestId === requestIdRef.current) {
        setInitialLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!initialLoading || records.length > 0) {
      setShowInitialSkeleton(false);
      return;
    }

    const timeoutId = window.setTimeout(() => setShowInitialSkeleton(true), 300);
    return () => window.clearTimeout(timeoutId);
  }, [initialLoading, records.length]);

  const refreshAfterLifecycle = useCallback(async () => {
    await Promise.all([loadPage(listParams, { soft: true }), loadQueueCounts()]);
  }, [listParams, loadPage, loadQueueCounts]);

  useEffect(() => {
    const requestIdState = requestIdRef;
    void loadPage(listParams, { soft: true });
    return () => {
      ++requestIdState.current;
    };
  }, [listParams, loadPage]);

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

  const hasFiltersBesideQueue = Boolean(
    searchDraft.trim() ||
    statusFilter ||
    personTypeFilter ||
    segmentFilter ||
    stratumFilter ||
    tagFilter,
  );
  const hasActiveFilters = hasFiltersBesideQueue || Boolean(queueSlug);

  const pageCount = meta.totalPages ?? (meta.total > 0 ? 1 : 0);
  const effectivePage = meta.page ?? page;
  const { from, to } = listPageWindow({
    page: effectivePage,
    limit: meta.limit || pageSize,
    total: meta.total,
  });

  const showPager = !initialLoading && meta.total > 0;
  const showPageSize = showPager && meta.total > Math.min(...[10, 20, 50]);

  // Quitar filtros desmonta el control pulsado: el foco pasa a «Más filtros», que siempre existe.
  function clearFilters() {
    filtersButtonRef.current?.focus();
    setSearchDraft('');
    setAppliedSearch('');
    setFilters({
      search: null,
      queue: null,
      status: null,
      personType: null,
      customerSegment: null,
      stratum: null,
      tagId: null,
    });
  }

  function selectQueue(queue: SubscriberQueueKey) {
    setFilters({
      queue: queueSlug === queue ? null : queue,
      ...(STATUS_QUEUES[queue] ? { status: null } : {}),
    });
  }

  const activeFilterItems: SubscriberActiveFilter[] = [];
  if (queueSlug) {
    const option = SUBSCRIBER_QUEUE_OPTIONS.find((item) => item.value === queueSlug);
    if (option) activeFilterItems.push({ key: 'queue', label: 'Cola', value: option.label });
  }
  if (statusFilter) {
    activeFilterItems.push({
      key: 'status',
      label: 'Estado',
      value: SUBSCRIBER_STATUS_OPTIONS.find((item) => item.value === statusFilter)?.label ?? '',
    });
  }
  if (personTypeFilter) {
    activeFilterItems.push({
      key: 'personType',
      label: 'Tipo de persona',
      value: PERSON_TYPE_OPTIONS.find((item) => item.value === personTypeFilter)?.label ?? '',
    });
  }
  if (segmentFilter) {
    activeFilterItems.push({
      key: 'customerSegment',
      label: 'Segmento',
      value: CUSTOMER_SEGMENT_OPTIONS.find((item) => item.value === segmentFilter)?.label ?? '',
    });
  }
  if (stratumFilter) {
    activeFilterItems.push({
      key: 'stratum',
      label: 'Estrato',
      value: STRATUM_OPTIONS.find((item) => item.value === stratumFilter)?.label ?? '',
    });
  }

  if (tagFilter) {
    activeFilterItems.push({
      key: 'tagId',
      label: 'Etiqueta',
      value: tagCatalog.find((item) => item.id === tagFilter)?.name ?? 'Etiqueta eliminada',
    });
  }

  function removeFilter(key: string) {
    filtersButtonRef.current?.focus();
    setFilters({ [key]: null });
  }

  function openPeek(subscriberId: string, index: number, trigger: HTMLElement) {
    peekOriginRef.current = { subscriberId, index, trigger };
    setActiveRowId(subscriberId);
    setQuery({ filters: { peek: subscriberId } }, { history: 'push' });
  }

  function closePeek() {
    setQuery({ filters: { peek: null } }, { history: 'replace' });
    window.requestAnimationFrame(() => {
      const origin = peekOriginRef.current;
      const isMobileViewport = window.matchMedia('(max-width: 767px)').matches;
      const currentTrigger = origin
        ? isMobileViewport
          ? mobileSummaryRefs.current.get(origin.subscriberId)
          : rowRefs.current.get(origin.subscriberId)
        : null;
      const trigger = currentTrigger ?? origin?.trigger;
      if (trigger?.isConnected) {
        trigger.focus({ preventScroll: true });
        return;
      }

      const fallbackIndex = Math.min(origin?.index ?? 0, records.length - 1);
      const fallbackSubscriber = records[fallbackIndex];
      if (fallbackSubscriber) {
        const fallbackTrigger = isMobileViewport
          ? mobileSummaryRefs.current.get(fallbackSubscriber.id)
          : rowRefs.current.get(fallbackSubscriber.id);
        fallbackTrigger?.focus({ preventScroll: true });
        return;
      }

      tableShellRef.current?.focus();
    });
  }

  useEffect(() => {
    if (!peekParam || peekId) return;
    setQuery({ filters: { peek: null } }, { history: 'replace' });
  }, [peekId, peekParam, setQuery]);

  useEffect(() => {
    if (records.length === 0) {
      setActiveRowId(null);
      return;
    }
    if (!activeRowId || !records.some((record) => record.id === activeRowId)) {
      setActiveRowId(records[0]?.id ?? null);
    }
  }, [activeRowId, records]);

  function handleRowKeyDown(
    event: React.KeyboardEvent<HTMLTableRowElement>,
    subscriberId: string,
    index: number,
  ) {
    if (event.target !== event.currentTarget) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      openPeek(subscriberId, index, event.currentTarget);
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;

    event.preventDefault();
    const nextIndex = Math.max(
      0,
      Math.min(records.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)),
    );
    const next = records[nextIndex];
    if (!next) return;
    setActiveRowId(next.id);
    rowRefs.current.get(next.id)?.focus();
  }

  function renderHead(field: string | null, label: string) {
    if (field && sortableFields.includes(field)) {
      return (
        <TableSortableHead
          field={field}
          activeSort={activeSort}
          onSortChange={setSort}
          loading={refreshing}
        >
          {label}
        </TableSortableHead>
      );
    }
    return <TableHead>{label}</TableHead>;
  }

  const panelSortOptions = useMemo(() => {
    const options = [{ value: '', label: 'Orden por defecto' }];
    for (const field of sortableFields) {
      const label = SORTABLE_COLUMN_LABELS[field] ?? field;
      options.push({ value: `${field}:asc`, label: `${label} · ascendente` });
      options.push({ value: `${field}:desc`, label: `${label} · descendente` });
    }
    return options;
  }, [sortableFields]);

  const panelSortValue = activeSort ? `${activeSort.by}:${activeSort.dir}` : '';

  const canCreateOpportunity =
    hasPermission(AccessPermissionKey.CRM_EXPEDIENTES_LIST) &&
    hasPermission(AccessPermissionKey.CRM_EXPEDIENTES_MANAGE);
  const canSeeCutoffAgenda = hasPermission(AccessPermissionKey.CRM_BILLING_CYCLES_READ);

  return (
    <div className="space-y-6 pb-6">
      <PageHeader
        title="Suscriptores"
        description="Consulta y gestiona el ciclo de vida comercial de los suscriptores de la empresa."
        actions={
          canSeeCutoffAgenda || canCreateOpportunity ? (
            <>
              {canSeeCutoffAgenda ? (
                <Button asChild variant="secondary">
                  <Link href="/dashboard/crm/subscribers/agenda-corte">Agenda de corte</Link>
                </Button>
              ) : null}
              {canCreateOpportunity ? (
                <Button asChild>
                  <Link href="/dashboard/crm/expedientes#nueva-oportunidad">
                    <Plus aria-hidden="true" />
                    Nueva oportunidad
                  </Link>
                </Button>
              ) : null}
            </>
          ) : undefined
        }
      />

      {error ? (
        <Alert
          variant="error"
          action={
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => void loadPage(listParams)}
            >
              Reintentar
            </Button>
          }
        >
          <AlertTitle>No fue posible cargar los suscriptores</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}

      {outOfRangeNotice ? (
        <Alert variant="warning" live="polite">
          <AlertTitle>Página fuera de rango</AlertTitle>
          <AlertDescription>{outOfRangeNotice}</AlertDescription>
        </Alert>
      ) : null}

      {identifierMatches.length > 0 ? (
        <Panel title="Coincidencias por documento, teléfono o correo">
          <ul className="flex flex-col gap-1">
            {identifierMatches.map((match) => (
              <li key={match.id}>
                <Button asChild variant="link">
                  <Link href={`/dashboard/crm/subscribers/${match.id}`}>
                    {match.displayName?.trim() || 'Suscriptor sin nombre'}
                  </Link>
                </Button>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}

      <Card padding="none" busy={refreshing}>
        <ListToolbar
          search={{
            value: searchDraft,
            onSearchChange: setSearchDraft,
            label: 'Buscar suscriptor',
            maxLength: MAX_SUBSCRIBER_SEARCH_LENGTH,
            placeholder: 'Nombre, documento, teléfono o correo',
          }}
          moreFilters={{
            activeCount: [
              statusFilter,
              personTypeFilter,
              segmentFilter,
              stratumFilter,
              tagFilter,
            ].filter(Boolean).length,
            onOpen: () => setFiltersOpen(true),
            buttonRef: filtersButtonRef,
          }}
        />

        <div className="space-y-3 px-4 pb-4 md:px-5">
          <SubscriberQueueChips
            counts={queueCounts}
            loading={queueCountsLoading}
            error={queueCountsError}
            selected={queueSlug}
            onSelect={selectQueue}
            onRetry={() => void loadQueueCounts()}
          />
          <SubscriberMoreFilters
            open={filtersOpen}
            onOpenChange={setFiltersOpen}
            status={queueStatus ?? statusFilter}
            personType={personTypeFilter}
            segment={segmentFilter}
            stratum={stratumFilter}
            tag={tagFilter}
            tagOptions={tagOptions}
            activeFilters={activeFilterItems}
            hasActiveFilters={hasActiveFilters}
            onRemoveFilter={removeFilter}
            onClearFilters={clearFilters}
            sortValue={panelSortValue}
            sortOptions={panelSortOptions}
            showSort={canSort}
            sortDisabled={refreshing}
            onApply={(draft) => {
              const [sortBy, sortDir] = draft.sortValue.split(':');
              let nextSortBy: string | null = null;
              let nextSortDir: 'asc' | 'desc' | null = null;
              if (
                sortBy &&
                sortableFields.includes(sortBy) &&
                (sortDir === 'asc' || sortDir === 'desc')
              ) {
                nextSortBy = sortBy;
                nextSortDir = sortDir;
              }
              // Sin cola, o con una cola de estado, «Estado» y los chips son el mismo filtro.
              const stateDrivesQueue = !queueSlug || Boolean(queueStatus);
              const nextQueue = stateDrivesQueue ? statusQueueFor(draft.status) : queueSlug;
              setQuery(
                {
                  page: 1,
                  sortBy: nextSortBy,
                  sortDir: nextSortDir,
                  filters: {
                    queue: nextQueue,
                    status: stateDrivesQueue && nextQueue ? null : draft.status || null,
                    personType: draft.personType || null,
                    customerSegment: draft.segment || null,
                    stratum: draft.stratum || null,
                    tagId: draft.tag || null,
                  },
                },
                { history: 'replace' },
              );
            }}
          />
        </div>

        <div ref={tableShellRef} tabIndex={-1}>
          {records.length > 0 || (initialLoading && showInitialSkeleton) ? (
            <div
              className="space-y-3 px-4 pb-4 md:hidden"
              aria-busy={initialLoading || refreshing || undefined}
            >
              {initialLoading && showInitialSkeleton && records.length === 0 ? (
                <>
                  <p role="status" className="sr-only">
                    Cargando suscriptores…
                  </p>
                  <ul aria-label="Suscriptores" className="space-y-3">
                    {Array.from({ length: 5 }, (_, index) => (
                      <li key={`subscriber-mobile-skeleton-${index}`}>
                        <SkeletonBlock className="h-40 rounded-2xl" />
                      </li>
                    ))}
                  </ul>
                </>
              ) : null}
              {!initialLoading && records.length > 0 ? (
                <ul aria-label="Suscriptores" className="space-y-3">
                  {records.map((subscriber, index) => (
                    <SubscriberMobileCard
                      key={subscriber.id}
                      subscriber={subscriber}
                      index={index}
                      countryPrefix={countryPrefix}
                      onOpen={openPeek}
                      onSummaryRef={(subscriberId, trigger) => {
                        if (trigger) mobileSummaryRefs.current.set(subscriberId, trigger);
                        else mobileSummaryRefs.current.delete(subscriberId);
                      }}
                    />
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}

          {!initialLoading && !error && records.length === 0 && identifierMatches.length === 0 ? (
            <EmptyState
              {...(hasActiveFilters &&
              !(queueSlug === 'pendingActivation' && !hasFiltersBesideQueue)
                ? {
                    action: (
                      <Button type="button" variant="secondary" onClick={clearFilters}>
                        Limpiar filtros
                      </Button>
                    ),
                  }
                : {})}
              variant="embedded"
              icon={<CircleDashed />}
              title={
                queueSlug === 'pendingActivation' && !hasFiltersBesideQueue
                  ? 'Nada por activar'
                  : hasActiveFilters
                    ? 'No se encontraron resultados'
                    : 'Aún no hay suscriptores'
              }
              message={
                queueSlug === 'pendingActivation' && !hasFiltersBesideQueue
                  ? 'No hay suscriptores por activar.'
                  : hasActiveFilters
                    ? 'Ajusta la búsqueda o limpia los filtros para ver otros suscriptores.'
                    : 'Los suscriptores aparecen después de su primera activación.'
              }
            />
          ) : null}

          {records.length > 0 || initialLoading ? (
            <div className="hidden md:block">
              <Table
                caption="Listado de suscriptores"
                busy={initialLoading || refreshing}
                busyLabel={initialLoading ? 'Cargando suscriptores…' : 'Actualizando suscriptores…'}
              >
                <TableHeader>
                  <tr>
                    {renderHead(null, 'Suscriptor')}
                    {renderHead(null, 'Servicio principal')}
                    {renderHead('status', 'Estado')}
                    {renderHead('createdAt', 'Creado')}
                  </tr>
                </TableHeader>
                <TableBody>
                  {initialLoading && showInitialSkeleton && records.length === 0 ? (
                    <TableSkeletonRows columns={4} rows={5} />
                  ) : null}

                  {!initialLoading &&
                    records.map((subscriber, index) => {
                      const service = formatSubscriberPrimaryService(subscriber);
                      const activationPending = formatSubscriberActivationPending(subscriber);

                      return (
                        <TableRow
                          key={subscriber.id}
                          ref={(node) => {
                            if (node) rowRefs.current.set(subscriber.id, node);
                            else rowRefs.current.delete(subscriber.id);
                          }}
                          tabIndex={activeRowId === subscriber.id ? 0 : -1}
                          onFocus={() => setActiveRowId(subscriber.id)}
                          onKeyDown={(event) => handleRowKeyDown(event, subscriber.id, index)}
                          onActivate={() => {
                            const row = rowRefs.current.get(subscriber.id);
                            if (!row) return;
                            row.focus();
                            openPeek(subscriber.id, index, row);
                          }}
                        >
                          <TableCell>
                            <Button asChild variant="bare">
                              <Link
                                href={`/dashboard/crm/subscribers/${encodeURIComponent(subscriber.id)}`}
                              >
                                <div className="min-w-0">
                                  <p className="font-semibold text-iwana-primary dark:text-white/90">
                                    {privacyDisplayValue(
                                      subscriber.anonymizedAt
                                        ? null
                                        : formatSubscriberName(subscriber),
                                      {
                                        privacyRestricted: subscriber.privacyRestricted,
                                        anonymizedAt: subscriber.anonymizedAt,
                                      },
                                    )}
                                  </p>
                                  <SubscriberListIdentity
                                    subscriber={subscriber}
                                    className="mt-1 block"
                                  />
                                </div>
                              </Link>
                            </Button>
                            <SubscriberDerivedBadges
                              badges={deriveSubscriberListBadges(subscriber)}
                              className="mt-1"
                            />
                            <SubscriberTagChips tags={subscriber.tags} className="mt-1" />
                          </TableCell>
                          <TableCell>
                            <p className="font-medium">{service.title}</p>
                            {activationPending ? (
                              <p className="mt-1 text-sm font-medium">{activationPending}</p>
                            ) : null}
                            {service.details ? (
                              <p className="mt-1 text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
                                {service.details}
                              </p>
                            ) : null}
                          </TableCell>
                          <TableCell>
                            <Badge variant={SUBSCRIBER_STATUS_META[subscriber.status].variant}>
                              {SUBSCRIBER_STATUS_META[subscriber.status].label}
                            </Badge>
                          </TableCell>
                          <TableCell>
                            <span className="tabular-nums">
                              {formatSubscriberDate(subscriber.createdAt)}
                            </span>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                </TableBody>
              </Table>
            </div>
          ) : null}

          {showPager ? (
            <TablePager
              page={effectivePage}
              pageCount={Math.max(1, pageCount)}
              onPageChange={setPage}
              from={from}
              to={to}
              total={meta.total}
              resource={SUBSCRIBERS_RESOURCE}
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
        </div>
      </Card>
      <SubscriberPeek
        open={Boolean(peekId)}
        subscriberId={peekId}
        projectedContact={records.find((record) => record.id === peekId) ?? null}
        countryPrefix={countryPrefix}
        onClose={closePeek}
        onChanged={refreshAfterLifecycle}
        onGoToServices={() => {
          if (!peekId) return;
          router.push(`/dashboard/crm/subscribers/${encodeURIComponent(peekId)}?tab=servicios`);
        }}
      />
    </div>
  );
}

export function SubscribersListClient() {
  return (
    <Suspense
      fallback={
        <div className="space-y-4" aria-busy="true">
          <SkeletonBlock className="h-20 rounded-2xl" />
          <SkeletonBlock className="h-64 rounded-2xl" />
        </div>
      }
    >
      <SubscribersListClientInner />
    </Suspense>
  );
}
