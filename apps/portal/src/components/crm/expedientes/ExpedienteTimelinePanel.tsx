'use client';

import { type ReactNode } from 'react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Card,
  CardHeader,
  CardTitle,
  EmptyState,
  FilterChip,
  SkeletonBlock,
  TablePager,
} from '@iwana/ui';
import { History, Mail, MessageCircle, MessageSquare, Phone, User, CircleDot } from 'lucide-react';
import type { CompanyZoneState } from '@/components/shared/company-zone';
import { dayKeyOf } from '@/lib/agenda-time';
import type {
  ExpedienteConsentTimelineEvent,
  ExpedienteContactTimelineEvent,
  ExpedienteTimelineActor,
  ExpedienteTimelineEvent,
  ExpedienteTimelineFilter,
} from '@/lib/api-client';
import {
  formatAcquisitionChannel,
  formatExpedienteStatus,
  getConsentStatusInHistory,
  getConsentTypeLabel,
  isOperationalContact,
} from './expediente-ui';
import {
  contactResultBadgeVariant,
  formatClock,
  formatContactChannel,
  formatContactResult,
  formatDayHeading,
  formatWhen,
} from './follow-up';

export const TIMELINE_PAGE_SIZE = 8;
export const TIMELINE_MAX_EVENTS = 500;

const RESOURCE = { singular: 'evento', plural: 'eventos' } as const;

const FILTERS: { key: ExpedienteTimelineFilter; label: string }[] = [
  { key: 'all', label: 'Todo' },
  { key: 'contact', label: 'Contactos' },
  { key: 'pipeline', label: 'Etapas y visitas' },
  { key: 'asignaciones', label: 'Asignaciones' },
  { key: 'system', label: 'Datos' },
];

const CHANNEL_ICONS: Record<string, typeof Phone> = {
  TELEFONO: Phone,
  WHATSAPP: MessageCircle,
  EMAIL: Mail,
  PRESENCIAL: User,
  SMS: MessageSquare,
};

const VISIT_ACTIONS = {
  SCHEDULED: 'Se programó la visita de instalación',
  RESCHEDULED: 'Se reprogramó la visita de instalación',
  CANCELLED: 'Se canceló la visita de instalación',
  EXECUTED: 'Se realizó la visita de instalación',
  NOT_PERFORMED: 'No se realizó la visita de instalación',
} as const;

const MUTED = 'text-iwana-neutral-700 dark:text-iwana-neutral-400';

export function dedupeTimelineEvents(events: ExpedienteTimelineEvent[]): ExpedienteTimelineEvent[] {
  const seen = new Set<string>();
  return events.filter((event) => {
    const key = `${event.kind}:${event.id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function eventDate(event: ExpedienteTimelineEvent): string {
  switch (event.kind) {
    case 'contact':
      return event.attemptedAt;
    case 'responsibility':
    case 'pipeline':
      return event.changedAt;
    case 'attribution':
      return event.attributedAt;
    case 'attribution_revoked':
      return event.revokedAt;
    default:
      return event.occurredAt;
  }
}

const listFormat = new Intl.ListFormat('es');

interface Line {
  text: ReactNode;
  actor: ExpedienteTimelineActor | null;
  note?: string | null;
}

/** El texto dice lo que pasó con la respuesta: no toda respuesta registrada es una autorización. */
function ConsentText({ event }: { event: ExpedienteConsentTimelineEvent }) {
  // «Contacto operativo» es una preferencia de contacto, no una autorización (ADR-094, enm. 1.2).
  const preference = isOperationalContact(event.consentType);
  const subject = preference ? (
    <>
      la preferencia de <b>contacto operativo</b>
    </>
  ) : (
    <>
      la autorización de <b>{getConsentTypeLabel(event.consentType)}</b>
    </>
  );
  if (event.type === 'REVOKED') return <>Revocó {subject}</>;
  const status = getConsentStatusInHistory(event.status);
  if (status) {
    return (
      <>
        Registró {subject}: {status}
      </>
    );
  }
  return (
    <>
      Se registró una respuesta sobre <b>{getConsentTypeLabel(event.consentType)}</b>
    </>
  );
}

function describe(
  event: Exclude<ExpedienteTimelineEvent, ExpedienteContactTimelineEvent>,
  timeZone: string,
): Line {
  switch (event.kind) {
    case 'responsibility':
      return {
        text: (
          <>
            <b>{event.newResponsible.name || 'Usuario asignado'}</b> es responsable.
            {event.previousResponsible
              ? ` Antes: ${event.previousResponsible.name || 'sin nombre'}`
              : ''}
          </>
        ),
        actor: event.actor,
        note: event.notes,
      };
    case 'attribution':
      return {
        text: (
          <>
            <b>{event.actorName}</b> quedó como origen ·{' '}
            {formatAcquisitionChannel(event.acquisitionChannel)}
          </>
        ),
        actor: event.attributedBy,
      };
    case 'attribution_revoked':
      return {
        text: (
          <>
            Se quitó a <b>{event.actorName}</b> como origen
          </>
        ),
        actor: event.revokedBy,
        note: event.reason,
      };
    case 'pipeline':
      return {
        text: (
          <>
            Cambió la etapa
            {event.fromStatus ? ` de ${formatExpedienteStatus(event.fromStatus)}` : ''} a{' '}
            <b>{formatExpedienteStatus(event.toStatus)}</b>
          </>
        ),
        actor: event.actor,
        note: event.reason,
      };
    case 'consent':
      return { text: <ConsentText event={event} />, actor: event.actor };
    case 'visit':
      return {
        text: (
          <>
            {VISIT_ACTIONS[event.type] ?? 'Cambió la visita de instalación'}
            {event.scheduledStartAt && ['SCHEDULED', 'RESCHEDULED'].includes(event.type) ? (
              <>
                {' '}
                para <b>{formatWhen(event.scheduledStartAt, timeZone)}</b>
              </>
            ) : null}
          </>
        ),
        actor: event.actor,
        note: event.causeLabel,
      };
    case 'system': {
      if (event.type === 'CREATED') return { text: 'Se creó la oportunidad', actor: event.actor };
      const sections = event.sectionLabels?.length
        ? event.sectionLabels
        : [event.sectionLabel ?? 'una sección'];
      return {
        text: (
          <>
            Actualizó <b>{listFormat.format(sections)}</b>
          </>
        ),
        actor: event.actor,
        // El motivo genérico repetía el texto de la línea; solo se muestra uno con contenido.
        note: event.reason?.trim() === 'Sección actualizada' ? null : event.reason,
      };
    }
  }
}

function EventTime({ value, timeZone }: { value: string; timeZone: string }) {
  return (
    <time dateTime={value} className={`whitespace-nowrap text-xs tabular-nums ${MUTED}`}>
      {formatClock(value, timeZone)}
    </time>
  );
}

function EventRow({ event, timeZone }: { event: ExpedienteTimelineEvent; timeZone: string }) {
  if (event.kind === 'contact') {
    const Icon = CHANNEL_ICONS[event.channel] ?? CircleDot;
    return (
      <li
        data-timeline-event="contact"
        className="my-1 grid grid-cols-[2rem_minmax(0,1fr)_auto] items-center gap-x-3 rounded-2xl bg-iwana-surface-soft px-3 py-2 dark:bg-dark-surface-3"
      >
        <span
          aria-hidden="true"
          className="grid size-8 place-items-center rounded-xl bg-iwana-secondary-100 text-iwana-secondary-700 dark:bg-iwana-secondary-900/30 dark:text-iwana-secondary-300"
        >
          <Icon className="size-4" />
        </span>
        <div className="min-w-0">
          <p className="flex min-h-6 flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-semibold text-iwana-primary dark:text-white/90">
              {formatContactChannel(event.channel)}
            </span>
            <Badge variant={contactResultBadgeVariant(event.result)}>
              {formatContactResult(event.result)}
            </Badge>
            {event.durationMinutes && event.durationMinutes > 0 ? (
              <span className={`text-xs ${MUTED}`}>{event.durationMinutes} min</span>
            ) : null}
            {event.actor.name ? <span className={MUTED}>{event.actor.name}</span> : null}
          </p>
          {event.notes ? (
            <p className="mt-0.5 break-words text-iwana-neutral-800 dark:text-iwana-neutral-200">
              {event.notes}
            </p>
          ) : null}
        </div>
        <EventTime value={event.attemptedAt} timeZone={timeZone} />
      </li>
    );
  }

  const line = describe(event, timeZone);
  return (
    <li
      data-timeline-event={event.kind}
      className="grid grid-cols-[2rem_minmax(0,1fr)_auto] items-start gap-x-3 px-3 py-1.5"
    >
      <span
        aria-hidden="true"
        className="mx-auto mt-1.5 size-2 rounded-full bg-iwana-neutral-300 dark:bg-iwana-neutral-600"
      />
      <div className="min-w-0 break-words">
        <p className="text-iwana-primary dark:text-white/90">
          {line.text}
          {line.actor?.name ? <span className={MUTED}> · {line.actor.name}</span> : null}
        </p>
        {line.note ? <p className={MUTED}>{line.note}</p> : null}
      </div>
      <EventTime value={eventDate(event)} timeZone={timeZone} />
    </li>
  );
}

interface ExpedienteTimelinePanelProps {
  events: ExpedienteTimelineEvent[];
  total: number;
  page: number;
  totalPages: number;
  filter: ExpedienteTimelineFilter;
  loading: boolean;
  error: string | null;
  zone: CompanyZoneState;
  onFilterChange: (filter: ExpedienteTimelineFilter) => void;
  onPageChange: (page: number) => void;
  onRetry: () => void;
}

function groupByDay(events: ExpedienteTimelineEvent[], timeZone: string) {
  const groups: { day: string; events: ExpedienteTimelineEvent[] }[] = [];
  for (const event of events) {
    const day = dayKeyOf(eventDate(event), timeZone);
    const last = groups[groups.length - 1];
    if (last?.day === day) last.events.push(event);
    else groups.push({ day, events: [event] });
  }
  return groups;
}

export function ExpedienteTimelinePanel({
  events,
  total,
  page,
  totalPages,
  filter,
  loading,
  error,
  zone,
  onFilterChange,
  onPageChange,
  onRetry,
}: ExpedienteTimelinePanelProps) {
  const retry = (action: () => void) => (
    <Button type="button" variant="secondary" size="sm" onClick={action}>
      Reintentar
    </Button>
  );

  const body = () => {
    if (error) {
      return (
        <Alert variant="error" action={retry(onRetry)}>
          <AlertTitle>No fue posible cargar el historial</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      );
    }
    if (zone.status === 'error') {
      return (
        <Alert variant="error" action={retry(zone.retry)}>
          <AlertTitle>No fue posible cargar el historial</AlertTitle>
          <AlertDescription>{zone.message}</AlertDescription>
        </Alert>
      );
    }
    if (zone.status === 'loading' || (loading && events.length === 0)) {
      return (
        <div role="status" className="space-y-2">
          <span className="sr-only">Cargando el historial…</span>
          {Array.from({ length: 4 }, (_, index) => (
            <SkeletonBlock key={index} className="h-10 rounded-2xl" />
          ))}
        </div>
      );
    }
    if (total === 0) {
      return (
        <EmptyState
          variant="embedded"
          icon={<Phone />}
          title={filter === 'all' ? 'Aún no hay actividad' : 'Sin resultados para este filtro'}
          message={
            filter === 'all'
              ? 'Cuando se registre una actividad, aparecerá aquí.'
              : 'Prueba con otro filtro para revisar la actividad disponible.'
          }
          action={
            filter !== 'all' ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => onFilterChange('all')}
              >
                Limpiar filtro
              </Button>
            ) : undefined
          }
        />
      );
    }
    const today = dayKeyOf(new Date(), zone.timeZone);
    return (
      <div aria-busy={loading || undefined} className="text-sm">
        {groupByDay(events, zone.timeZone).map((group) => (
          <section key={group.day} className="mt-3 first:mt-0">
            <h3 className={`text-xs font-semibold ${MUTED}`}>
              {formatDayHeading(group.day, today)}
            </h3>
            <ul>
              {group.events.map((event) => (
                <EventRow
                  key={`${event.kind}:${event.id}`}
                  event={event}
                  timeZone={zone.timeZone}
                />
              ))}
            </ul>
          </section>
        ))}
      </div>
    );
  };

  return (
    <Card density="compact" role="region" aria-labelledby="historial-titulo">
      <CardHeader className="flex-nowrap items-center justify-start gap-3">
        <span
          aria-hidden="true"
          className="grid size-8 shrink-0 place-items-center rounded-xl bg-iwana-secondary-100 text-iwana-secondary-700 dark:bg-iwana-secondary-900/30 dark:text-iwana-secondary-300"
        >
          <History className="size-4" />
        </span>
        <CardTitle as="h2" id="historial-titulo">
          Historial
        </CardTitle>
      </CardHeader>
      <div className="space-y-3 p-4">
        <div role="toolbar" aria-label="Filtros del historial" className="flex flex-wrap gap-2">
          {FILTERS.map((option) => (
            <FilterChip
              key={option.key}
              pressed={filter === option.key}
              onClick={() => onFilterChange(option.key)}
            >
              {option.label}
            </FilterChip>
          ))}
        </div>
        {body()}
        {!error && zone.status === 'ready' && totalPages > 1 ? (
          <TablePager
            className="px-0 py-0 md:px-0"
            page={page}
            pageCount={totalPages}
            onPageChange={onPageChange}
            from={(page - 1) * TIMELINE_PAGE_SIZE + 1}
            to={Math.min(page * TIMELINE_PAGE_SIZE, total)}
            total={total}
            resource={RESOURCE}
            loading={loading}
            labels={{ nav: () => 'Paginación del historial' }}
          />
        ) : null}
      </div>
    </Card>
  );
}
