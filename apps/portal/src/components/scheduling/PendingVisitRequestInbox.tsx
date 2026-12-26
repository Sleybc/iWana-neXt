'use client';

import {
  CalendarDays,
  CalendarX2,
  CircleDashed,
  ClipboardList,
  PanelRightOpen,
  RefreshCcw,
} from 'lucide-react';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Card,
  CardContent,
  EmptyState,
  FilterChip,
  Panel,
  Select,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableResultsStrip,
  TableRow,
  TabsNav,
  TabsNavLink,
  cn,
} from '@iwana/ui';
import { VisitRequestStatus, WorkOrderPriority, WorkOrderSourceContext } from '@iwana/shared';
import type {
  ListWfmVisitRequestsResponse,
  WfmVisitRequest,
  WfmVisitRequestFilterOptionsResponse,
} from '@/lib/api-client';
import {
  formatWfmDateTime,
  getWorkOrderPriorityLabel,
  getWorkOrderPriorityVariant,
  getWfmWorkTypeLabel,
} from './scheduling-ui';
import {
  formatVisitRequestTerritory,
  type PendingVisitFilters,
  buildDefaultPendingVisitFilters,
  OPEN_VISIT_REQUEST_FILTER,
  getVisitRequestOriginLabel,
  getVisitRequestPresentationStatus,
  getVisitRequestReferenceLabel,
  getVisitRequestRetryChip,
  getVisitRequestStatusLabel,
  getVisitRequestStatusVariant,
  hasExhaustedRetries,
  requiresAttemptDecision,
  getVisitRequestTitle,
} from './pending-visits-ui';
import { useAgendaTimeZone } from './agenda-zone';

interface PendingVisitRequestInboxProps {
  filters: PendingVisitFilters;
  response: ListWfmVisitRequestsResponse | null;
  crmCustomerNames?: Record<string, string>;
  selectedVisitRequestId: string | null;
  openDispatchVisitRequestId?: string | null;
  filterOptions: WfmVisitRequestFilterOptionsResponse | null;
  isLoading: boolean;
  isLoadingMore?: boolean;
  isLoadingFilterOptions: boolean;
  onFiltersChange: (next: PendingVisitFilters) => void;
  onLoadMore?: () => void;
  onOpenDispatch: (visitRequestId: string) => void;
  /** E5 — cuando el chip es «Requiere decisión», abre el diálogo de override. */
  onDecideExhaustedAttempts?: (visitRequestId: string) => void;
  onRefresh: () => void;
  extraActions?: ReactNode;
  compactMode?: boolean;
  maxItems?: number;
  onOpenFullInbox?: (() => void) | undefined;
}

function getCrmCustomerName(
  visitRequest: WfmVisitRequest,
  crmCustomerNames?: Record<string, string>,
): string | null {
  if (visitRequest.originContext !== WorkOrderSourceContext.CRM) {
    return null;
  }

  if (visitRequest.customerDisplayName?.trim()) {
    return visitRequest.customerDisplayName.trim();
  }

  if (visitRequest.expedienteId) {
    const fromCache = crmCustomerNames?.[visitRequest.expedienteId];
    if (fromCache) {
      return fromCache;
    }
  }

  if (visitRequest.originRef) {
    const fromOriginRef = crmCustomerNames?.[visitRequest.originRef];
    if (fromOriginRef) {
      return fromOriginRef;
    }
  }

  const originLabel = visitRequest.originLabel?.trim();
  if (originLabel) {
    const opportunityMatch = originLabel.match(/^Oportunidad\s+([A-Za-z0-9-]+)/i);
    const opportunityCode = opportunityMatch?.[1]?.toUpperCase();

    if (opportunityCode) {
      const fromOpportunityCode = crmCustomerNames?.[opportunityCode];
      if (fromOpportunityCode) {
        return fromOpportunityCode;
      }
    }
  }

  if (originLabel && originLabel.toLowerCase().startsWith('cliente ')) {
    const normalized = originLabel.slice('Cliente '.length).trim();
    return normalized || null;
  }

  return null;
}

function getVisitRequestDisplayName(
  visitRequest: WfmVisitRequest,
  crmCustomerNames?: Record<string, string>,
): string {
  return getCrmCustomerName(visitRequest, crmCustomerNames) ?? getVisitRequestTitle(visitRequest);
}

function getDispatchActionLabel(isDispatchOpen: boolean, needsDecision: boolean): string {
  if (needsDecision) {
    return 'Decidir';
  }
  return isDispatchOpen ? 'Continuar despacho' : 'Abrir despacho';
}

const statusOptions = [
  { value: OPEN_VISIT_REQUEST_FILTER, label: 'Por agendar' },
  ...Object.values(VisitRequestStatus).map((value) => ({
    value,
    label: getVisitRequestStatusLabel(value),
  })),
];

// Las visitas nunca tienen origen `MIGRATION` (solo las OT importadas), así que no se filtra por él.
const originOptions = Object.values(WorkOrderSourceContext)
  .filter((value) => value !== WorkOrderSourceContext.MIGRATION)
  .map((value) => ({
    value,
    label: getVisitRequestOriginLabel(value),
  }));

const priorityOptions = Object.values(WorkOrderPriority).map((value) => ({
  value,
  label: getWorkOrderPriorityLabel(value),
}));

function VisitRequestDispatchButton({
  visitRequestId,
  displayName,
  isDispatchOpen,
  needsDecision,
  compact,
  onOpenDispatch,
  onDecideExhaustedAttempts,
}: {
  visitRequestId: string;
  displayName: string;
  isDispatchOpen: boolean;
  needsDecision: boolean;
  compact?: boolean;
  onOpenDispatch: (visitRequestId: string) => void;
  onDecideExhaustedAttempts?: (visitRequestId: string) => void;
}) {
  const label = getDispatchActionLabel(isDispatchOpen, needsDecision);

  return (
    <Button
      type="button"
      variant={needsDecision ? 'primary' : isDispatchOpen ? 'primary' : 'secondary'}
      className={compact ? 'w-full' : undefined}
      aria-label={`${label} para ${displayName}`}
      onClick={(event) => {
        event.stopPropagation();
        if (needsDecision && onDecideExhaustedAttempts) {
          onDecideExhaustedAttempts(visitRequestId);
          return;
        }
        onOpenDispatch(visitRequestId);
      }}
    >
      <PanelRightOpen className="h-4 w-4" aria-hidden="true" />
      {label}
    </Button>
  );
}

function VisitRequestRow({
  visitRequest,
  isSelected,
  isDispatchOpen,
  onOpenDispatch,
  onDecideExhaustedAttempts,
  compact,
  crmCustomerNames,
}: {
  visitRequest: WfmVisitRequest;
  isSelected: boolean;
  isDispatchOpen: boolean;
  onOpenDispatch: (visitRequestId: string) => void;
  onDecideExhaustedAttempts?: (visitRequestId: string) => void;
  compact?: boolean;
  crmCustomerNames?: Record<string, string>;
}) {
  const timeZone = useAgendaTimeZone();
  const presentationStatus = getVisitRequestPresentationStatus(visitRequest);
  const displayName = getVisitRequestDisplayName(visitRequest, crmCustomerNames);
  const retryChip = getVisitRequestRetryChip(visitRequest);
  const isExhausted = hasExhaustedRetries(visitRequest);
  const needsDecision = requiresAttemptDecision(visitRequest);

  const secondaryText = 'text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400';
  const rowGap = compact ? 'mt-2' : 'mt-3';

  return (
    <Card
      role="button"
      tabIndex={0}
      variant={isSelected ? 'active' : 'interactive'}
      density={compact ? 'compact' : 'default'}
      onClick={() => {
        if (needsDecision && onDecideExhaustedAttempts) {
          onDecideExhaustedAttempts(visitRequest.id);
          return;
        }
        onOpenDispatch(visitRequest.id);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          if (needsDecision && onDecideExhaustedAttempts) {
            onDecideExhaustedAttempts(visitRequest.id);
            return;
          }
          onOpenDispatch(visitRequest.id);
        }
      }}
    >
      <CardContent>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 flex-1 basis-48">
            <p className="text-sm font-semibold wrap-anywhere">{displayName}</p>
            <p className={cn('mt-1', secondaryText)}>
              {getVisitRequestReferenceLabel(visitRequest)}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {retryChip && (
              <Badge variant={retryChip.variant} aria-label={retryChip.accessibleText}>
                {retryChip.label}
              </Badge>
            )}
            <Badge variant={getVisitRequestStatusVariant(presentationStatus)}>
              {getVisitRequestStatusLabel(presentationStatus)}
            </Badge>
          </div>
        </div>

        {isExhausted && (
          <Alert variant="error" live="off" className={rowGap}>
            <AlertTitle>Se alcanzó el límite de intentos</AlertTitle>
            <AlertDescription>
              No se pudo hacer la visita en tres oportunidades. Requiere decisión del coordinador.
            </AlertDescription>
          </Alert>
        )}

        <div className={cn(rowGap, 'flex flex-wrap gap-2')}>
          <Badge variant="neutral">{getVisitRequestOriginLabel(visitRequest.originContext)}</Badge>
          <Badge variant={getWorkOrderPriorityVariant(visitRequest.priority)}>
            {getWorkOrderPriorityLabel(visitRequest.priority)}
          </Badge>
          <Badge variant="info">{getWfmWorkTypeLabel(visitRequest.workType)}</Badge>
        </div>

        <div className={cn(rowGap, 'grid gap-1', secondaryText)}>
          <p>{formatVisitRequestTerritory(visitRequest.municipality, visitRequest.sector)}</p>
          <p>
            {visitRequest.slaDueAt
              ? `Tiempo comprometido ${formatWfmDateTime(visitRequest.slaDueAt, timeZone)}`
              : `Creada ${formatWfmDateTime(visitRequest.createdAt, timeZone)}`}
          </p>
        </div>

        <div
          className={cn(rowGap, 'flex justify-end')}
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => event.stopPropagation()}
        >
          <VisitRequestDispatchButton
            visitRequestId={visitRequest.id}
            displayName={displayName}
            isDispatchOpen={isDispatchOpen}
            needsDecision={needsDecision}
            {...(compact ? { compact: true } : {})}
            onOpenDispatch={onOpenDispatch}
            {...(onDecideExhaustedAttempts ? { onDecideExhaustedAttempts } : {})}
          />
        </div>
      </CardContent>
    </Card>
  );
}

function PendingVisitTable({ children }: { children: ReactNode }) {
  return (
    <Table caption="Solicitudes pendientes" wide>
      <TableHeader>
        <TableRow>
          <TableHead>Prioridad</TableHead>
          <TableHead>Estado</TableHead>
          <TableHead>Origen</TableHead>
          <TableHead>Solicitud</TableHead>
          <TableHead>Municipio</TableHead>
          <TableHead>Tiempo comprometido</TableHead>
          <TableHead>Acción</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>{children}</TableBody>
    </Table>
  );
}

function toTerritoryOptions(
  options: WfmVisitRequestFilterOptionsResponse | null,
  key: 'municipalities' | 'sectors',
) {
  const optionsByValue = new Map<string, { label: string; count: number }>();

  for (const option of options?.[key] ?? []) {
    const label =
      option.label === 'Sin dato'
        ? key === 'municipalities'
          ? 'Sin municipio'
          : 'Sin sector'
        : option.label;
    const current = optionsByValue.get(option.value);

    if (current) {
      current.count += option.count;
      continue;
    }

    optionsByValue.set(option.value, { label, count: option.count });
  }

  return Array.from(optionsByValue, ([value, option]) => ({
    value,
    label: `${option.label} (${option.count})`,
  }));
}

export function PendingVisitRequestInbox({
  filters,
  response,
  crmCustomerNames,
  selectedVisitRequestId,
  openDispatchVisitRequestId = null,
  filterOptions,
  isLoading,
  isLoadingMore = false,
  isLoadingFilterOptions,
  onFiltersChange,
  onLoadMore,
  onOpenDispatch,
  onDecideExhaustedAttempts,
  onRefresh,
  extraActions,
  compactMode = false,
  maxItems = 5,
  onOpenFullInbox,
}: PendingVisitRequestInboxProps) {
  const timeZone = useAgendaTimeZone();
  const pathname = usePathname();
  const pendingActive = pathname.startsWith('/dashboard/scheduling/pending-visits');
  const agendaActive = pathname.startsWith('/dashboard/scheduling/agenda');
  const unrealizedActive = pathname.startsWith('/dashboard/scheduling/unrealized-visits');
  const items = response?.items ?? [];
  const meta = response?.meta;
  const visibleItems = compactMode ? items.slice(0, maxItems) : items;
  const hasMore =
    !compactMode && meta != null && meta.page < meta.totalPages && Boolean(onLoadMore);
  const resultsLabel =
    meta == null
      ? `${items.length} solicitudes`
      : hasMore
        ? `${items.length} de ${meta.total} solicitudes`
        : `${meta.total} ${meta.total === 1 ? 'solicitud' : 'solicitudes'}`;
  const panelTitle = compactMode ? 'Decisiones pendientes' : 'Pendiente por agendar';
  const panelDescription = compactMode
    ? 'Solicitudes que ya exigen decisión operativa sin abrir todavía la bandeja completa.'
    : 'Elige una solicitud o usa Abrir despacho en cada fila para calcular franjas o enviarla a agenda.';
  const emptyCopy = {
    title: 'No hay solicitudes en esta vista',
    description:
      'Ajusta los filtros o espera nuevas solicitudes desde oportunidades, mesa de ayuda o flujos manuales.',
  };
  const municipalityOptions = toTerritoryOptions(filterOptions, 'municipalities');
  const sectorOptions = toTerritoryOptions(filterOptions, 'sectors');
  const hasActiveFilters = Boolean(
    filters.status ||
    filters.originContext ||
    filters.priority ||
    filters.municipality ||
    filters.sector,
  );
  const compactInboxLink =
    compactMode && onOpenFullInbox ? (
      <Button type="button" variant="link" onClick={onOpenFullInbox}>
        Ver bandeja completa
      </Button>
    ) : null;
  const panelActions =
    extraActions || compactInboxLink ? (
      <>
        {extraActions}
        {compactInboxLink}
      </>
    ) : undefined;

  return (
    <Panel title={panelTitle} description={panelDescription} actions={panelActions}>
      <div className={compactMode ? 'space-y-3' : 'space-y-4'}>
        {compactMode ? (
          <div className="flex justify-end">
            <Button type="button" variant="primary" onClick={onRefresh} loading={isLoading}>
              <RefreshCcw className="h-4 w-4" aria-hidden="true" />
              Actualizar
            </Button>
          </div>
        ) : null}

        {!compactMode ? (
          <TabsNav aria-label="Vistas de programación">
            <TabsNavLink asChild active={pendingActive}>
              <Link href="/dashboard/scheduling/pending-visits">
                <ClipboardList aria-hidden="true" />
                Pendientes
              </Link>
            </TabsNavLink>
            <TabsNavLink asChild active={agendaActive}>
              <Link href="/dashboard/scheduling/agenda">
                <CalendarDays aria-hidden="true" />
                Ir a agenda
              </Link>
            </TabsNavLink>
            <TabsNavLink asChild active={unrealizedActive}>
              <Link href="/dashboard/scheduling/unrealized-visits">
                <CalendarX2 aria-hidden="true" />
                Visitas sin realizar
              </Link>
            </TabsNavLink>
          </TabsNav>
        ) : null}

        {!compactMode ? (
          <div className="flex justify-end">
            <Button type="button" variant="ghost" onClick={onRefresh} disabled={isLoading}>
              <RefreshCcw aria-hidden="true" />
              {isLoading ? 'Actualizando…' : 'Actualizar'}
            </Button>
          </div>
        ) : null}

        {!compactMode && (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-[repeat(5,minmax(0,1fr))_auto] 2xl:items-end">
            <Select
              id="pending-visits-status-filter"
              label="Estado"
              value={filters.status}
              placeholder="Todos"
              options={statusOptions}
              onChange={(event) =>
                onFiltersChange({
                  ...filters,
                  status: event.target.value as PendingVisitFilters['status'],
                  page: 1,
                })
              }
            />
            <Select
              id="pending-visits-origin-filter"
              label="Origen"
              value={filters.originContext}
              placeholder="Todos"
              options={originOptions}
              onChange={(event) =>
                onFiltersChange({
                  ...filters,
                  originContext: event.target.value as PendingVisitFilters['originContext'],
                  page: 1,
                })
              }
            />
            <Select
              id="pending-visits-priority-filter"
              label="Prioridad"
              value={filters.priority}
              placeholder="Todas"
              options={priorityOptions}
              onChange={(event) =>
                onFiltersChange({
                  ...filters,
                  priority: event.target.value as PendingVisitFilters['priority'],
                  page: 1,
                })
              }
            />
            <Select
              id="pending-visits-municipality-filter"
              label="Municipio"
              value={filters.municipality}
              placeholder={isLoadingFilterOptions ? 'Cargando...' : 'Todos'}
              options={municipalityOptions}
              onChange={(event) =>
                onFiltersChange({
                  ...filters,
                  municipality: event.target.value,
                  sector: '',
                  page: 1,
                })
              }
            />
            <Select
              id="pending-visits-sector-filter"
              label="Sector"
              value={filters.sector}
              placeholder={isLoadingFilterOptions ? 'Cargando...' : 'Todos'}
              options={sectorOptions}
              onChange={(event) =>
                onFiltersChange({ ...filters, sector: event.target.value, page: 1 })
              }
            />
            {hasActiveFilters ? (
              <Button
                type="button"
                variant="ghost"
                onClick={() =>
                  onFiltersChange({
                    ...buildDefaultPendingVisitFilters(),
                    limit: filters.limit,
                  })
                }
              >
                Limpiar filtros
              </Button>
            ) : null}
          </div>
        )}

        {!compactMode && filters.status === OPEN_VISIT_REQUEST_FILTER ? (
          <FilterChip
            removable
            onRemove={() => {
              onFiltersChange({ ...filters, status: '', page: 1 });
              document.getElementById('pending-visits-status-filter')?.focus();
            }}
          >
            Solo solicitudes por agendar
          </FilterChip>
        ) : null}

        {!compactMode && items.length > 0 && meta ? (
          <TableResultsStrip
            loadMoreCount={{
              shown: items.length,
              total: meta.total,
              resource: { singular: 'solicitud', plural: 'solicitudes', feminine: true },
            }}
          />
        ) : (
          <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
            {meta
              ? compactMode
                ? `${meta.total} pendientes · mostrando ${Math.min(visibleItems.length, maxItems)}`
                : resultsLabel
              : 'Sin datos cargados'}
          </p>
        )}

        {visibleItems.length === 0 ? (
          compactMode ? (
            <EmptyState
              variant="embedded"
              icon={<CircleDashed />}
              title={emptyCopy.title}
              message={emptyCopy.description}
            />
          ) : (
            <div>
              <div className="max-lg:hidden">
                <PendingVisitTable>
                  <TableRow>
                    <TableCell colSpan={7}>
                      <EmptyState
                        variant="embedded"
                        icon={<CircleDashed />}
                        title={emptyCopy.title}
                        message={emptyCopy.description}
                      />
                    </TableCell>
                  </TableRow>
                </PendingVisitTable>
              </div>
              <div className="lg:hidden">
                <EmptyState
                  variant="embedded"
                  icon={<CircleDashed />}
                  title={emptyCopy.title}
                  message={emptyCopy.description}
                />
              </div>
            </div>
          )
        ) : compactMode ? (
          <div className="grid gap-2">
            {visibleItems.map((visitRequest) => (
              <VisitRequestRow
                key={visitRequest.id}
                visitRequest={visitRequest}
                isSelected={visitRequest.id === selectedVisitRequestId}
                isDispatchOpen={visitRequest.id === openDispatchVisitRequestId}
                onOpenDispatch={onOpenDispatch}
                {...(onDecideExhaustedAttempts ? { onDecideExhaustedAttempts } : {})}
                {...(crmCustomerNames ? { crmCustomerNames } : {})}
                compact
              />
            ))}
          </div>
        ) : (
          <div>
            <div className="max-lg:hidden">
              <PendingVisitTable>
                {visibleItems.map((visitRequest) => {
                  const presentationStatus = getVisitRequestPresentationStatus(visitRequest);
                  const displayName = getVisitRequestDisplayName(visitRequest, crmCustomerNames);
                  const isSelected = visitRequest.id === selectedVisitRequestId;
                  const isDispatchOpen = visitRequest.id === openDispatchVisitRequestId;
                  const retryChip = getVisitRequestRetryChip(visitRequest);
                  const isExhausted = hasExhaustedRetries(visitRequest);
                  const needsDecision = requiresAttemptDecision(visitRequest);

                  return (
                    <TableRow
                      key={visitRequest.id}
                      selected={isSelected}
                      onActivate={() => {
                        if (needsDecision && onDecideExhaustedAttempts) {
                          onDecideExhaustedAttempts(visitRequest.id);
                          return;
                        }
                        onOpenDispatch(visitRequest.id);
                      }}
                    >
                      <TableCell>
                        <Badge variant={getWorkOrderPriorityVariant(visitRequest.priority)}>
                          {getWorkOrderPriorityLabel(visitRequest.priority)}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {retryChip && (
                            <Badge
                              variant={retryChip.variant}
                              aria-label={retryChip.accessibleText}
                            >
                              {retryChip.label}
                            </Badge>
                          )}
                          <Badge variant={getVisitRequestStatusVariant(presentationStatus)}>
                            {getVisitRequestStatusLabel(presentationStatus)}
                          </Badge>
                        </div>
                        {isExhausted && (
                          <p className="mt-1.5 text-xs text-error-700 dark:text-error-400">
                            Se alcanzó el límite de intentos. Requiere decisión del coordinador.
                          </p>
                        )}
                      </TableCell>
                      <TableCell>
                        <Badge variant="neutral">
                          {getVisitRequestOriginLabel(visitRequest.originContext)}
                        </Badge>
                      </TableCell>
                      <TableCell className="max-w-70">
                        <div className="min-w-0">
                          <span className="block truncate font-semibold">{displayName}</span>
                          <span className="block truncate text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                            {getVisitRequestReferenceLabel(visitRequest)} ·{' '}
                            {getWfmWorkTypeLabel(visitRequest.workType)}
                          </span>
                        </div>
                      </TableCell>
                      <TableCell>
                        {formatVisitRequestTerritory(
                          visitRequest.municipality,
                          visitRequest.sector,
                        )}
                      </TableCell>
                      <TableCell>
                        {visitRequest.slaDueAt
                          ? formatWfmDateTime(visitRequest.slaDueAt, timeZone)
                          : formatWfmDateTime(visitRequest.createdAt, timeZone)}
                      </TableCell>
                      <TableCell>
                        <VisitRequestDispatchButton
                          visitRequestId={visitRequest.id}
                          displayName={displayName}
                          isDispatchOpen={isDispatchOpen}
                          needsDecision={needsDecision}
                          onOpenDispatch={onOpenDispatch}
                          {...(onDecideExhaustedAttempts ? { onDecideExhaustedAttempts } : {})}
                        />
                      </TableCell>
                    </TableRow>
                  );
                })}
              </PendingVisitTable>
            </div>

            <div className="space-y-3 lg:hidden">
              {visibleItems.map((visitRequest) => (
                <VisitRequestRow
                  key={visitRequest.id}
                  visitRequest={visitRequest}
                  isSelected={visitRequest.id === selectedVisitRequestId}
                  isDispatchOpen={visitRequest.id === openDispatchVisitRequestId}
                  onOpenDispatch={onOpenDispatch}
                  {...(crmCustomerNames ? { crmCustomerNames } : {})}
                />
              ))}
            </div>
          </div>
        )}

        {!compactMode && hasMore ? (
          <div className="flex justify-center">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => onLoadMore?.()}
              disabled={isLoadingMore}
              loading={isLoadingMore}
            >
              Cargar más
            </Button>
          </div>
        ) : null}
      </div>
    </Panel>
  );
}
