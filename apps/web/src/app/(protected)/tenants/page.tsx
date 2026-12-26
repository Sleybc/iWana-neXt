'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, AlertDescription, Button, ConfirmDialog, PageHeader } from '@iwana/ui';
import { X } from 'lucide-react';
import {
  countOf,
  FilterSummary,
  type FiguresState,
  type FilterSummaryCard,
} from '@/components/shared/FilterSummary';
import { TenantsTable, type SortDir, type SortField } from '@/components/tenants/TenantsTable';
import { TENANT_ATTENTION_STATUSES, type TenantStatusCounts } from '@iwana/shared';
import { ApiError, tenantApi, type TenantListItem } from '@/lib/api-client';
import { mergeUrlSearchParams, withSearchParams } from '@/lib/merge-url-search-params';
import { useRetryFocus } from '@/lib/use-retry-focus';
import { PICKER_SOFT_CAP } from '@/lib/picker-soft-cap';
import { PLATFORM_UI_COPY } from '@/lib/platform-ui-copy';
import { isTenantStatus, labelForTenantStatus, type TenantStatus } from '@/lib/tenant-status-label';

type TenantConfirmAction = {
  type: 'suspend' | 'activate';
  id: string;
};

/** ADR-064 analogía web: page size / soft-cap previo → load-more por offset. */
const TENANTS_PAGE_SIZE = PICKER_SOFT_CAP;
const SEARCH_DEBOUNCE_MS = 300;

const VALID_SORT_FIELDS = new Set<SortField>(['name', 'status', 'updatedAt', 'createdAt']);
const VALID_SORT_DIRS = new Set<SortDir>(['asc', 'desc']);

type CardKey = 'active' | 'provisioning' | 'attention' | 'all';

/** «Total» no filtra por estado. */
const CARD_STATUSES: Record<Exclude<CardKey, 'all'>, readonly TenantStatus[]> = {
  active: ['ACTIVE'],
  provisioning: ['PROVISIONING'],
  attention: TENANT_ATTENTION_STATUSES,
};

const CARD_KEYS: readonly CardKey[] = ['active', 'provisioning', 'attention', 'all'];

/**
 * `status` es el de siempre (enlaces del inicio y de avisos): abre su tarjeta y, si no es una
 * tarjeta, su tramo. `group` distingue la tarjeta sin tramo de atención y el chip único.
 */
function parseSelection(
  status: string | null,
  group: string | null,
): { card: CardKey; part: TenantStatus | null } {
  if (status && isTenantStatus(status)) {
    if (status === 'ACTIVE') return { card: 'active', part: group === 'active' ? status : null };
    if (status === 'PROVISIONING') {
      return { card: 'provisioning', part: group === 'provisioning' ? status : null };
    }
    return { card: status === 'INACTIVE' ? 'all' : 'attention', part: status };
  }
  return { card: group === 'attention' ? 'attention' : 'all', part: null };
}

const companies = (count: number) => countOf(count, 'empresa', 'empresas');

const sumStatuses = (statuses: readonly TenantStatus[], counts: TenantStatusCounts | null) =>
  statuses.reduce((sum, status) => sum + (counts?.byStatus[status] ?? 0), 0);

function summaryCards(
  counts: TenantStatusCounts | null,
  search: string,
): FilterSummaryCard<CardKey>[] {
  const { cards } = PLATFORM_UI_COPY.tenants;
  const plural = (status: TenantStatus) => labelForTenantStatus(status, { form: 'plural' });
  const value = (statuses: readonly TenantStatus[]) => sumStatuses(statuses, counts);
  const statusPart = (status: TenantStatus, series: 'chart-1' | 'chart-3' | 'chart-1-alt') => ({
    id: status,
    label: plural(status),
    series,
    value: value([status]),
  });
  const suspended = value(['SUSPENDED']);

  return [
    {
      key: 'active',
      label: cards.active.label,
      description: cards.active.line,
      chartName: cards.active.chart,
      value: value(CARD_STATUSES.active),
      parts: [statusPart('ACTIVE', 'chart-1')],
    },
    {
      key: 'provisioning',
      label: cards.provisioning.label,
      description: cards.provisioning.line,
      chartName: cards.provisioning.chart,
      value: value(CARD_STATUSES.provisioning),
      parts: [statusPart('PROVISIONING', 'chart-1')],
    },
    {
      key: 'attention',
      label: cards.attention.label,
      description: countOf(suspended, 'suspendida', 'suspendidas'),
      chartName: cards.attention.chart,
      value: value(CARD_STATUSES.attention),
      parts: [
        statusPart('PROVISIONING_FAILED', 'chart-1'),
        statusPart('SUSPENDED', 'chart-3'),
        statusPart('MARKED_FOR_DELETION', 'chart-1-alt'),
      ],
    },
    {
      key: 'all',
      label: cards.all.label,
      description: search ? cards.all.searchLine : cards.all.line,
      chartName: cards.all.chart,
      value: counts?.total ?? 0,
      parts: [
        ...(['active', 'provisioning', 'attention'] as const).map((card, index) => ({
          id: card,
          card,
          label: cards[card].label,
          series: (['chart-1', 'chart-3', 'chart-1-alt'] as const)[index]!,
          value: value(CARD_STATUSES[card]),
        })),
        {
          id: 'INACTIVE',
          label: plural('INACTIVE'),
          series: 'chart-4-strong',
          value: value(['INACTIVE']),
        },
      ],
    },
  ];
}

function parseSortField(value: string | null): SortField {
  return VALID_SORT_FIELDS.has(value as SortField) ? (value as SortField) : 'createdAt';
}

function parseSortDir(value: string | null): SortDir {
  return VALID_SORT_DIRS.has(value as SortDir) ? (value as SortDir) : 'desc';
}

export default function TenantsPage() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const tenantsRef = useRef<TenantListItem[]>([]);

  const [tenants, setTenants] = useState<TenantListItem[]>([]);
  const [counts, setCounts] = useState<{
    search: string;
    data: TenantStatusCounts | null;
    failed: boolean;
  } | null>(null);
  const [countsBusy, setCountsBusy] = useState(true);
  const [countsToken, setCountsToken] = useState(0);
  const [listToken, setListToken] = useState(0);
  const listRead = useRef(0);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const tableFocus = useRetryFocus<HTMLHeadingElement, HTMLDivElement>(isLoading, Boolean(error));
  const directoryTitleRef = tableFocus.resultsRef;
  const [announcement, setAnnouncement] = useState('');
  // La URL es la única fuente de verdad de los filtros. Antes había un espejo
  // en estado sincronizado en las dos direcciones y entraba en ping-pong.
  const { card, part } = parseSelection(searchParams.get('status'), searchParams.get('group'));
  const statusKey = (part ? [part] : card === 'all' ? [] : CARD_STATUSES[card]).join(',');
  const sortField = parseSortField(searchParams.get('sort'));
  const sortDir = parseSortDir(searchParams.get('dir'));
  const urlSearch = searchParams.get('search')?.trim() ?? '';
  // El buscador conserva lo tecleado mientras la URL se actualiza con retardo.
  const [searchInput, setSearchInput] = useState(urlSearch);
  const lastWrittenSearchRef = useRef(urlSearch);
  const [notification, setNotification] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<TenantConfirmAction | null>(null);
  const [isConfirmingAction, setIsConfirmingAction] = useState(false);
  const successDismissTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  tenantsRef.current = tenants;
  const fetchKey = `${urlSearch}|${statusKey}`;
  const viewKey = `${urlSearch}|${card}|${part ?? ''}`;
  const announcedKey = useRef(viewKey);

  const updateUrl = useCallback(
    (patch: Partial<Record<'search' | 'status' | 'group' | 'sort' | 'dir', string | null>>) => {
      const query = mergeUrlSearchParams(new URLSearchParams(window.location.search), patch);
      if (query === new URLSearchParams(window.location.search).toString()) {
        return;
      }
      router.replace(withSearchParams(pathname, query), { scroll: false });
    },
    [pathname, router],
  );

  // Navegación externa (atrás, chips, enlaces): la URL manda sobre el buscador,
  // salvo que el cambio lo hayamos escrito nosotros.
  useEffect(() => {
    if (urlSearch !== lastWrittenSearchRef.current) {
      lastWrittenSearchRef.current = urlSearch;
      setSearchInput(urlSearch);
    }
  }, [urlSearch]);

  useEffect(() => {
    const next = searchInput.trim();
    if (next === lastWrittenSearchRef.current) {
      return;
    }
    const timer = setTimeout(() => {
      lastWrittenSearchRef.current = next;
      updateUrl({ search: next || null });
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [searchInput, updateUrl]);

  /** Pulsar la tarjeta elegida no la quita: muestra su grupo completo. */
  const selectCard = useCallback(
    (next: CardKey) =>
      updateUrl({
        status: next === 'active' || next === 'provisioning' ? CARD_STATUSES[next][0]! : null,
        group: next === 'attention' ? 'attention' : null,
      }),
    [updateUrl],
  );

  const selectPart = (id: string) => {
    const pressed = id === part;
    if (card === 'active' || card === 'provisioning') {
      updateUrl({ status: id, group: pressed ? null : card });
      return;
    }
    updateUrl({
      status: pressed ? null : id,
      group: pressed && card === 'attention' ? 'attention' : null,
    });
  };

  const handleSortChange = useCallback(
    (field: SortField, dir: SortDir) =>
      updateUrl({
        sort: field === 'createdAt' ? null : field,
        dir: field === 'createdAt' && dir === 'desc' ? null : dir,
      }),
    [updateUrl],
  );

  const clearSuccessDismissTimer = useCallback(() => {
    if (successDismissTimerRef.current) {
      clearTimeout(successDismissTimerRef.current);
      successDismissTimerRef.current = null;
    }
  }, []);

  const showNotification = useCallback(
    (type: 'success' | 'error', message: string) => {
      clearSuccessDismissTimer();
      setNotification({ type, message });
      if (type === 'success') {
        successDismissTimerRef.current = setTimeout(() => {
          setNotification(null);
          successDismissTimerRef.current = null;
        }, 3000);
      }
    },
    [clearSuccessDismissTimer],
  );

  useEffect(() => {
    return () => {
      clearSuccessDismissTimer();
    };
  }, [clearSuccessDismissTimer]);

  const upsertTenantInState = useCallback((tenant: TenantListItem) => {
    const merge = (current: TenantListItem[]) =>
      current.map((item) => (item.id === tenant.id ? { ...item, ...tenant } : item));
    setTenants(merge);
  }, []);

  // Una respuesta atrasada no pisa a la vigente; las cifras de otra búsqueda no se conservan.
  useEffect(() => {
    let active = true;
    setCountsBusy(true);
    setCounts((current) => (current?.search === urlSearch && current.data ? current : null));
    void (async () => {
      try {
        const data = await tenantApi.statusCounts(urlSearch);
        if (active) setCounts({ search: urlSearch, data, failed: false });
      } catch {
        if (active) {
          setCounts((current) => ({
            search: urlSearch,
            data: current?.search === urlSearch ? current.data : null,
            failed: true,
          }));
        }
      } finally {
        if (active) setCountsBusy(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [urlSearch, countsToken]);

  const loadTenants = useCallback(
    async (options?: { append?: boolean }) => {
      const append = options?.append === true;
      const read = append ? listRead.current : ++listRead.current;
      const statuses = statusKey ? (statusKey.split(',') as TenantStatus[]) : [];
      try {
        if (append) {
          setIsLoadingMore(true);
        } else {
          setIsLoading(true);
          setIsLoadingMore(false);
        }
        setError(null);
        const response = await tenantApi.list({
          limit: TENANTS_PAGE_SIZE,
          offset: append ? tenantsRef.current.length : 0,
          ...(statuses.length ? { status: statuses.length > 1 ? statuses : statuses[0]! } : {}),
          ...(urlSearch ? { search: urlSearch } : {}),
        });
        if (read !== listRead.current) return;
        // Con paginación por desplazamiento, un cambio de estado entre páginas puede repetir filas.
        setTenants((current) =>
          append
            ? [...current, ...response.filter((row) => current.every((item) => item.id !== row.id))]
            : response,
        );
        setHasMore(response.length === TENANTS_PAGE_SIZE);
      } catch {
        if (read !== listRead.current) return;
        setError(PLATFORM_UI_COPY.dashboard.directoryError);
        if (!append) {
          setTenants([]);
          setHasMore(false);
        }
      }
      if (append) {
        setIsLoadingMore(false);
      } else {
        setIsLoading(false);
        setLoadedKey(`${urlSearch}|${statusKey}`);
      }
    },
    [urlSearch, statusKey],
  );

  useEffect(() => {
    void loadTenants();
  }, [loadTenants, listToken]);

  const refresh = useCallback(() => {
    setCountsToken((token) => token + 1);
    setListToken((token) => token + 1);
  }, []);

  const currentCounts = counts?.search === urlSearch ? counts : null;
  const figuresState: FiguresState = !currentCounts
    ? 'loading'
    : !currentCounts.data
      ? 'missing'
      : currentCounts.failed
        ? 'stale'
        : 'ready';
  const cards = summaryCards(currentCounts?.data ?? null, urlSearch);
  const activeCard = cards.find((item) => item.key === card)!;
  const partLabel = part ? labelForTenantStatus(part, { form: 'plural' }) : null;
  const groupName = partLabel ? `${activeCard.label}, ${partLabel}` : activeCard.label;
  const total = !currentCounts?.data
    ? null
    : !part && card === 'all'
      ? currentCounts.data.total
      : sumStatuses(
          part ? [part] : CARD_STATUSES[card as Exclude<CardKey, 'all'>],
          currentCounts.data,
        );

  // Cada filtro nuevo anuncia su resultado cuando llegan lista y cifras; la carga inicial no.
  useEffect(() => {
    const { tenants: copy } = PLATFORM_UI_COPY;
    if (announcedKey.current === viewKey) return;
    if (loadedKey !== fetchKey || countsBusy || figuresState === 'loading') {
      setAnnouncement(copy.updating);
      return;
    }
    announcedKey.current = viewKey;
    setAnnouncement(
      error
        ? ''
        : total === null
          ? copy.announceWithoutCount(groupName)
          : `${companies(total)} en ${groupName}`,
    );
  }, [countsBusy, error, fetchKey, figuresState, groupName, loadedKey, total, viewKey]);

  const executeSuspend = useCallback(
    async (id: string) => {
      try {
        await tenantApi.suspend(id);
        refresh();
        showNotification('success', PLATFORM_UI_COPY.tenants.suspendSuccess);
      } catch (err) {
        console.error('Error suspending tenant:', err);
        showNotification('error', PLATFORM_UI_COPY.tenants.actionError);
      }
    },
    [refresh, showNotification],
  );

  const executeActivate = useCallback(
    async (id: string) => {
      try {
        await tenantApi.activate(id);
        refresh();
        showNotification('success', PLATFORM_UI_COPY.tenants.activateSuccess);
      } catch (err) {
        console.error('Error activating tenant:', err);
        showNotification('error', PLATFORM_UI_COPY.tenants.actionError);
      }
    },
    [refresh, showNotification],
  );

  const handleSuspend = useCallback((id: string) => {
    setPendingConfirm({ type: 'suspend', id });
  }, []);

  const handleActivate = useCallback((id: string) => {
    setPendingConfirm({ type: 'activate', id });
  }, []);

  const handleConfirmPending = useCallback(async () => {
    if (!pendingConfirm) {
      return;
    }

    setIsConfirmingAction(true);
    try {
      if (pendingConfirm.type === 'suspend') {
        await executeSuspend(pendingConfirm.id);
      } else {
        await executeActivate(pendingConfirm.id);
      }
    } finally {
      setIsConfirmingAction(false);
      setPendingConfirm(null);
    }
  }, [executeActivate, executeSuspend, pendingConfirm]);

  const handleRetryProvisioning = useCallback(
    async (id: string) => {
      try {
        setTenants((current) =>
          current.map((tenant) =>
            tenant.id === id
              ? {
                  ...tenant,
                  status: 'PROVISIONING',
                  updatedAt: new Date().toISOString(),
                }
              : tenant,
          ),
        );

        const retriedTenant = await tenantApi.retryProvisioning(id);
        upsertTenantInState(retriedTenant);
        setCountsToken((token) => token + 1);

        const resolvedTenant = await tenantApi.waitForProvisioning(id, {
          maxAttempts: 10,
          onTick: upsertTenantInState,
        });

        upsertTenantInState(resolvedTenant);
        refresh();

        if (resolvedTenant.status === 'PROVISIONING_FAILED') {
          showNotification('error', PLATFORM_UI_COPY.tenants.actionError);
          return;
        }

        showNotification('success', PLATFORM_UI_COPY.tenants.retrySuccess);
      } catch (err) {
        console.error('Error retrying provisioning.');
        refresh();

        const copy = PLATFORM_UI_COPY.tenants;
        let message: string = copy.actionError;
        if (err instanceof ApiError && err.status === 409) {
          if (err.code === 'TENANT_PROVISIONING_IN_PROGRESS') {
            message = copy.retryInProgress;
          } else if (err.code === 'TENANT_NOT_RETRYABLE') {
            message = copy.retryNotAllowed;
          }
        }
        showNotification('error', message);
      }
    },
    [refresh, showNotification, upsertTenantInState],
  );

  const tableRows = useMemo(
    () =>
      tenants.map((tenant) => ({
        id: tenant.id,
        name: tenant.name,
        slug: tenant.slug,
        status: tenant.status,
        contactEmail: tenant.contactEmail,
        updatedAt: tenant.updatedAt,
        createdAt: tenant.createdAt,
      })),
    [tenants],
  );

  const pendingTenantName =
    pendingConfirm != null
      ? (tenants.find((tenant) => tenant.id === pendingConfirm.id)?.name ?? 'esta empresa')
      : '';

  return (
    <div className="space-y-5">
      {notification ? (
        <Alert
          variant={notification.type === 'error' ? 'error' : 'success'}
          density="compact"
          action={
            <Button
              type="button"
              variant="ghost"
              size="icon-lg"
              aria-label="Cerrar notificación"
              onClick={() => {
                clearSuccessDismissTimer();
                setNotification(null);
              }}
            >
              <X aria-hidden="true" />
            </Button>
          }
        >
          <AlertDescription>{notification.message}</AlertDescription>
        </Alert>
      ) : null}

      <ConfirmDialog
        open={pendingConfirm?.type === 'suspend'}
        onOpenChange={(open) => {
          if (!open) setPendingConfirm(null);
        }}
        title="Suspender empresa"
        description={
          <>
            Se suspenderá <strong>{pendingTenantName}</strong>. Los usuarios de esa empresa no
            podrán acceder hasta que se reactive.
          </>
        }
        confirmLabel="Sí, suspender"
        tone="destructive"
        loading={isConfirmingAction}
        returnFocusFallbackRef={directoryTitleRef}
        onConfirm={() => {
          void handleConfirmPending();
        }}
      />

      <ConfirmDialog
        open={pendingConfirm?.type === 'activate'}
        onOpenChange={(open) => {
          if (!open) setPendingConfirm(null);
        }}
        title="Reactivar empresa"
        description={
          <>
            Se reactivará <strong>{pendingTenantName}</strong> y sus usuarios recuperarán el acceso
            según su estado individual.
          </>
        }
        confirmLabel="Sí, reactivar"
        loading={isConfirmingAction}
        returnFocusFallbackRef={directoryTitleRef}
        onConfirm={() => {
          void handleConfirmPending();
        }}
      />

      <PageHeader
        title={PLATFORM_UI_COPY.navigation.tenants}
        description={PLATFORM_UI_COPY.tenants.subtitle}
      />

      {isLoading ? <span className="sr-only">{PLATFORM_UI_COPY.tenants.loading}</span> : null}
      <p role="status" className="sr-only">
        {announcement}
      </p>

      <FilterSummary
        label={PLATFORM_UI_COPY.tenants.figuresLabel}
        cards={cards}
        activeKey={card}
        pressedPart={part}
        state={figuresState}
        countText={companies}
        onSelectCard={selectCard}
        onSelectPart={selectPart}
        refreshing={countsBusy}
        onRetry={error ? undefined : () => setCountsToken((token) => token + 1)}
      />

      <TenantsTable
        tenants={tableRows}
        isLoading={isLoading}
        error={error}
        // El reintento del listado relee también las cifras: deben cuadrar.
        onRetry={tableFocus.track(refresh)}
        errorRef={tableFocus.errorRef}
        searchQuery={searchInput}
        onSearchChange={setSearchInput}
        listName={PLATFORM_UI_COPY.tenants.listName(groupName)}
        hasGroup={card !== 'all' || part !== null}
        onSuspend={handleSuspend}
        onActivate={handleActivate}
        onRetryProvisioning={handleRetryProvisioning}
        hasMore={hasMore}
        isLoadingMore={isLoadingMore}
        onLoadMore={() => void loadTenants({ append: true })}
        sortField={sortField}
        sortDir={sortDir}
        onSortChange={handleSortChange}
        titleRef={directoryTitleRef}
      />
    </div>
  );
}
