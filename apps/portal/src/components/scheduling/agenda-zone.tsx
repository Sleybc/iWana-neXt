'use client';

/**
 * Única fuente de la zona de la Agenda (BZ2, riesgo 39): `GET /wfm/agenda-settings`.
 * Sin zona no hay horas ni acciones de agendar, y nunca se cae a la del navegador.
 */
import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { AccessPermissionKey, isValidTimeZone } from '@iwana/shared';
import { Clock } from 'lucide-react';
import { ErrorState, PageHeader, SkeletonBlock } from '@iwana/ui';
import { usePermissions } from '@/components/access-control/permissions-context';
import { agendaZoneLabel, zoneOffsetLabel, zonedInstantOrNull } from '@/lib/agenda-time';
import { ApiError, wfmApi } from '@/lib/api-client';

export type AgendaZoneState =
  | { status: 'loading' }
  | { status: 'error'; message: string; retry: () => void; isRetrying: boolean }
  | { status: 'ready'; timeZone: string };

export const AGENDA_ZONE_ERROR_MESSAGE =
  'No pudimos cargar la hora de la empresa. Sin ella no se pueden mostrar las horas ni agendar visitas.';

export const AGENDA_ZONE_INVALID_MESSAGE =
  'La zona horaria de la empresa no es válida. Contacta a un administrador.';

/** La zona guardada de la empresa no es válida: el servidor lo avisa con `TENANT_TIMEZONE_INVALID`. */
class InvalidTimeZoneError extends Error {}

/** Lee la zona de la empresa; `enabled` en `false` no pide nada (el estado queda cargando). */
export function useAgendaZone(enabled = true): AgendaZoneState {
  const [timeZone, setTimeZone] = useState<string | null>(null);
  const [failed, setFailed] = useState<'invalid' | 'unavailable' | null>(null);
  const [isRetrying, setIsRetrying] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!enabled) return undefined;
    let cancelled = false;
    wfmApi
      .agendaSettings()
      .then((settings) => {
        if (cancelled) return;
        if (!isValidTimeZone(settings.timezone)) throw new InvalidTimeZoneError();
        setTimeZone(settings.timezone);
        setFailed(null);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        const invalid =
          error instanceof InvalidTimeZoneError ||
          (error instanceof ApiError && error.code === 'TENANT_TIMEZONE_INVALID');
        setFailed(invalid ? 'invalid' : 'unavailable');
      })
      .finally(() => {
        if (!cancelled) setIsRetrying(false);
      });
    return () => {
      cancelled = true;
    };
  }, [attempt, enabled]);

  const retry = useCallback(() => {
    setIsRetrying(true);
    setAttempt((current) => current + 1);
  }, []);

  if (timeZone) return { status: 'ready', timeZone };
  if (failed) {
    const message = failed === 'invalid' ? AGENDA_ZONE_INVALID_MESSAGE : AGENDA_ZONE_ERROR_MESSAGE;
    return { status: 'error', message, retry, isRetrying };
  }
  return { status: 'loading' };
}

const AgendaZoneContext = createContext<string | null>(null);

/** Zona de la empresa dentro de un `AgendaZoneGate`; fuera de él es un error de montaje. */
export function useAgendaTimeZone(): string {
  const timeZone = useContext(AgendaZoneContext);
  if (!timeZone) throw new Error('useAgendaTimeZone exige un AgendaZoneGate ancestro.');
  return timeZone;
}

/** Aporta una zona ya resuelta (pruebas y pantallas que la reciben de otra fuente). */
export function AgendaZoneProvider({
  timeZone,
  children,
}: {
  timeZone: string;
  children: ReactNode;
}) {
  return <AgendaZoneContext.Provider value={timeZone}>{children}</AgendaZoneContext.Provider>;
}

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

/** Claves que dan lectura de `GET /wfm/agenda-settings`. */
const AGENDA_ZONE_READ_PERMISSIONS = [
  AccessPermissionKey.WFM_SCHEDULE_READ,
  AccessPermissionKey.WFM_VISIT_REQUESTS_READ,
] as const;

/** `undefined`: no hay proveedor y cada consumidor pide la suya. */
const OptionalAgendaZoneContext = createContext<string | null | undefined>(undefined);

function useGatedAgendaZone(enabled: boolean): string | null {
  const { hasPermission } = usePermissions();
  const allowed = AGENDA_ZONE_READ_PERMISSIONS.some((key) => hasPermission(key));
  const zone = useAgendaZone(enabled && allowed);
  return zone.status === 'ready' ? zone.timeZone : null;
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
  const timeZone = useGatedAgendaZone(enabled);
  return (
    <OptionalAgendaZoneContext.Provider value={timeZone}>
      {children}
    </OptionalAgendaZoneContext.Provider>
  );
}

/**
 * Zona para pantallas fuera de Programación (CRM): `null` mientras carga, si falla o si la
 * persona no puede leerla. Esas pantallas no pintan horas sin zona; nunca usan la del navegador.
 * Solo la pide con `wfm.schedule.read` o `wfm.visit_requests.read` y si `enabled`; dentro de un
 * `OptionalAgendaZoneProvider` usa la del proveedor.
 */
export function useOptionalAgendaTimeZone(enabled = true): string | null {
  const shared = useContext(OptionalAgendaZoneContext);
  const own = useGatedAgendaZone(enabled && shared === undefined);
  return shared === undefined ? own : shared;
}
