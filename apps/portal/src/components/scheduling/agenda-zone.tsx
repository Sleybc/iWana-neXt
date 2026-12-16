'use client';

/**
 * Zona de la Agenda (BZ2, riesgo 39): la lectura vive en `@/components/shared/company-zone`, que
 * comparten Tareas, OT, Comercial y Ajustes; aquí quedan el texto propio de la Agenda, su
 * `AgendaZoneGate` y el rótulo «Hora de {ciudad}». Sin zona no hay horas ni acciones de agendar,
 * y nunca se cae a la del navegador.
 */
import type { ReactNode } from 'react';
import { Clock } from 'lucide-react';
import { COMPANY_ZONE_READ_PERMISSIONS } from '@iwana/shared';
import { ErrorState, PageHeader, SkeletonBlock } from '@iwana/ui';
import { usePermissions } from '@/components/access-control/permissions-context';
import {
  COMPANY_ZONE_INVALID_MESSAGE,
  CompanyZoneProvider,
  CompanyZoneScope,
  useCompanyTimeZone,
  useCompanyZone,
  useOptionalCompanyTimeZone,
} from '@/components/shared/company-zone';
import type { CompanyZoneState } from '@/components/shared/company-zone';
import { agendaZoneLabel, zoneOffsetLabel, zonedInstantOrNull } from '@/lib/agenda-time';

export type AgendaZoneState = CompanyZoneState;

export const AGENDA_ZONE_ERROR_MESSAGE =
  'No pudimos cargar la hora de la empresa. Sin ella no se pueden mostrar las horas ni agendar visitas.';

export const AGENDA_ZONE_INVALID_MESSAGE = COMPANY_ZONE_INVALID_MESSAGE;

/** Lee la zona de la empresa; `enabled` en `false` no pide nada (el estado queda cargando). */
export function useAgendaZone(enabled = true): AgendaZoneState {
  return useCompanyZone(enabled, AGENDA_ZONE_ERROR_MESSAGE);
}

/** Zona de la empresa dentro de un `AgendaZoneGate`; fuera de él es un error de montaje. */
export const useAgendaTimeZone = useCompanyTimeZone;

/** Aporta una zona ya resuelta (pruebas y pantallas que la reciben de otra fuente). */
export const AgendaZoneProvider = CompanyZoneProvider;

interface AgendaZoneGateProps {
  /** Encabezado que se conserva mientras la zona carga o falla (sin rango, conteo ni rótulo). */
  title: string;
  actions?: ReactNode;
  children: ReactNode;
}

/**
 * Pinta `children` solo con la zona resuelta. Mientras carga: esqueleto. Si falla: `ErrorState`
 * con «Reintentar». En ambos casos, ninguna hora, conteo ni acción de agendar.
 */
export function AgendaZoneGate({ title, actions, children }: AgendaZoneGateProps) {
  const zone = useAgendaZone();
  if (zone.status === 'ready') {
    return <AgendaZoneProvider timeZone={zone.timeZone}>{children}</AgendaZoneProvider>;
  }
  return (
    <div className="space-y-4">
      <PageHeader title={title} actions={actions} />
      {zone.status === 'error' ? (
        <ErrorState
          message={zone.message}
          retryLabel="Reintentar"
          onRetry={zone.retry}
          isRetrying={zone.isRetrying}
        />
      ) : (
        <div aria-busy="true">
          <SkeletonBlock className="h-130" />
        </div>
      )}
    </div>
  );
}

/**
 * Rótulo «Hora de {ciudad}» del subtítulo de la Agenda (v2.43). El desfase del `title` es el del
 * día que se ve (`day`, `YYYY-MM-DD`) y no afirma horario de verano.
 */
export function AgendaZoneLabel({ day }: { day?: string }) {
  const timeZone = useAgendaTimeZone();
  const instant = (day ? zonedInstantOrNull(day, '12:00', timeZone) : null) ?? new Date();
  return (
    <span
      // En línea (no flex) para compartir la línea base del subtítulo; el icono baja 0,125em (CA 19).
      className="font-semibold"
      title={`Zona horaria de la empresa: ${zoneOffsetLabel(timeZone, instant)}`}
    >
      <Clock className="mr-1 inline-block size-3.5 align-[-0.125em]" aria-hidden="true" />
      {agendaZoneLabel(timeZone)}
    </span>
  );
}

/**
 * Una sola lectura de la zona para toda una pantalla fuera de Programación (CRM): los
 * consumidores de `useOptionalAgendaTimeZone` dentro de ella no piden la suya. Sin permiso o con
 * `enabled` en `false` no pide nada.
 */
export function OptionalAgendaZoneProvider({
  enabled,
  children,
}: {
  enabled: boolean;
  children: ReactNode;
}) {
  const { hasPermission } = usePermissions();
  const allowed = COMPANY_ZONE_READ_PERMISSIONS.some((key) => hasPermission(key));
  return <CompanyZoneScope enabled={enabled && allowed}>{children}</CompanyZoneScope>;
}

/**
 * Zona para pantallas fuera de Programación (CRM): `null` mientras carga, si falla o si la
 * persona no puede leerla. Esas pantallas no pintan horas sin zona; nunca usan la del navegador.
 */
export const useOptionalAgendaTimeZone = useOptionalCompanyTimeZone;
