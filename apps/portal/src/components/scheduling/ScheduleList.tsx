'use client';

import { useRef } from 'react';
import { CircleDashed, Info, MoreHorizontal } from 'lucide-react';
import { ScheduleEventStatus } from '@iwana/shared';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  MetricCard,
  Panel,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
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
}

const actionRequiredStatuses = new Set<ScheduleEventStatus>([
  ScheduleEventStatus.DRAFT,
  ScheduleEventStatus.SCHEDULED,
  ScheduleEventStatus.EN_ROUTE,
  ScheduleEventStatus.IN_PROGRESS,
  ScheduleEventStatus.RESCHEDULED,
]);

export function ScheduleList({
  events,
  techniciansById,
  rangeLabel,
  onSelectEvent,
  canManage = false,
  onReschedule,
  onMoveToPending,
  onCancelVisit,
}: ScheduleListProps) {
  const timeZone = useAgendaTimeZone();
  const { address: addressAllowed } = useVisitRequestFieldAccess();
  const activeEventsCount = events.filter((event) =>
    actionRequiredStatuses.has(event.status),
  ).length;
  const noActionPendingCount = events.length - activeEventsCount;

  return (
    <Panel
      title="Todo el volumen del rango"
      description="Usa la tabla para revisar la jornada completa, ordenar prioridades y detectar excepciones sin perder detalle por tarea."
      actions={<Badge variant="neutral">{events.length} tareas</Badge>}
    >
      <div className="space-y-4">
        {events.length > 0 ? (
          <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
            <Alert variant="neutral" icon={<Info />} live="polite">
              <AlertTitle>Todo el rango, sin recortes</AlertTitle>
              <AlertDescription>
                Esta vista conviene cuando la jornada concentra muchas tareas y necesitas ordenar
                prioridades, detectar excepciones o abrir varios detalles seguidos.
              </AlertDescription>
            </Alert>

            <div
              role="group"
              aria-label="Resumen operativo del rango"
              className="grid gap-4 sm:grid-cols-3 xl:grid-cols-1 2xl:grid-cols-3"
            >
              <MetricCard
                size="compact"
                label="Tareas visibles"
                value={events.length}
                description="Carga completa del rango activo."
              />
              <MetricCard
                size="compact"
                label="Por atender"
                value={activeEventsCount}
                description="Requieren seguimiento o ejecución."
              />
              <MetricCard
                size="compact"
                label="Sin acción pendiente"
                value={noActionPendingCount}
                description="Ya no exigen despacho inmediato."
              />
            </div>
          </div>
        ) : null}

        <Table caption={`Visitas de ${rangeLabel}`}>
          <TableHeader>
            <TableRow>
              <TableHead>Evento</TableHead>
              <TableHead>Tipo</TableHead>
              <TableHead>Estado</TableHead>
              <TableHead>Responsable</TableHead>
              <TableHead>Horario</TableHead>
              <TableHead>Ubicación</TableHead>
              <TableHead align="right">Acción</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {events.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7}>
                  <EmptyState
                    variant="embedded"
                    icon={<CircleDashed />}
                    title="Sin eventos en el rango"
                    message="Prueba otro rango o vuelve a Día para revisar una jornada específica."
                  />
                </TableCell>
              </TableRow>
            ) : (
              events.map((event) => {
                const technician = techniciansById.get(event.assignedUserId);
                return (
                  <TableRow key={event.id} onActivate={() => onSelectEvent(event)}>
                    <TableCell rowHeader>
                      <div className="flex flex-col gap-1">
                        <span className="font-medium">{event.title}</span>
                        <span className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                          {event.description || 'Sin descripción operativa'}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge variant={getWfmWorkTypeVariant(event.type)}>
                        {getWfmWorkTypeLabel(event.type)}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <Badge variant={getScheduleEventStatusVariant(event.status)}>
                        {getScheduleEventStatusLabel(event.status)}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      {technician ? getTechnicianDisplayName(technician) : 'No disponible'}
                    </TableCell>
                    <TableCell>
                      {formatWfmDateRange(event.scheduledStartAt, event.scheduledEndAt, timeZone)}
                    </TableCell>
                    <TableCell>
                      {formatScheduleEventLocation(event, addressAllowed) || 'No disponible'}
                    </TableCell>
                    <TableCell className="text-right">
                      <EventActionsMenu
                        event={event}
                        canManage={canManage}
                        onSelectEvent={onSelectEvent}
                        onReschedule={onReschedule}
                        onMoveToPending={onMoveToPending}
                        onCancelVisit={onCancelVisit}
                      />
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>
    </Panel>
  );
}

const TERMINAL_STATUSES = new Set<ScheduleEventStatus>([
  ScheduleEventStatus.COMPLETED,
  ScheduleEventStatus.CANCELLED,
  ScheduleEventStatus.NO_SHOW,
  ScheduleEventStatus.EXPIRED,
]);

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
