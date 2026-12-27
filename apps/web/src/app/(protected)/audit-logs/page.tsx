'use client';

// Página Historial de cambios (contrato DS §3.33, «Consola de plataforma»). Las cifras, el grupo y
// el tramo los resuelve el servidor; el listado y el CSV piden el mismo corte que el resumen.
import { usePathname, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  AlertDescription,
  Button,
  FilterChip,
  formatInt,
  PageHeader,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@iwana/ui';
import {
  AUDIT_HISTORY_GROUPS,
  isAuditHistoryFilter,
  type AuditHistoryGroup,
  type AuditHistoryPart,
  type AuditHistorySummary,
  type AuditHistoryWindow,
} from '@iwana/shared';
import { PlatformTenantPicker } from '@/components/shared/PlatformTenantPicker';
import {
  countOf,
  FilterSummary,
  type FiguresState,
  type FilterSummaryCard,
} from '@/components/shared/FilterSummary';
import { AuditLogsTable, type AuditEmptyState } from '@/components/audit/AuditLogsTable';
import {
  ApiError,
  auditApi,
  platformAuditApi,
  tenantApi,
  type AuditCsvExportParams,
  type AuditLogEntry,
  type AuditLogQueryParams,
  type AuditSummaryParams,
  type TenantListItem,
} from '@/lib/api-client';
import { findTenantBySlug } from '@/lib/find-tenant-by-slug';
import { localDayEndIso, localDayStartIso, toLocalDay } from '@/lib/audit-date';
import { mergeUrlSearchParams, withSearchParams } from '@/lib/merge-url-search-params';
import { PLATFORM_DEFAULT_PAGE_SIZE, parsePlatformPageSize } from '@/lib/platform-page-size';
import { PLATFORM_UI_COPY } from '@/lib/platform-ui-copy';
import { useRetryFocus } from '@/lib/use-retry-focus';

const COPY = PLATFORM_UI_COPY.audit;

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 100);
}

type ViewMode = 'basic' | 'technical';
type TenantsState = 'loading' | 'ready' | 'error';
type AuditScope = 'platform' | 'tenant';
type DateRange = { fromDate?: string; toDate?: string };
type CardKey = AuditHistoryGroup | 'total';
/** Tarjeta y tramo; `group: null` es «Total». */
type Selection = { group: AuditHistoryGroup | null; part: AuditHistoryPart | null };

const TOTAL: Selection = { group: null, part: null };
const WINDOW_MS: Record<AuditHistoryWindow, number> = {
  '24h': 24 * 60 * 60 * 1000,
  '7d': 7 * 24 * 60 * 60 * 1000,
};

function parseViewMode(value: string | null): ViewMode {
  return value === 'technical' ? 'technical' : 'basic';
}

function parseAuditScope(value: string | null): AuditScope {
  return value === 'empresa' || value === 'tenant' ? 'tenant' : 'platform';
}

function parseSelection(groupValue: string | null, partValue: string | null): Selection {
  const group = AUDIT_HISTORY_GROUPS.find((item) => item === groupValue) ?? null;
  const part = partValue as AuditHistoryPart | null;
  return {
    group,
    part: part && isAuditHistoryFilter(group ?? undefined, part) ? part : null,
  };
}

const changes = (count: number) => countOf(count, 'cambio', 'cambios');

const CARD_LABELS: Record<CardKey, string> = {
  critical: COPY.criticalChanges,
  access: COPY.accesses,
  security: COPY.security,
  total: COPY.total,
};

function partLabel(part: AuditHistoryPart): string {
  return COPY.parts[part];
}

/** «{n} más que antes», con el periodo completo solo para lector de pantalla. */
function comparisonLine(
  current: number,
  previous: number | undefined,
  dates: boolean,
  window: AuditHistoryWindow,
) {
  if (dates) return COPY.lineDates;
  if (previous === undefined) return COPY.lineNoComparison;
  const difference = current - previous;
  const period = window === '24h' ? COPY.summaryPrevious24h : COPY.summaryPrevious7d;
  const line = COPY.lineDelta(difference, formatInt(Math.abs(difference)));
  return (
    // `title`: la tarjeta recorta la línea y solo lo pone si es texto plano.
    <span title={line}>
      <span aria-hidden="true">{line}</span>
      <span className="sr-only">{COPY.summaryDelta(difference, period)}</span>
    </span>
  );
}

function summaryCards(
  data: AuditHistorySummary | null,
  dates: boolean,
  window: AuditHistoryWindow,
): FilterSummaryCard<CardKey>[] {
  const SERIES = ['chart-1', 'chart-3', 'chart-1-alt', 'chart-4-strong'] as const;
  const groupCard = (key: AuditHistoryGroup, parts: readonly AuditHistoryPart[]) => {
    const counts = (data?.parts[key] ?? {}) as Record<string, number>;
    const value = data?.groups[key] ?? 0;
    return {
      key,
      label: CARD_LABELS[key],
      description: comparisonLine(value, data?.previous?.[key], dates, window),
      chartName: COPY.chartNames[key],
      value,
      parts: parts.map((part, index) => ({
        id: part,
        label: partLabel(part),
        series: SERIES[index]!,
        value: counts[part] ?? 0,
        ...(part === 'twoStep'
          ? { accessibleName: COPY.parts.twoStepName(formatInt(counts[part] ?? 0)) }
          : {}),
      })),
    };
  };
  const total = data?.total ?? 0;

  return [
    groupCard('critical', ['failedLogins', 'deletions', 'sensitiveChanges', 'other']),
    groupCard('access', ['successful', 'failed', 'other']),
    groupCard('security', ['passwords', 'twoStep', 'companies']),
    {
      key: 'total',
      label: CARD_LABELS.total,
      description: comparisonLine(total, data?.previous?.total, dates, window),
      chartName: COPY.chartNames.total,
      value: total,
      parts: (['critical', 'medium', 'normal'] as const).map((part, index) => ({
        id: part,
        label: partLabel(part),
        series: SERIES[index]!,
        value: data?.parts.total[part] ?? 0,
        ...(part === 'critical' ? { card: 'critical' as const } : {}),
      })),
    },
  ];
}

function selectionCount(data: AuditHistorySummary, { group, part }: Selection): number {
  if (part) return (data.parts[group ?? 'total'] as Record<string, number>)[part] ?? 0;
  return group ? data.groups[group] : data.total;
}

export default function AuditLogsPage() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const tableTitleRef = useRef<HTMLHeadingElement | null>(null);

  const [tenants, setTenants] = useState<TenantListItem[]>([]);
  const [tenantsState, setTenantsState] = useState<TenantsState>('loading');
  const [tenantSlug, setTenantSlug] = useState(() => searchParams.get('tenant')?.trim() ?? '');
  const [viewMode, setViewMode] = useState<ViewMode>(() => parseViewMode(searchParams.get('view')));
  const [actionFilter, setActionFilter] = useState(() => searchParams.get('action')?.trim() ?? '');
  const [dateFrom, setDateFrom] = useState(() => searchParams.get('from')?.trim() ?? '');
  const [dateTo, setDateTo] = useState(() => searchParams.get('to')?.trim() ?? '');
  const [pageSize, setPageSize] = useState(() => parsePlatformPageSize(searchParams.get('size')));
  const [scope, setScope] = useState<AuditScope>(() => parseAuditScope(searchParams.get('scope')));
  const [period, setPeriod] = useState<AuditHistoryWindow>(() =>
    searchParams.get('window') === '7d' ? '7d' : '24h',
  );
  const [selection, setSelection] = useState<Selection>(() =>
    parseSelection(searchParams.get('group'), searchParams.get('part')),
  );
  const [cursors, setCursors] = useState<string[]>([]);
  const [reload, setReload] = useState(0);

  /** Empresa pedida en el enlace que no se pudo encontrar: se avisa y no se muestra otra. */
  const [missingSlug, setMissingSlug] = useState<string | null>(null);

  const tenant = scope === 'tenant' ? tenantSlug : '';
  /** Con la lista leída, una empresa que no está en ella no se consulta hasta comprobarla. */
  const unresolvedTenant =
    tenantsState === 'ready' &&
    Boolean(tenantSlug) &&
    !tenants.some((item) => item.slug === tenantSlug);
  const fromDate = localDayStartIso(dateFrom);
  const toDate = localDayEndIso(dateTo);
  const hasDates = Boolean(fromDate || toDate);
  // El servidor responde 400 a un rango invertido: se dice antes de pedir nada.
  // Sin fecha hasta, el fin es ahora: una fecha desde futura también está invertida.
  const rangeError =
    fromDate && toDate && dateFrom > dateTo
      ? COPY.invertedDates
      : fromDate && !toDate && Date.parse(fromDate) > Date.now()
        ? COPY.futureFrom
        : null;
  /** La petición de cifras, serializada. Sin empresa elegida o con fechas invertidas no se lee. */
  const queryKey =
    !rangeError && (scope === 'platform' || (tenant && !unresolvedTenant))
      ? JSON.stringify({
          tenant,
          params: {
            ...(actionFilter ? { action: actionFilter } : {}),
            ...(hasDates
              ? { ...(fromDate ? { fromDate } : {}), ...(toDate ? { toDate } : {}) }
              : { window: period }),
          },
        })
      : '';

  const [summary, setSummary] = useState<{
    key: string;
    read: number;
    data: AuditHistorySummary | null;
    range: DateRange;
    failed: boolean;
  } | null>(null);
  const current = summary?.key === queryKey ? summary : null;
  const summaryBusy = Boolean(queryKey) && current?.read !== reload;

  useEffect(() => {
    if (!queryKey) return;
    let active = true;
    const { tenant: company, params } = JSON.parse(queryKey) as {
      tenant: string;
      params: AuditSummaryParams;
    };
    // Las cifras de otros filtros no se conservan: el número debe ser el de la lista que abre.
    setSummary((previous) => (previous?.key === queryKey && previous.data ? previous : null));
    const request = company ? auditApi.summary(params, company) : platformAuditApi.summary(params);
    void request.then(
      (data) => {
        if (!active) return;
        setSummary({
          key: queryKey,
          read: reload,
          data,
          range: { ...(data.from ? { fromDate: data.from } : {}), toDate: data.to },
          failed: false,
        });
      },
      () => {
        if (!active) return;
        const now = Date.now();
        setSummary((previous) =>
          previous?.key === queryKey && previous.data
            ? { ...previous, read: reload, failed: true }
            : {
                key: queryKey,
                read: reload,
                data: null,
                // Sin resumen, la lista y el CSV usan un corte propio, el mismo para los dos.
                range: params.window
                  ? {
                      fromDate: new Date(now - WINDOW_MS[params.window]).toISOString(),
                      toDate: new Date(now).toISOString(),
                    }
                  : {
                      ...(params.fromDate ? { fromDate: params.fromDate } : {}),
                      ...(params.toDate ? { toDate: params.toDate } : {}),
                    },
                failed: true,
              },
        );
      },
    );
    return () => {
      active = false;
    };
  }, [queryKey, reload]);

  const range = current && !summaryBusy ? current.range : null;
  const cursor = cursors[cursors.length - 1];
  const filterParams: AuditCsvExportParams | null = range
    ? {
        ...(actionFilter ? { action: actionFilter } : {}),
        ...range,
        ...(selection.group ? { group: selection.group } : {}),
        ...(selection.part ? { part: selection.part } : {}),
      }
    : null;
  const listKey = filterParams
    ? JSON.stringify({
        read: reload,
        tenant,
        params: { ...filterParams, limit: pageSize, ...(cursor ? { cursor } : {}) },
      })
    : '';

  const [list, setList] = useState<{
    key: string;
    entries: AuditLogEntry[];
    nextCursor: string | undefined;
    error: string | null;
  } | null>(null);
  const currentList = listKey && list?.key === listKey ? list : null;
  const waitingTenants = scope === 'tenant' && (tenantsState === 'loading' || unresolvedTenant);
  const tenantsFailed = scope === 'tenant' && tenantsState === 'error';
  const tableLoading = waitingTenants || (Boolean(queryKey) && !currentList);
  const listError = currentList?.error ?? null;

  useEffect(() => {
    if (!listKey) return;
    let active = true;
    const { tenant: company, params } = JSON.parse(listKey) as {
      tenant: string;
      params: AuditLogQueryParams;
    };
    const request = company
      ? auditApi.list(params, company)
      : (platformAuditApi.list(params) as ReturnType<typeof auditApi.list>);
    void request.then(
      (result) => {
        if (!active) return;
        setList({
          key: listKey,
          entries: result.data,
          nextCursor: result.nextCursor ?? undefined,
          error: null,
        });
      },
      (error: unknown) => {
        if (!active) return;
        setList({
          key: listKey,
          entries: [],
          nextCursor: undefined,
          error: error instanceof ApiError ? error.message : COPY.loadError,
        });
      },
    );
    return () => {
      active = false;
    };
  }, [listKey]);

  const tableFocus = useRetryFocus<HTMLHeadingElement, HTMLDivElement>(
    tableLoading,
    Boolean(listError),
  );

  // La dirección refleja la pantalla y, si cambia desde fuera (menú, campana, inicio, atrás), manda
  // ella. `written` distingue lo que escribió esta página de una llegada.
  const seenQuery = useRef(searchParams.toString());
  const written = useRef<string[]>([]);
  useEffect(() => {
    const incoming = searchParams.toString();
    if (incoming !== seenQuery.current) {
      seenQuery.current = incoming;
      const own = written.current.indexOf(incoming);
      if (own < 0) {
        written.current = [];
        const read = (key: string) => searchParams.get(key)?.trim() ?? '';
        setTenantSlug((previous) => read('tenant') || previous);
        setViewMode(parseViewMode(searchParams.get('view')));
        setActionFilter(read('action'));
        setDateFrom(read('from'));
        setDateTo(read('to'));
        setPageSize(parsePlatformPageSize(searchParams.get('size')));
        setScope(parseAuditScope(searchParams.get('scope')));
        setPeriod(searchParams.get('window') === '7d' ? '7d' : '24h');
        setSelection(parseSelection(searchParams.get('group'), searchParams.get('part')));
        setCursors([]);
        return;
      }
      written.current.splice(0, own + 1);
    }
    const query = mergeUrlSearchParams(searchParams, {
      // La empresa solo es parte de la URL en el ámbito empresa: en plataforma nadie la eligió.
      tenant: scope === 'tenant' ? tenantSlug || null : null,
      view: viewMode === 'technical' ? 'technical' : null,
      action: actionFilter || null,
      from: dateFrom || null,
      to: dateTo || null,
      size: pageSize === PLATFORM_DEFAULT_PAGE_SIZE ? null : String(pageSize),
      scope: scope === 'tenant' ? 'empresa' : null,
      window: period === '7d' ? '7d' : null,
      group: selection.group,
      part: selection.part,
    });
    if (query === (written.current.at(-1) ?? incoming)) return;
    written.current.push(query);
    // Reflejo de estado, no navegación: `router.replace` dispara un viaje RSC que remonta el
    // <head> (~90 ms sin <title>). El estado va en `null`: con el de Next (`__NA`), su parche de
    // `replaceState` no actualiza `useSearchParams`.
    window.history.replaceState(null, '', withSearchParams(pathname, query));
    // Solo reacciona a la URL y a los filtros que escribe en ella.
  }, [
    actionFilter,
    dateFrom,
    dateTo,
    pageSize,
    pathname,
    period,
    scope,
    searchParams,
    selection,
    tenantSlug,
    viewMode,
  ]);

  const loadTenants = useCallback(async () => {
    setTenantsState('loading');
    try {
      const active = await tenantApi.list({ limit: 100, offset: 0, status: 'ACTIVE' });
      setTenants(active);
      // La pedida en el enlace se respeta aunque no venga en esta página: se busca aparte.
      setTenantSlug((previous) => previous || (active[0]?.slug ?? ''));
      setTenantsState('ready');
    } catch {
      setTenantsState('error');
    }
  }, []);

  useEffect(() => {
    void loadTenants();
  }, [loadTenants]);

  // Empresa fuera de la lista (suspendida o posterior a las 100 primeras): se trae por su slug.
  useEffect(() => {
    if (!unresolvedTenant) return;
    let active = true;
    void findTenantBySlug(tenantSlug).then((found) => {
      if (!active) return;
      if (found) return setTenants((previous) => [...previous, found]);
      setMissingSlug(tenantSlug);
      setTenantSlug('');
    });
    return () => {
      active = false;
    };
  }, [tenantSlug, unresolvedTenant]);

  useEffect(() => {
    if (tenantSlug) setMissingSlug(null);
  }, [tenantSlug]);

  const tenantMissing = scope === 'tenant' && !tenantSlug && missingSlug !== null;

  const figuresState: FiguresState =
    !current || (!current.data && summaryBusy)
      ? 'loading'
      : !current.data
        ? 'missing'
        : current.failed
          ? 'stale'
          : 'ready';
  const cards = summaryCards(current?.data ?? null, hasDates, period);
  const activeKey: CardKey = selection.group ?? 'total';
  const groupName = selection.part
    ? `${CARD_LABELS[activeKey]}, ${partLabel(selection.part)}`
    : CARD_LABELS[activeKey];

  // Anuncia cada lectura nueva por filtros, no la primera ni el cambio de página.
  const viewKey = JSON.stringify([queryKey, selection]);
  const announcedKey = useRef<string | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const total = current?.data ? selectionCount(current.data, selection) : null;
  useEffect(() => {
    if (announcedKey.current === viewKey || !queryKey) return;
    if (tableLoading) {
      if (announcedKey.current !== null) setAnnouncement(COPY.updating);
      return;
    }
    const first = announcedKey.current === null;
    announcedKey.current = viewKey;
    if (first) return;
    setAnnouncement(
      listError
        ? ''
        : total === null
          ? COPY.announceWithoutCount(groupName)
          : `${changes(total)} en ${groupName}`,
    );
  }, [groupName, listError, queryKey, tableLoading, total, viewKey]);

  /** Periodo, fechas, ámbito o empresa: vuelve a «Total» sin tramo y a la primera página. */
  const restart = () => {
    setSelection(TOTAL);
    setCursors([]);
  };
  const select = (next: Selection) => {
    setSelection(next);
    setCursors([]);
  };

  const handleActionFilterChange = (value: string) => {
    setActionFilter(value);
    setCursors([]);
  };
  const handleDateFromChange = (value: string) => {
    setDateFrom(value);
    restart();
  };
  const handleDateToChange = (value: string) => {
    setDateTo(value);
    restart();
  };
  const handlePeriodChange = (value: AuditHistoryWindow) => {
    if (value === period && !hasDates) return;
    setPeriod(value);
    setDateFrom('');
    setDateTo('');
    restart();
  };
  const handlePageSizeChange = (value: number) => {
    setPageSize(parsePlatformPageSize(String(value)));
    setCursors([]);
  };
  const handleScopeChange = (value: string) => {
    setScope(parseAuditScope(value));
    restart();
  };
  const handleTenantChange = (slug: string) => {
    setTenantSlug(slug);
    restart();
  };

  /** Releer cambia el corte del periodo: la paginación vuelve al principio. */
  const retry = () => {
    setCursors([]);
    setReload((value) => value + 1);
  };

  const handleExportCsv = filterParams
    ? async () => {
        const result = tenant
          ? await auditApi.exportCsv(filterParams, tenant)
          : await platformAuditApi.exportCsv(filterParams);
        // El día del nombre es el de la pantalla. El archivo de la empresa ya trae la fecha de
        // Colombia; el de la plataforma, la de UTC.
        const stamp = toLocalDay(new Date());
        const origin = tenant ? 'empresa' : 'plataforma';
        downloadBlob(
          result.blob,
          result.filename?.replace(/\d{4}-\d{2}-\d{2}/, stamp) ??
            `historial-${origin}-${stamp}.csv`,
        );
        return { truncated: result.truncated };
      }
    : undefined;

  const noTenants = scope === 'tenant' && tenantsState === 'ready' && tenants.length === 0;
  const emptyState: AuditEmptyState | undefined = noTenants
    ? {
        title: PLATFORM_UI_COPY.shared.noTenantsAvailable,
        hint: COPY.noTenantsHint,
      }
    : tenantMissing
      ? { title: COPY.tenantMissingTitle, hint: COPY.tenantMissingHint }
      : actionFilter
        ? { title: COPY.emptyFiltered, hint: COPY.emptyFilteredHint }
        : selection.group || selection.part
          ? { title: COPY.emptyGroup, hint: COPY.emptyGroupHint }
          : hasDates
            ? { title: COPY.emptyDates, hint: COPY.emptyDatesHint }
            : period === '7d'
              ? { title: COPY.empty7d, hint: COPY.emptyParkHint }
              : {
                  title: COPY.empty24h,
                  hint: COPY.emptyParkHint,
                  action: (
                    <Button
                      type="button"
                      variant="secondary"
                      size="lg"
                      onClick={() => {
                        handlePeriodChange('7d');
                        tableTitleRef.current?.focus();
                      }}
                    >
                      {COPY.show7d}
                    </Button>
                  ),
                };

  const figures = queryKey ? (
    <div className="mb-4">
      <FilterSummary
        label={COPY.figuresLabel}
        cards={cards}
        activeKey={activeKey}
        pressedPart={selection.part}
        state={figuresState}
        countText={changes}
        onSelectCard={(key) => select({ group: key === 'total' ? null : key, part: null })}
        onSelectPart={(id) =>
          select({
            group: selection.group,
            part: id === selection.part ? null : (id as AuditHistoryPart),
          })
        }
        note={
          <p className="text-xs text-iwana-neutral-800 dark:text-iwana-neutral-300">
            {COPY.overlapNote}
          </p>
        }
        refreshing={summaryBusy}
        onRetry={listError ? undefined : retry}
      />
    </div>
  ) : null;

  const listAlert = tenantsFailed ? (
    <Alert
      variant="error"
      className="mb-4"
      action={
        <Button type="button" variant="secondary" size="sm" onClick={() => void loadTenants()}>
          {PLATFORM_UI_COPY.dashboard.retry}
        </Button>
      }
    >
      <AlertDescription>{COPY.tenantsError}</AlertDescription>
    </Alert>
  ) : tenantMissing ? (
    <Alert variant="warning" className="mb-4">
      <AlertDescription>{COPY.tenantMissing(missingSlug)}</AlertDescription>
    </Alert>
  ) : rangeError ? (
    <Alert variant="error" className="mb-4">
      <AlertDescription>{rangeError}</AlertDescription>
    </Alert>
  ) : listError ? (
    <div
      ref={tableFocus.errorRef}
      tabIndex={-1}
      className="mb-4 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
    >
      <Alert
        variant="error"
        action={
          <Button type="button" variant="secondary" size="sm" onClick={tableFocus.track(retry)}>
            {PLATFORM_UI_COPY.dashboard.retry}
          </Button>
        }
      >
        <AlertDescription>{listError}</AlertDescription>
      </Alert>
    </div>
  ) : null;

  const selectedTenantName = tenants.find((t) => t.slug === tenantSlug)?.name;

  const table = (idPrefix: string, companyName?: string) => (
    <AuditLogsTable
      entries={currentList?.entries ?? []}
      isLoading={tableLoading}
      // Sin consulta (fechas o empresas sin resolver) el pie no da cifras.
      hasError={Boolean(listError) || (!queryKey && !tableLoading)}
      {...(noTenants || tenantMissing ? { showEmpty: true } : {})}
      hasNextPage={Boolean(currentList?.nextCursor)}
      hasPrevPage={cursors.length > 0}
      onNext={() => {
        const next = currentList?.nextCursor;
        if (next) setCursors((previous) => [...previous, next]);
      }}
      onPrev={() => setCursors((previous) => previous.slice(0, -1))}
      viewMode={viewMode}
      onViewModeChange={setViewMode}
      {...(companyName ? { companyName } : {})}
      pageIndex={cursors.length + 1}
      pageSize={pageSize}
      onPageSizeChange={handlePageSizeChange}
      {...(handleExportCsv ? { onExportCsv: handleExportCsv } : {})}
      titleRef={(node) => {
        tableTitleRef.current = node;
        tableFocus.resultsRef.current = node;
      }}
      titleId={`${idPrefix}-audit-table-title`}
      listName={COPY.listName(groupName)}
      {...(emptyState ? { emptyState } : {})}
      actionFilter={actionFilter}
      dateFrom={dateFrom}
      dateTo={dateTo}
      onActionFilterChange={handleActionFilterChange}
      onDateFromChange={handleDateFromChange}
      onDateToChange={handleDateToChange}
    />
  );

  return (
    <div className="space-y-5">
      <PageHeader title={COPY.title} description={COPY.subtitle} />

      <p className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement}
      </p>

      <Tabs size="lg" variant="underline" value={scope} onValueChange={handleScopeChange}>
        <TabsList aria-label={COPY.scopeLabel}>
          <TabsTrigger value="platform">{COPY.platformSectionTitle}</TabsTrigger>
          <TabsTrigger value="tenant">{COPY.tenantSectionTitle}</TabsTrigger>
        </TabsList>

        <div className="mt-4 mb-4 flex flex-wrap items-center justify-between gap-3">
          <div role="group" aria-label={COPY.periodLabel} className="flex flex-wrap gap-1.5">
            {(['24h', '7d'] as const).map((value) => (
              <FilterChip
                key={value}
                pressed={!hasDates && period === value}
                onClick={() => handlePeriodChange(value)}
              >
                {value === '24h' ? COPY.window24h : COPY.window7d}
              </FilterChip>
            ))}
          </div>
          {scope === 'tenant' ? (
            <PlatformTenantPicker
              tenants={tenants}
              value={tenantSlug}
              onChange={handleTenantChange}
              ariaLabel={PLATFORM_UI_COPY.shared.selectTenant}
              {...(tenantsState === 'ready'
                ? {}
                : {
                    emptyLabel:
                      tenantsState === 'loading' ? COPY.tenantsLoading : COPY.tenantsUnavailable,
                  })}
            />
          ) : null}
        </div>

        <TabsContent value="platform">
          <section aria-labelledby="platform-audit-heading">
            <h2 id="platform-audit-heading" className="sr-only">
              {COPY.platformSectionTitle}
            </h2>
            {figures}
            {listAlert}
            {table('platform')}
          </section>
        </TabsContent>

        <TabsContent value="tenant">
          <section aria-labelledby="tenant-audit-heading">
            <h2 id="tenant-audit-heading" className="sr-only">
              {COPY.tenantSectionTitle}
            </h2>
            {figures}
            {listAlert}
            {table('tenant', selectedTenantName)}
          </section>
        </TabsContent>
      </Tabs>
    </div>
  );
}
