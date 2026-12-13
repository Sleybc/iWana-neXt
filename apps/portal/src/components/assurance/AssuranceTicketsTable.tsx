'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { CalendarClock, ClipboardList, Paperclip } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ListToolbar,
  Select,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TablePageSizeSelect,
  TablePager,
  TableResultsStrip,
  TableRow,
  TableSkeletonRows,
  cn,
  type TableActiveFilter,
} from '@iwana/ui';
import { SlaBreachStatus, TicketType } from '@iwana/shared';
import type { AssuranceTicket, ListAssuranceTicketsParams } from '@/lib/api-client';
import { formatDueRelative } from '@/lib/format-relative-time';
import {
  ASSURANCE_QUEUE_OPTIONS,
  ASSURANCE_SLA_STATUS_OPTIONS,
  ASSURANCE_TICKET_PRIORITY_OPTIONS,
  ASSURANCE_TICKET_STATUS_OPTIONS,
  ASSURANCE_TICKET_TYPE_OPTIONS,
  formatAssuranceDateTime,
  getAssuranceQueueLabel,
  getAssuranceSlaStatusLabel,
  getAssuranceSlaStatusVariant,
  getAssuranceTicketTypeLabel,
  getAssuranceAssigneeLabel,
} from './assurance-labels';
import type { AssuranceBadgeVariant } from './assurance-labels';
import {
  getTicketDeadline,
  getTicketFieldWork,
  getTicketStory,
  isTerminalTicket,
  needsAttention,
} from './assurance-ticket-model';
import { AssigneeMark } from './AssigneeMark';
import { AssigneeReassignControl, type ReassignPayload } from './AssigneeReassignControl';
import { formatTicketAttachmentCount } from './ticket-attachments';
import { TicketPriorityBadge, TicketStatusBadge } from './ticket-badges';

import { PortalInfoHint } from '@/components/shared/PortalInfoHint';

const TICKETS_RESOURCE = { singular: 'ticket', plural: 'tickets' } as const;
const TABLE_COLUMNS = ['Ticket', 'Estado', 'Responsable y área', 'Vence', 'Actualizado'] as const;
const MUTED_TEXT = 'text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400';
const BREACHED_STATUSES = new Set<string>([
  SlaBreachStatus.FIRST_RESPONSE_BREACHED,
  SlaBreachStatus.RESOLUTION_BREACHED,
]);

/** Celda «Vence» (spec §3 E): relativo con la fecha exacta en el aviso; sin plazo, «Sin plazo». */
interface DueCell {
  text: string;
  exactDate: string | undefined;
  variant: AssuranceBadgeVariant;
  /** Estado de plazo en texto para no depender solo del color (WCAG 1.4.1). */
  stateLabel: string | null;
}

function buildDueCell(ticket: AssuranceTicket, now: number): DueCell | null {
  // Regla E: «Sin plazo» solo cuando el ticket no tiene plazo: ni política, ni plazo legal de PQR.
  const hasPolicy =
    Boolean(ticket.slaPolicyId) ||
    (ticket.type === TicketType.PQR && Boolean(ticket.slaResolveByAt));
  const breached = BREACHED_STATUSES.has(ticket.slaBreachStatus);
  const atRisk = ticket.slaBreachStatus === SlaBreachStatus.AT_RISK;
  const stateLabel = breached || atRisk ? getAssuranceSlaStatusLabel(ticket.slaBreachStatus) : null;
  const breachedCell: DueCell = {
    text: getAssuranceSlaStatusLabel(ticket.slaBreachStatus),
    exactDate: undefined,
    variant: 'error',
    stateLabel: null,
  };

  // Resuelto o cerrado: se conserva el resultado del plazo (spec §3 D, «ningún dato se pierde»).
  if (!needsAttention(ticket)) {
    if (breached) return breachedCell;
    if (!hasPolicy) return null;
    return { text: 'Plazo cumplido', exactDate: undefined, variant: 'success', stateLabel: null };
  }
  if (!hasPolicy) {
    return { text: 'Sin plazo', exactDate: undefined, variant: 'neutral', stateLabel: null };
  }
  const deadline = getTicketDeadline(ticket);
  if (deadline === null) {
    if (breached) return breachedCell;
    return { text: 'Sin plazo pendiente', exactDate: undefined, variant: 'neutral', stateLabel };
  }
  const pastDue = deadline < now;
  let variant: AssuranceBadgeVariant = getAssuranceSlaStatusVariant(ticket.slaBreachStatus);
  if (pastDue && !breached) variant = 'warning';
  return {
    text: formatDueRelative(deadline, now),
    exactDate: formatAssuranceDateTime(new Date(deadline)),
    variant,
    stateLabel,
  };
}

interface AssuranceTicketsTableProps {
  tickets: AssuranceTicket[];
  total: number;
  isLoading: boolean;
  refreshing?: boolean;
  /** Acceso aleatorio declarado por el servidor (`meta.capabilities.randomAccess`). */
  randomAccess: boolean;
  page: number;
  pageCount: number;
  pageSize: number;
  from: number;
  to: number;
  hasMore: boolean;
  filters: ListAssuranceTicketsParams;
  searchValue: string;
  /** K: con `crm.subscribers.read` el servidor también busca por cliente (spec §4). */
  searchByClient?: boolean | undefined;
  assigneeLabelById: Map<string, string>;
  onFiltersChange: (filters: ListAssuranceTicketsParams) => void;
  onSearchChange: (value: string) => void;
  onClearFilters: () => void;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: number) => void;
  onLoadMore: () => void;
  onOpenTicket: (ticket: AssuranceTicket) => void;
  onOpenCreate: () => void;
  canManage: boolean;
  /** Colas de trabajo (spec §3 B), entre la cabecera y los filtros. */
  queues?: ReactNode;
  /** Vacío propio de la cola acotada (p. ej. «Míos»); sustituye al de primera vez. */
  queueEmptyState?: ReactNode;
  /** «Asignarme» (spec §3 G); solo se ofrece con `canManage` y en tickets sin responsable. */
  onAssignToMe?: ((ticket: AssuranceTicket) => void) | undefined;
  assigningTicketId?: string | null | undefined;
  /**
   * Reasignar desde la fila (spec 2026-11-20 asignación visible, bloque C): con `canManage`, el
   * responsable es un control con los mismos usuarios que el detalle; sin él, solo se muestra.
   */
  assigneeOptions?: ReadonlyArray<{ value: string; label: string }> | undefined;
  onReassign?: ((ticket: AssuranceTicket, payload: ReassignPayload) => void) | undefined;
  /** Enlace «Ver tablero»; solo con permiso del resumen (contrato §3.36). */
  dashboardHref?: string | undefined;
  /** Reloj inyectable para pruebas. */
  now?: number | undefined;
}

export function AssuranceTicketsTable({
  tickets,
  total,
  isLoading,
  refreshing = false,
  randomAccess,
  page,
  pageCount,
  pageSize,
  from,
  to,
  hasMore,
  filters,
  searchValue,
  searchByClient = false,
  assigneeLabelById,
  onFiltersChange,
  onSearchChange,
  onClearFilters,
  onPageChange,
  onPageSizeChange,
  onLoadMore,
  onOpenTicket,
  onOpenCreate,
  canManage,
  queues,
  queueEmptyState,
  onAssignToMe,
  assigningTicketId = null,
  assigneeOptions = [],
  onReassign,
  dashboardHref,
  now = Date.now(),
}: AssuranceTicketsTableProps) {
  const hasActiveFilters = Boolean(
    searchValue.trim() ||
    filters.status ||
    filters.priority ||
    filters.type ||
    filters.queueName ||
    filters.slaBreachStatus ||
    filters.requesterRefId,
  );
  // Una lista acotada al responsable no es «primera vez»: puede haber tickets de otros.
  const isScopedToAssignee = filters.workQueue === 'mine' || Boolean(filters.assignedUserId);
  const showPager = !isLoading && total > 0;
  const showPageSize = showPager && randomAccess;
  const canAssignToMe = canManage && Boolean(onAssignToMe);
  const canReassign = canManage && Boolean(onReassign) && assigneeOptions.length > 0;

  const filterSelect = (
    id: string,
    label: string,
    key: 'priority' | 'type' | 'queueName' | 'status' | 'slaBreachStatus',
    allLabel: string,
    options: ReadonlyArray<{ value: string; label: string }>,
  ) => (
    <Select
      id={id}
      label={label}
      value={filters[key] ?? ''}
      options={[{ value: '', label: allLabel }, ...options]}
      onChange={(event) => onFiltersChange({ ...filters, [key]: event.target.value || undefined })}
    />
  );

  // Franja de filtros activos (§3.15): cada chip quita solo su filtro.
  const activeFilters: TableActiveFilter[] = [];
  const addFilter = (
    key: 'priority' | 'type' | 'queueName' | 'status' | 'slaBreachStatus',
    label: string,
    options: ReadonlyArray<{ value: string; label: string }>,
  ) => {
    const value = filters[key];
    if (!value) return;
    const optionLabel = options.find((option) => option.value === value)?.label ?? value;
    activeFilters.push({
      key,
      label: `${label}: ${optionLabel}`,
      onRemove: () => onFiltersChange({ ...filters, [key]: undefined }),
    });
  };
  addFilter('priority', 'Prioridad', ASSURANCE_TICKET_PRIORITY_OPTIONS);
  addFilter('type', 'Tipo', ASSURANCE_TICKET_TYPE_OPTIONS);
  addFilter('queueName', 'Área', ASSURANCE_QUEUE_OPTIONS);
  addFilter('status', 'Estado', ASSURANCE_TICKET_STATUS_OPTIONS);
  addFilter('slaBreachStatus', 'Plazo', ASSURANCE_SLA_STATUS_OPTIONS);
  if (searchValue.trim()) {
    activeFilters.push({
      key: 'search',
      label: `Búsqueda: ${searchValue.trim()}`,
      onRemove: () => onSearchChange(''),
    });
  }

  const emptyState = (() => {
    if (hasActiveFilters) {
      return (
        <EmptyState
          variant="embedded"
          title="Sin resultados"
          message={
            searchValue.trim()
              ? 'Ningún ticket coincide con la búsqueda.'
              : 'Ningún ticket coincide con los filtros actuales.'
          }
          action={
            <Button type="button" variant="secondary" size="sm" onClick={onClearFilters}>
              Limpiar filtros
            </Button>
          }
        />
      );
    }
    if (queueEmptyState) return queueEmptyState;
    if (isScopedToAssignee) {
      return (
        <EmptyState
          variant="embedded"
          title="Sin tickets en esta cola"
          message="Ningún ticket de esta cola está asignado a ti."
        />
      );
    }
    return (
      <EmptyState
        variant="embedded"
        title="Aún no hay tickets"
        message="Crea el primer ticket para operar la mesa de ayuda de tu empresa."
      />
    );
  })();

  return (
    <Card padding="none" busy={refreshing} className="overflow-hidden">
      <div className="space-y-4 px-4 pt-4 md:px-5">
        {/* A · Cabecera en una línea: título, conteo y acciones. */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex min-w-0 items-baseline gap-3">
            <h1 className="text-xl font-semibold text-iwana-primary dark:text-white/90">
              Mesa de ayuda
            </h1>
            {showPager ? (
              <span className="text-sm tabular-nums text-iwana-neutral-700 dark:text-iwana-neutral-400">
                {total} {total === 1 ? TICKETS_RESOURCE.singular : TICKETS_RESOURCE.plural}
              </span>
            ) : null}
          </div>
          <div className="ml-auto flex w-full flex-wrap items-center gap-2 sm:w-auto">
            {dashboardHref ? (
              <Button asChild variant="secondary">
                <Link href={dashboardHref}>Ver tablero</Link>
              </Button>
            ) : null}
            {canManage ? (
              <Button type="button" variant="primary" onClick={onOpenCreate}>
                Nuevo ticket
              </Button>
            ) : null}
          </div>
        </div>
        {queues}
      </div>

      <ListToolbar
        search={{
          value: searchValue,
          onSearchChange,
          label: 'Buscar tickets',
          placeholder: searchByClient
            ? 'Buscar por número, asunto o cliente…'
            : 'Buscar por número o asunto…',
        }}
      />

      {/* C · Filtros bajo la búsqueda; el de plazo gana control visible. */}
      <div className="grid gap-3 px-4 pb-4 sm:grid-cols-2 md:px-5 lg:grid-cols-5">
        {filterSelect(
          'assurance-filter-priority',
          'Prioridad',
          'priority',
          'Todas',
          ASSURANCE_TICKET_PRIORITY_OPTIONS,
        )}
        {filterSelect(
          'assurance-filter-type',
          'Tipo',
          'type',
          'Todos',
          ASSURANCE_TICKET_TYPE_OPTIONS,
        )}
        {filterSelect(
          'assurance-filter-queue',
          'Área',
          'queueName',
          'Todas',
          ASSURANCE_QUEUE_OPTIONS,
        )}
        {filterSelect(
          'assurance-filter-status',
          'Estado',
          'status',
          'Todos',
          ASSURANCE_TICKET_STATUS_OPTIONS,
        )}
        {filterSelect(
          'assurance-filter-sla',
          'Plazo',
          'slaBreachStatus',
          'Todos',
          ASSURANCE_SLA_STATUS_OPTIONS,
        )}
      </div>

      {activeFilters.length > 0 || (showPager && !randomAccess) ? (
        <TableResultsStrip
          activeFilters={activeFilters}
          {...(activeFilters.length > 0 ? { onClearFilters } : {})}
          {...(showPager && !randomAccess
            ? { loadMoreCount: { shown: to, total, resource: TICKETS_RESOURCE } }
            : {})}
        />
      ) : null}

      {!isLoading && tickets.length === 0 ? (
        emptyState
      ) : (
        <Table
          caption="Bandeja"
          className="max-md:[&>table]:block"
          busy={refreshing || isLoading}
          busyLabel={isLoading ? 'Cargando tickets de la mesa de ayuda…' : 'Actualizando tickets…'}
        >
          {/* CA-8: bajo `md` la tabla se lee como lista (filas en bloque, sin cabecera). */}
          <TableHeader className="max-md:sr-only">
            <tr>
              {TABLE_COLUMNS.map((label) => (
                <TableHead key={label}>{label}</TableHead>
              ))}
            </tr>
          </TableHeader>
          <TableBody className="max-md:block">
            {isLoading && tickets.length === 0 ? (
              <TableSkeletonRows columns={TABLE_COLUMNS.length} />
            ) : null}

            {tickets.map((ticket) => {
              const due = buildDueCell(ticket, now);
              const story = getTicketStory(ticket);
              const fieldWork = getTicketFieldWork(ticket);
              const FieldWorkIcon = fieldWork?.kind === 'order' ? ClipboardList : CalendarClock;
              const attachmentCount = ticket.attachmentCount ?? 0;
              const assigneeLabel = ticket.assignedUserId
                ? (assigneeLabelById.get(ticket.assignedUserId) ??
                  getAssuranceAssigneeLabel(ticket.assignedUserId, null))
                : getAssuranceAssigneeLabel(null, null);
              // Cerrado o cancelado: el responsable queda como dato (spec ticket cerrado §2).
              const readOnlyAssignment = isTerminalTicket(ticket);
              const showAssignToMe = canAssignToMe && !ticket.assignedUserId && !readOnlyAssignment;
              const showReassign = canReassign && !readOnlyAssignment;

              return (
                <TableRow
                  key={ticket.id}
                  // La fila entera abre el ticket con el ratón; el teclado usa el número.
                  onActivate={() => onOpenTicket(ticket)}
                  className="max-md:block max-md:h-auto max-md:border-b max-md:border-line-subtle max-md:py-2"
                >
                  <TableCell className="max-md:block max-md:border-b-0 max-md:py-1">
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <Button
                          type="button"
                          variant="link"
                          inline
                          onClick={() => onOpenTicket(ticket)}
                        >
                          {ticket.ticketNumber}
                        </Button>
                        <PortalInfoHint label={`Consultar detalles de ${ticket.ticketNumber}`}>
                          <div className="space-y-2">
                            <p className="font-semibold">{ticket.subject}</p>
                            {ticket.requesterDisplayName && (
                              <p>Cliente: {ticket.requesterDisplayName}</p>
                            )}
                            {story && <p className="whitespace-pre-wrap">{story}</p>}
                            <p>Responsable: {assigneeLabel}</p>
                            {fieldWork && <p>{fieldWork.label}</p>}
                            {due?.exactDate && <p>Vence: {due.exactDate}</p>}
                          </div>
                        </PortalInfoHint>
                        {ticket.pqrCun ? (
                          <span className="shrink-0 font-mono text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                            {`CUN ${ticket.pqrCun}`}
                          </span>
                        ) : null}
                        <TicketPriorityBadge priority={ticket.priority} />
                        <span className={MUTED_TEXT}>
                          {getAssuranceTicketTypeLabel(ticket.type)}
                        </span>
                        {attachmentCount > 0 ? (
                          <span className={cn('inline-flex items-center gap-1', MUTED_TEXT)}>
                            <Paperclip className="size-3.5" aria-hidden="true" />
                            {formatTicketAttachmentCount(attachmentCount)}
                          </span>
                        ) : null}
                      </div>
                      {/* L: el cliente va en la línea del asunto para no perder filas (CA-2). */}
                      <div className="flex min-w-0 items-baseline gap-2">
                        <span className="line-clamp-1 min-w-0 text-sm text-iwana-primary dark:text-white/90">
                          {ticket.subject}
                        </span>
                        {ticket.requesterDisplayName ? (
                          <span className={cn('max-w-[45%] shrink-0 truncate', MUTED_TEXT)}>
                            <span className="sr-only">Cliente: </span>
                            {ticket.requesterDisplayName}
                          </span>
                        ) : null}
                      </div>
                      {/* §3 G: una línea del relato bajo el asunto; texto, nunca HTML. */}
                      {story ? (
                        <span className={cn('line-clamp-1', MUTED_TEXT)}>{story}</span>
                      ) : null}
                    </div>
                  </TableCell>
                  <TableCell className="max-md:inline-block max-md:border-b-0 max-md:py-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <TicketStatusBadge status={ticket.status} />
                      {fieldWork ? (
                        <span className={cn('inline-flex items-center gap-1', MUTED_TEXT)}>
                          <FieldWorkIcon className="size-3.5" aria-hidden="true" />
                          {fieldWork.label}
                        </span>
                      ) : null}
                    </div>
                  </TableCell>
                  <TableCell className="max-md:block max-md:border-b-0 max-md:py-1">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
                      <div className="flex min-w-0 items-center gap-2">
                        {showReassign ? (
                          <AssigneeReassignControl
                            ticketNumber={ticket.ticketNumber}
                            assigneeLabel={assigneeLabel}
                            currentAssigneeId={ticket.assignedUserId ?? null}
                            options={assigneeOptions}
                            disabled={assigningTicketId === ticket.id}
                            onReassign={(payload) => onReassign?.(ticket, payload)}
                            showName
                          />
                        ) : (
                          <AssigneeMark label={assigneeLabel} showName />
                        )}
                        <span className={cn('shrink-0', MUTED_TEXT)}>
                          {getAssuranceQueueLabel(ticket.queueName)}
                        </span>
                      </div>
                      {showAssignToMe ? (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          aria-label={`Asignarme ${ticket.ticketNumber}`}
                          disabled={assigningTicketId === ticket.id}
                          onClick={() => onAssignToMe?.(ticket)}
                        >
                          Asignarme
                        </Button>
                      ) : null}
                    </div>
                  </TableCell>
                  <TableCell className="max-md:inline-block max-md:border-b-0 max-md:py-1">
                    {due ? (
                      <Badge variant={due.variant}>
                        {due.text}
                        {due.stateLabel ? (
                          <span className="sr-only">, {due.stateLabel}</span>
                        ) : null}
                      </Badge>
                    ) : (
                      <span className={MUTED_TEXT}>—</span>
                    )}
                  </TableCell>
                  <TableCell
                    className={cn('max-md:block max-md:border-b-0 max-md:py-1', MUTED_TEXT)}
                  >
                    <span className="md:sr-only">Actualizado </span>
                    {formatAssuranceDateTime(ticket.updatedAt)}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}

      {showPager && randomAccess ? (
        <TablePager
          page={page}
          pageCount={Math.max(1, pageCount)}
          onPageChange={onPageChange}
          from={from}
          to={to}
          total={total}
          resource={TICKETS_RESOURCE}
          loading={refreshing}
          {...(showPageSize
            ? {
                pageSizeControl: (
                  <TablePageSizeSelect
                    value={pageSize}
                    onChange={onPageSizeChange}
                    disabled={refreshing}
                  />
                ),
              }
            : {})}
        />
      ) : null}

      {showPager && !randomAccess && hasMore ? (
        <div className="flex items-center justify-center border-t border-line-subtle px-5 py-4">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={onLoadMore}
            disabled={refreshing}
            loading={refreshing}
          >
            Cargar más
          </Button>
        </div>
      ) : null}
    </Card>
  );
}
