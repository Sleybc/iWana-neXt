'use client';

import { type ReactNode } from 'react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  EmptyState,
  FilterChip,
  TablePageSizeSelect,
  TablePager,
  Timeline,
  SectionAccordion,
  type TimelineItem,
} from '@iwana/ui';

import { ArrowRightLeft, FileText, Phone, UserCheck } from 'lucide-react';
import { getPortalUserRoleLabel } from '@/lib/user-labels';
import type {
  ExpedienteContactTimelineEvent,
  ExpedienteSystemTimelineEvent,
  ExpedienteTimelineEvent,
} from '@/lib/api-client';
import {
  formatAcquisitionChannel,
  formatExpedienteStatus,
  getContactChannelBadgeVariant,
  getContactResultBadgeVariant,
  getExpedienteTimelineKindMeta,
  getStatusBadgeVariant,
} from './expediente-ui';

const HISTORY_SECTION_ID = 'bitacora-actividad';

export type TimelineKind = 'contact' | 'responsibility' | 'attribution' | 'system' | 'pipeline';
export type TimelineFilter = 'all' | 'contact' | 'asignaciones' | 'pipeline' | 'system';
export type TimelinePageSize = 5 | 10 | 20 | 50;

// 10 por página: con filas compactas caben sin desplazar la pantalla (antes 5 en tarjetas).
export const TIMELINE_DEFAULT_PAGE_SIZE: TimelinePageSize = 10;
export const TIMELINE_PAGE_SIZE_OPTIONS: TimelinePageSize[] = [5, 10, 20, 50];
export const TIMELINE_MAX_EVENTS = 500;

const TIMELINE_RESOURCE = { singular: 'evento', plural: 'eventos' } as const;

export interface TimelineEntry {
  id: string;
  kind: TimelineKind;
  sortAt: Date;
  data: ExpedienteTimelineEvent;
}

function getTimelineEventDate(event: ExpedienteTimelineEvent): string {
  switch (event.kind) {
    case 'contact':
      return event.attemptedAt;
    case 'responsibility':
      return event.changedAt;
    case 'attribution':
      return event.attributedAt;
    case 'pipeline':
      return event.changedAt;
    case 'system':
      return event.occurredAt;
  }
}

export function toTimelineEntry(event: ExpedienteTimelineEvent): TimelineEntry {
  return {
    id: `${event.kind}:${event.id}`,
    kind: event.kind,
    sortAt: new Date(getTimelineEventDate(event)),
    data: event,
  };
}

export function dedupeTimelineEvents(events: ExpedienteTimelineEvent[]): ExpedienteTimelineEvent[] {
  const seen = new Set<string>();
  return events.filter((event) => {
    const key = `${event.kind}:${event.id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

interface ExpedienteTimelinePanelProps {
  loadingTimeline: boolean;
  timelineError: string | null;
  onRetryTimeline: () => void;
  timelineEntries: TimelineEntry[];
  timelineTotal: number;
  activeFilter: TimelineFilter;
  onActiveFilterChange: (filter: TimelineFilter) => void;
  timelinePageSize: TimelinePageSize;
  onTimelinePageSizeChange: (size: TimelinePageSize) => void;
  isHistoryExpanded: boolean;
  onHistoryExpandedChange: (expanded: boolean) => void;
  timelinePage: number;
  timelineTotalPages: number;
  onTimelinePageChange: (page: number) => void;
}

function ContactEntry({ attempt }: { attempt: ExpedienteContactTimelineEvent }) {
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={getContactChannelBadgeVariant(attempt.channel)}>{attempt.channel}</Badge>
        <Badge variant={getContactResultBadgeVariant(attempt.result)}>{attempt.result}</Badge>
        {attempt.durationMinutes && (
          <span className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
            {attempt.durationMinutes} min
          </span>
        )}
      </div>
      {attempt.notes && (
        <p className="mt-1.5 text-xs text-iwana-neutral-800 dark:text-iwana-neutral-300">
          {attempt.notes}
        </p>
      )}
      {attempt.actor.name && (
        <p className="mt-1 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
          por {attempt.actor.name}
        </p>
      )}
    </div>
  );
}

function ResponsibilityEntry({
  item,
}: {
  item: Extract<ExpedienteTimelineEvent, { kind: 'responsibility' }>;
}) {
  return (
    <div>
      <p className="text-xs font-medium text-iwana-primary dark:text-white/90">
        {item.newResponsible.name || 'Usuario asignado'}
      </p>
      {item.newResponsible.role && (
        <p className="mt-0.5 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
          Nuevo rol: {getPortalUserRoleLabel(item.newResponsible.role)}
        </p>
      )}
      {item.previousResponsible && (
        <p className="mt-0.5 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
          Anterior: {item.previousResponsible.name || 'Sin nombre'}
        </p>
      )}
      {item.notes && (
        <p className="mt-1 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
          Nota: {item.notes}
        </p>
      )}
    </div>
  );
}

function AttributionEntry({
  item,
}: {
  item: Extract<ExpedienteTimelineEvent, { kind: 'attribution' }>;
}) {
  return (
    <div>
      <p className="text-xs font-medium text-iwana-primary dark:text-white/90">{item.actorName}</p>
      <p className="mt-0.5 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
        {getPortalUserRoleLabel(item.actorRole)} ·{' '}
        {formatAcquisitionChannel(item.acquisitionChannel)}
      </p>
      {item.revokedAt && (
        <p className="mt-1 text-xs text-error-700 dark:text-error-400">
          Revocado · {item.revokedReason || 'Sin motivo'}
        </p>
      )}
    </div>
  );
}

function PipelineEntry({
  change,
}: {
  change: Extract<ExpedienteTimelineEvent, { kind: 'pipeline' }>;
}) {
  return (
    <div>
      {/* Se lee en orden: estado anterior → estado nuevo. */}
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {change.fromStatus ? (
          <>
            <span className="text-iwana-neutral-800 dark:text-iwana-neutral-300">
              {formatExpedienteStatus(change.fromStatus)}
            </span>
            <span
              aria-label="pasó a"
              className="text-iwana-neutral-700 dark:text-iwana-neutral-400"
            >
              →
            </span>
          </>
        ) : null}
        <Badge variant={getStatusBadgeVariant(change.toStatus)}>
          {formatExpedienteStatus(change.toStatus)}
        </Badge>
      </div>
      {change.actor?.name && (
        <p className="mt-0.5 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
          por {change.actor.name}
        </p>
      )}
      {change.reason && (
        <p className="mt-1 text-sm text-iwana-neutral-800 dark:text-iwana-neutral-200">
          {change.reason}
        </p>
      )}
    </div>
  );
}

function SystemActivityEntry({ activity }: { activity: ExpedienteSystemTimelineEvent }) {
  const actorName = activity.actor?.name?.trim() || null;
  return (
    <div className="space-y-0">
      {activity.type === 'SECTION_UPDATED' && (
        <div className="space-y-0">
          <p className="text-sm font-medium text-iwana-primary dark:text-white/90">
            {activity.sectionLabel ?? 'Sección actualizada'}
          </p>
          {/* El motivo genérico repetía el rótulo del evento; solo se muestra uno con contenido. */}
          {activity.reason && activity.reason.trim() !== 'Sección actualizada' && (
            <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-200">
              {activity.reason}
            </p>
          )}
        </div>
      )}
      {activity.type === 'CREATED' && (
        <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-200">
          Registro inicial de la oportunidad.
        </p>
      )}
      {actorName && (
        <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
          por {actorName}
        </p>
      )}
    </div>
  );
}

function getEntryLabel(entry: TimelineEntry): string {
  const kindMeta = getExpedienteTimelineKindMeta(entry.kind);
  if (entry.kind !== 'system') return kindMeta.label;
  const act = entry.data as ExpedienteSystemTimelineEvent;
  if (act.type === 'CREATED') return 'Oportunidad creada';
  if (act.type === 'SECTION_UPDATED') return 'Actualización de sección';
  return kindMeta.label;
}

function EntryDetail({ entry }: { entry: TimelineEntry }) {
  switch (entry.kind) {
    case 'contact':
      return <ContactEntry attempt={entry.data as ExpedienteContactTimelineEvent} />;
    case 'responsibility':
      return (
        <ResponsibilityEntry
          item={entry.data as Extract<ExpedienteTimelineEvent, { kind: 'responsibility' }>}
        />
      );
    case 'attribution':
      return (
        <AttributionEntry
          item={entry.data as Extract<ExpedienteTimelineEvent, { kind: 'attribution' }>}
        />
      );
    case 'pipeline':
      return (
        <PipelineEntry
          change={entry.data as Extract<ExpedienteTimelineEvent, { kind: 'pipeline' }>}
        />
      );
    case 'system':
      return <SystemActivityEntry activity={entry.data as ExpedienteSystemTimelineEvent} />;
  }
}

export function ExpedienteTimelinePanel({
  loadingTimeline,
  timelineError,
  onRetryTimeline,
  timelineEntries,
  timelineTotal,
  activeFilter,
  onActiveFilterChange,
  timelinePageSize,
  onTimelinePageSizeChange,
  isHistoryExpanded,
  onHistoryExpandedChange,
  timelinePage,
  timelineTotalPages,
  onTimelinePageChange,
}: ExpedienteTimelinePanelProps) {
  const timelineFrom = timelineTotal === 0 ? 0 : (timelinePage - 1) * timelinePageSize + 1;
  const timelineTo = Math.min(timelinePage * timelinePageSize, timelineTotal);

  const filterOptions: { key: TimelineFilter; label: string; icon: ReactNode | null }[] = [
    { key: 'all', label: 'Todos', icon: null },
    { key: 'contact', label: 'Contactos', icon: <Phone aria-hidden="true" /> },
    { key: 'pipeline', label: 'Estados', icon: <ArrowRightLeft aria-hidden="true" /> },
    { key: 'asignaciones', label: 'Asignaciones', icon: <UserCheck aria-hidden="true" /> },
    { key: 'system', label: 'Auditoría', icon: <FileText aria-hidden="true" /> },
  ];

  const items: TimelineItem[] = timelineEntries.map((entry) => ({
    id: entry.id,
    title: getEntryLabel(entry),
    at: entry.sortAt.toISOString(),
    detail: <EntryDetail entry={entry} />,
  }));

  // Sin eventos o cargando por primera vez la lista no se pliega: así el filtro vacío se puede limpiar.
  const isOpen =
    isHistoryExpanded || timelineTotal === 0 || (loadingTimeline && items.length === 0);

  return (
    <SectionAccordion
      openId={isOpen ? HISTORY_SECTION_ID : null}
      onOpenChange={(id) => onHistoryExpandedChange(id === HISTORY_SECTION_ID)}
      items={[
        {
          id: HISTORY_SECTION_ID,
          label: `Bitácora de actividad${timelineTotal > 0 ? ` (${timelineTotal})` : ''}`,
          disabled: timelineTotal === 0,
          children: (
            <div className="space-y-3">
              <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div
                  role="toolbar"
                  aria-label="Filtros de la bitácora"
                  className="flex min-w-0 flex-nowrap items-center gap-2 overflow-x-auto pb-0.5"
                >
                  {filterOptions.map((filterOption) => (
                    <FilterChip
                      key={filterOption.key}
                      pressed={activeFilter === filterOption.key}
                      onClick={() => onActiveFilterChange(filterOption.key)}
                      className="shrink-0 gap-1.5"
                    >
                      {filterOption.icon}
                      {filterOption.label}
                    </FilterChip>
                  ))}
                </div>

                <TablePageSizeSelect
                  id="expediente-timeline-page-size"
                  value={timelinePageSize}
                  options={TIMELINE_PAGE_SIZE_OPTIONS}
                  onChange={(size) => {
                    if ((TIMELINE_PAGE_SIZE_OPTIONS as readonly number[]).includes(size)) {
                      onTimelinePageSizeChange(size as TimelinePageSize);
                    }
                  }}
                  className="shrink-0"
                />
              </div>

              {loadingTimeline && timelineEntries.length === 0 ? (
                <Timeline label="Eventos de la bitácora" items={[]} empty={null} busy />
              ) : timelineError ? (
                <Alert
                  variant="error"
                  action={
                    <Button type="button" variant="secondary" size="sm" onClick={onRetryTimeline}>
                      Reintentar
                    </Button>
                  }
                >
                  <AlertTitle>No fue posible cargar la bitácora</AlertTitle>
                  <AlertDescription>{timelineError}</AlertDescription>
                </Alert>
              ) : timelineTotal === 0 ? (
                <EmptyState
                  variant="embedded"
                  icon={<Phone />}
                  title={
                    activeFilter === 'all'
                      ? 'Aún no hay actividad'
                      : 'Sin resultados para este filtro'
                  }
                  message={
                    activeFilter === 'all'
                      ? 'Cuando se registre una actividad, aparecerá aquí.'
                      : 'Prueba con otro filtro para revisar la actividad disponible.'
                  }
                  action={
                    activeFilter !== 'all' ? (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => onActiveFilterChange('all')}
                      >
                        Limpiar filtro
                      </Button>
                    ) : undefined
                  }
                />
              ) : (
                <>
                  <Timeline
                    label="Eventos de la bitácora"
                    items={items}
                    empty={null}
                    busy={loadingTimeline}
                  />

                  {timelineTotalPages > 1 && (
                    <TablePager
                      className="mt-3"
                      page={timelinePage}
                      pageCount={timelineTotalPages}
                      onPageChange={onTimelinePageChange}
                      from={timelineFrom}
                      to={timelineTo}
                      total={timelineTotal}
                      resource={TIMELINE_RESOURCE}
                      loading={loadingTimeline}
                      labels={{
                        nav: () => 'Paginación de la bitácora de actividad',
                      }}
                    />
                  )}
                </>
              )}
            </div>
          ),
        },
      ]}
    />
  );
}
