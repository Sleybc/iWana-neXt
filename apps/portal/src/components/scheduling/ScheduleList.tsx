'use client';

import { useRef, useState } from 'react';
import { CircleDashed, MoreHorizontal } from 'lucide-react';
import { ScheduleEventStatus } from '@iwana/shared';
import {
  Badge,
  Button,
  DataList,
  DataListItem,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  FilterChip,
  formatInt,
  MetricCard,
  MetricGrid,
  Panel,
  StackedBar,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  type StackedBarSeries,
  useMediaQuery,
} from '@iwana/ui';
import type { EligibleAssignee, WfmScheduleEvent } from '@/lib/api-client';
import {
  formatWfmDateRange,
  getScheduleEventStatusLabel,
  getScheduleEventStatusVariant,
  getTechnicianDisplayName,
  getWfmWorkTypeLabel,
  getWfmWorkTypeVariant,
} from './scheduling-ui';
import {
  formatScheduleEventLocation,
  useVisitRequestFieldAccess,
} from './visit-request-field-access';
import { useAgendaTimeZone } from './agenda-zone';
import { getRescheduleBlock } from './reschedule-visit-ui';

interface ScheduleListProps {
  events: WfmScheduleEvent[];
  techniciansById: Map<string, EligibleAssignee>;
  /** Rango visible («9 dic - 15 dic»): nombra la tabla «Visitas de <rango>» (§3.19). */
  rangeLabel: string;
  onSelectEvent: (event: WfmScheduleEvent) => void;
  /** `wfm.dispatch.manage`: sin él el menú solo lleva «Ver detalle» (R9). */
  canManage?: boolean;
  /** «Reagendar» del menú; recibe el botón «⋯» para devolverle el foco al cerrar. */
  onReschedule?: (event: WfmScheduleEvent, trigger: HTMLElement | null) => void;
  /** «Mover a pendientes» del menú. */
  onMoveToPending?: (event: WfmScheduleEvent, trigger: HTMLElement | null) => void;
  /** «Cancelar visita», última opción del menú. */
  onCancelVisit?: (event: WfmScheduleEvent) => void;
  /** Filtro de estado de la barra: las visitas ya llegan filtradas por él. */
  statusFilter?: ScheduleEventStatus | '';
  /** La carga del rango quedó recortada: las cifras cuentan solo lo cargado. */
  truncated?: boolean;
  /** «Solo atrasadas»: un solo grupo, sin tarjetas de reparto ni rango. */
  overdueOnly?: boolean | undefined;
  /** Celular: la lista va en tarjetas, con la fecha a la vista. */
  compact?: boolean;
  /** Hay filtros de la barra puestos: el vacío ofrece quitarlos. */
  onClearFilters?: (() => void) | undefined;
}

const PENDING_STATUSES = [
  ScheduleEventStatus.DRAFT,
  ScheduleEventStatus.SCHEDULED,
  ScheduleEventStatus.RESCHEDULED,
  ScheduleEventStatus.EN_ROUTE,
  ScheduleEventStatus.IN_PROGRESS,
];
const DONE_STATUSES = [ScheduleEventStatus.COMPLETED];
const MISSED_STATUSES = [
  ScheduleEventStatus.CANCELLED,
  ScheduleEventStatus.NO_SHOW,
  ScheduleEventStatus.EXPIRED,
];
const TERMINAL_STATUSES = new Set([...DONE_STATUSES, ...MISSED_STATUSES]);

type AgendaGroup = 'pending' | 'done' | 'missed' | 'total';

interface AgendaPart {
  label: string;
  series: StackedBarSeries;
  statuses: readonly ScheduleEventStatus[];
  /** Solo en «Total»: el tramo lleva a la tarjeta de ese grupo en lugar de filtrar. */
  group?: AgendaGroup;
}

interface AgendaCard {
  group: AgendaGroup;
  label: string;
  description: string;
  chartName: string;
  statuses: readonly ScheduleEventStatus[];
  parts: readonly AgendaPart[];
}

/** Un estado con su rótulo de siempre como tramo. */
function statusPart(status: ScheduleEventStatus, series: StackedBarSeries): AgendaPart {
  return { label: getScheduleEventStatusLabel(status), series, statuses: [status] };
}

const PENDING_CARD: AgendaCard = {
  group: 'pending',
  label: 'Por atender',
  description: 'Siguen abiertas',
  chartName: 'Por atender por estado',
  statuses: PENDING_STATUSES,
  parts: [
    statusPart(ScheduleEventStatus.DRAFT, 'chart-1'),
    {
      // «Reagendado» es heredado: cuenta como programada.
      ...statusPart(ScheduleEventStatus.SCHEDULED, 'chart-3'),
      statuses: [ScheduleEventStatus.SCHEDULED, ScheduleEventStatus.RESCHEDULED],
    },
    statusPart(ScheduleEventStatus.EN_ROUTE, 'chart-1-alt'),
    statusPart(ScheduleEventStatus.IN_PROGRESS, 'chart-4-strong'),
  ],
};
const DONE_CARD: AgendaCard = {
  group: 'done',
  label: 'Completadas',
  description: 'Visitas terminadas',
  chartName: 'Completadas',
  statuses: DONE_STATUSES,
  parts: [statusPart(ScheduleEventStatus.COMPLETED, 'chart-1')],
};
const MISSED_CARD: AgendaCard = {
  group: 'missed',
  label: 'No realizadas',
  description: 'No se hicieron',
  chartName: 'No realizadas por estado',
  statuses: MISSED_STATUSES,
  parts: [
    statusPart(ScheduleEventStatus.CANCELLED, 'chart-1'),
    statusPart(ScheduleEventStatus.NO_SHOW, 'chart-3'),
    statusPart(ScheduleEventStatus.EXPIRED, 'chart-1-alt'),
  ],
};
const TOTAL_CARD: AgendaCard = {
  group: 'total',
  label: 'Total',
  description: 'Todo el rango',
  chartName: 'Total por grupo',
  statuses: [...PENDING_STATUSES, ...DONE_STATUSES, ...MISSED_STATUSES],
  parts: [PENDING_CARD, DONE_CARD, MISSED_CARD].map(({ group, label, statuses }, index) => ({
    group,
    label,
    statuses,
    series: (['chart-1', 'chart-3', 'chart-4-strong'] as const)[index]!,
  })),
};
const AGENDA_CARDS = [PENDING_CARD, DONE_CARD, MISSED_CARD, TOTAL_CARD];

const visitsText = (count: number) => (count === 1 ? '1 visita' : `${formatInt(count)} visitas`);

export function ScheduleList({
  events,
  techniciansById,
  rangeLabel,
  onSelectEvent,
  canManage = false,
  onReschedule,
  onMoveToPending,
  onCancelVisit,
  statusFilter = '',
  truncated = false,
  overdueOnly = false,
  compact = false,
  onClearFilters,
}: ScheduleListProps) {
  const timeZone = useAgendaTimeZone();
  const { address: addressAllowed } = useVisitRequestFieldAccess();
  const cardsRef = useRef<HTMLDivElement | null>(null);
  // Con menos de 1280 px las siete columnas no caben: el tipo baja bajo el estado.
  const typeColumn = useMediaQuery('(min-width: 1280px)', true);

  // La selección vale mientras no cambien el rango ni el filtro de estado: recargar la conserva,
  // y volver a un rango o filtro anterior no la revive.
  // Con filtro de estado se entra en el grupo que lo contiene, para no mostrar una lista vacía.
  const scope = `${rangeLabel}|${statusFilter}`;
  const [selection, setSelection] = useState<{
    scope: string;
    group: AgendaGroup;
    part: string | null;
  } | null>(null);
  if (selection && selection.scope !== scope) setSelection(null);
  const filterCard = AGENDA_CARDS.find(
    (card) => statusFilter !== '' && card.statuses.includes(statusFilter),
  );
  const current =
    selection?.scope === scope
      ? selection
      : { group: filterCard?.group ?? TOTAL_CARD.group, part: null };
  const activeCard = AGENDA_CARDS.find((card) => card.group === current.group) ?? TOTAL_CARD;
  const activePart = activeCard.parts.find((part) => part.label === current.part);

  const countOf = (statuses: readonly ScheduleEventStatus[]) =>
    events.filter((event) => statuses.includes(event.status)).length;
  const rows = overdueOnly
    ? events
    : events.filter((event) => (activePart ?? activeCard).statuses.includes(event.status));
  const groupName = activePart ? `${activeCard.label}, ${activePart.label}` : activeCard.label;
  const listName = overdueOnly ? 'Visitas atrasadas' : `Visitas de ${rangeLabel}: ${groupName}`;
  const filterLabel = statusFilter ? getScheduleEventStatusLabel(statusFilter) : null;
  // Con filtro de estado, lo que no lo contiene no se leyó: no es un 0 (§3.33 v2.62).
  const hiddenByFilter = ({ statuses }: { statuses: readonly ScheduleEventStatus[] }) =>
    statusFilter !== '' && !statuses.includes(statusFilter);
  const filterMessage = `El filtro de estado deja solo «${filterLabel}».`;
  const selectionHidden = hiddenByFilter(activePart ?? activeCard);

  const lineOf = (card: AgendaCard) => {
    if (hiddenByFilter(card)) return 'Fuera del filtro';
    if (truncated) return 'Solo las cargadas';
    return filterLabel ? `Filtro: ${filterLabel}` : card.description;
  };

  const selectCard = (group: AgendaGroup) => setSelection({ scope, group, part: null });
  const selectPart = (part: AgendaPart) => {
    if (part.group) {
      selectCard(part.group);
      cardsRef.current?.querySelector<HTMLElement>(`[data-group="${part.group}"]`)?.focus();
      return;
    }
    setSelection({
      scope,
      group: activeCard.group,
      part: part.label === current.part ? null : part.label,
    });
  };

  const rowMenu = (event: WfmScheduleEvent) => (
    <EventActionsMenu
      event={event}
      canManage={canManage}
      onSelectEvent={onSelectEvent}
      onReschedule={onReschedule}
      onMoveToPending={onMoveToPending}
      onCancelVisit={onCancelVisit}
    />
  );
  const responsibleOf = (event: WfmScheduleEvent) => {
    const technician = techniciansById.get(event.assignedUserId);
    return technician ? getTechnicianDisplayName(technician) : 'No disponible';
  };
  const scheduleOf = (event: WfmScheduleEvent) =>
    formatWfmDateRange(event.scheduledStartAt, event.scheduledEndAt, timeZone);
  const locationOf = (event: WfmScheduleEvent) =>
    formatScheduleEventLocation(event, addressAllowed) || 'No disponible';
  const typeBadge = (event: WfmScheduleEvent) => (
    <Badge variant={getWfmWorkTypeVariant(event.type)}>{getWfmWorkTypeLabel(event.type)}</Badge>
  );
  const statusBadge = (event: WfmScheduleEvent) => (
    <Badge variant={getScheduleEventStatusVariant(event.status)}>
      {getScheduleEventStatusLabel(event.status)}
    </Badge>
  );
  const emptyState = overdueOnly ? (
    <EmptyState
      variant="embedded"
      icon={<CircleDashed />}
      title={onClearFilters ? 'Sin resultados' : 'Todo al día'}
      message={
        onClearFilters
          ? 'Ninguna visita atrasada coincide con los filtros.'
          : 'No hay visitas atrasadas.'
      }
      action={
        onClearFilters ? (
          <Button type="button" variant="secondary" size="sm" onClick={onClearFilters}>
            Quitar filtros
          </Button>
        ) : undefined
      }
    />
  ) : (
    <EmptyState
      variant="embedded"
      icon={<CircleDashed />}
      title={
        selectionHidden
          ? 'Fuera del filtro'
          : events.length === 0
            ? 'No hay visitas en el rango'
            : 'No hay visitas en este grupo'
      }
      message={
        selectionHidden
          ? filterMessage
          : events.length === 0
            ? 'Prueba otro rango o vuelve a Día para revisar una jornada específica.'
            : 'Elige otra tarjeta para ver las demás visitas del rango.'
      }
    />
  );

  return (
    <div className="space-y-4">
      {overdueOnly ? null : (
        <div className="space-y-2">
          <MetricGrid ref={cardsRef} aria-label="Cifras de las visitas del rango">
            {AGENDA_CARDS.map((card) => (
              <MetricCard
                key={card.group}
                data-group={card.group}
                size="kpi"
                label={card.label}
                value={hiddenByFilter(card) ? null : countOf(card.statuses)}
                description={lineOf(card)}
                visual={
                  hiddenByFilter(card) ? null : (
                    <StackedBar
                      size="kpi"
                      ariaLabel={card.chartName}
                      segments={card.parts
                        .filter((part) => !hiddenByFilter(part))
                        .map((part) => ({
                          key: part.label,
                          label: part.label,
                          value: countOf(part.statuses),
                          series: part.series,
                        }))}
                    />
                  )
                }
                isActive={activeCard.group === card.group}
                onActivate={() => selectCard(card.group)}
              />
            ))}
          </MetricGrid>
          <div
            role="group"
            aria-label={`Reparto de ${activeCard.label}`}
            className="flex min-h-8 flex-wrap gap-1.5"
          >
            {activeCard.parts.map((part) => {
              const count = hiddenByFilter(part) ? undefined : countOf(part.statuses);
              return (
                <FilterChip
                  key={part.label}
                  series={part.series}
                  count={count}
                  pressed={part.label === current.part}
                  {...(count === undefined
                    ? {}
                    : { 'aria-label': `${part.label}, ${visitsText(count)}` })}
                  onClick={() => selectPart(part)}
                >
                  {part.label}
                </FilterChip>
              );
            })}
          </div>
          <div className="sr-only" aria-live="polite" aria-atomic="true">
            {selectionHidden ? filterMessage : `${visitsText(rows.length)} en ${groupName}`}
          </div>
        </div>
      )}

      {/* La lista de tarjetas trae su propio margen: con el del panel, a 320 px no cabe el «⋯». */}
      <Panel
        title={overdueOnly ? 'Visitas atrasadas' : 'Visitas del rango'}
        padding={compact ? 'none' : 'default'}
      >
        <div role="region" aria-label={listName}>
          {compact ? (
            rows.length === 0 ? (
              emptyState
            ) : (
              <DataList label={listName}>
                {rows.map((event) => (
                  <DataListItem
                    key={event.id}
                    title={
                      <Button
                        type="button"
                        variant="link"
                        className="h-auto min-h-0 p-0 text-left font-semibold whitespace-normal"
                        onClick={() => onSelectEvent(event)}
                      >
                        {event.title}
                      </Button>
                    }
                    subtitle={scheduleOf(event)}
                    actions={rowMenu(event)}
                    meta={
                      <>
                        {statusBadge(event)}
                        {typeBadge(event)}
                      </>
                    }
                    fields={[
                      { label: 'Responsable', value: responsibleOf(event) },
                      { label: 'Ubicación', value: locationOf(event) },
                    ]}
                    onActivate={() => onSelectEvent(event)}
                  />
                ))}
              </DataList>
            )
          ) : (
            <Table caption={listName}>
              <TableHeader>
                <TableRow>
                  <TableHead>Visita</TableHead>
                  {typeColumn ? <TableHead>Tipo</TableHead> : null}
                  <TableHead>Estado</TableHead>
                  <TableHead>Responsable</TableHead>
                  <TableHead>Horario</TableHead>
                  <TableHead>Ubicación</TableHead>
                  <TableHead align="right">Acción</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={typeColumn ? 7 : 6}>{emptyState}</TableCell>
                  </TableRow>
                ) : (
                  rows.map((event) => (
                    <TableRow key={event.id} onActivate={() => onSelectEvent(event)}>
                      <TableCell rowHeader>
                        <div className="flex flex-col gap-1">
                          <span className="font-medium">{event.title}</span>
                          <span className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                            {event.description || 'Sin descripción operativa'}
                          </span>
                        </div>
                      </TableCell>
                      {typeColumn ? <TableCell>{typeBadge(event)}</TableCell> : null}
                      <TableCell>
                        {typeColumn ? (
                          statusBadge(event)
                        ) : (
                          <div className="flex flex-col items-start gap-1">
                            {statusBadge(event)}
                            {typeBadge(event)}
                          </div>
                        )}
                      </TableCell>
                      <TableCell>{responsibleOf(event)}</TableCell>
                      <TableCell>{scheduleOf(event)}</TableCell>
                      <TableCell>{locationOf(event)}</TableCell>
                      <TableCell className="text-right">{rowMenu(event)}</TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          )}
        </div>
      </Panel>
    </div>
  );
}

/** «⋯» de la fila (§3.19, E4): la única superficie de la Agenda con menú de acciones. */
function EventActionsMenu({
  event,
  canManage,
  onSelectEvent,
  onReschedule,
  onMoveToPending,
  onCancelVisit,
}: {
  event: WfmScheduleEvent;
  canManage: boolean;
  onSelectEvent: (event: WfmScheduleEvent) => void;
  onReschedule: ScheduleListProps['onReschedule'];
  onMoveToPending: ScheduleListProps['onMoveToPending'];
  onCancelVisit: ScheduleListProps['onCancelVisit'];
}) {
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  // Sin el orden vinculada (solo el detalle la trae) decide el servidor; aquí manda el estado.
  const canReschedule = canManage && onReschedule && !getRescheduleBlock(event);
  const canMove = canManage && onMoveToPending && !TERMINAL_STATUSES.has(event.status);
  const canCancel = canManage && onCancelVisit && !getRescheduleBlock(event);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          ref={triggerRef}
          type="button"
          variant="ghost"
          size="icon-lg"
          data-event-id={event.id}
          aria-label={`Más acciones de ${event.title}`}
        >
          <MoreHorizontal className="h-4 w-4" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        sideOffset={8}
        size="lg"
        // El menú sale por portal pero sus clics suben por el árbol de React hasta la fila: no deben abrirla.
        onClick={(click) => click.stopPropagation()}
      >
        <DropdownMenuItem onClick={() => onSelectEvent(event)}>Ver detalle</DropdownMenuItem>
        {canReschedule ? (
          <DropdownMenuItem onClick={() => onReschedule(event, triggerRef.current)}>
            Reagendar
          </DropdownMenuItem>
        ) : null}
        {canMove ? (
          <DropdownMenuItem onClick={() => onMoveToPending(event, triggerRef.current)}>
            Mover a pendientes
          </DropdownMenuItem>
        ) : null}
        {canCancel ? (
          <DropdownMenuItem onClick={() => onCancelVisit(event)}>Cancelar visita</DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
