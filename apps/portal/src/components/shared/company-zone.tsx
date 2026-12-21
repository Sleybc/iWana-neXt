'use client';

/**
 * Única fuente de la zona horaria de la empresa para todo el portal: `GET /wfm/agenda-settings`.
 * Cada pantalla monta un solo `CompanyZoneScope` (o `CompanyZoneGate`) y sus componentes leen la
 * zona del contexto, sin pedirla otra vez. Sin zona no se pintan horas ni se guardan fechas, y
 * nunca se cae a la del navegador (riesgo 39). La Agenda la comparte desde `agenda-zone.tsx`.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { COMPANY_ZONE_READ_PERMISSIONS, isValidTimeZone } from '@iwana/shared';
import { ErrorState, PageHeader, SkeletonBlock } from '@iwana/ui';
import { usePermissions } from '@/components/access-control/permissions-context';
import { ApiError, wfmApi } from '@/lib/api-client';

export type CompanyZoneState =
  | { status: 'loading' }
  | { status: 'error'; message: string; retry: () => void; isRetrying: boolean }
  | { status: 'ready'; timeZone: string };

export const COMPANY_ZONE_ERROR_MESSAGE =
  'No pudimos cargar la hora de la empresa. Sin ella no se pueden mostrar ni guardar fechas y horas.';

export const COMPANY_ZONE_INVALID_MESSAGE =
  'La zona horaria de la empresa no es válida. Contacta a un administrador.';

/** La zona guardada de la empresa no es válida: el servidor lo avisa con `TENANT_TIMEZONE_INVALID`. */
class InvalidTimeZoneError extends Error {}

/**
 * Lee la zona de la empresa; `enabled` en `false` no pide nada (el estado queda cargando).
 * `unavailableMessage` deja que la Agenda conserve su texto propio.
 */
export function useCompanyZone(
  enabled = true,
  unavailableMessage: string = COMPANY_ZONE_ERROR_MESSAGE,
): CompanyZoneState {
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
    const message = failed === 'invalid' ? COMPANY_ZONE_INVALID_MESSAGE : unavailableMessage;
    return { status: 'error', message, retry, isRetrying };
  }
  return { status: 'loading' };
}

/** `undefined`: no hay proveedor y cada consumidor opcional pide la suya. */
const CompanyZoneContext = createContext<CompanyZoneState | undefined>(undefined);

/** Aporta una zona ya resuelta (la Agenda y las pruebas). */
export function CompanyZoneProvider({
  timeZone,
  children,
}: {
  timeZone: string;
  children: ReactNode;
}) {
  const value = useMemo<CompanyZoneState>(() => ({ status: 'ready', timeZone }), [timeZone]);
  return <CompanyZoneContext.Provider value={value}>{children}</CompanyZoneContext.Provider>;
}

/**
 * Una sola lectura de la zona para toda una pantalla: los consumidores de dentro no piden la
 * suya. `enabled` en `false` no pide nada.
 */
export function CompanyZoneScope({
  enabled = true,
  children,
}: {
  enabled?: boolean;
  children: ReactNode;
}) {
  const state = useCompanyZone(enabled);
  return <CompanyZoneContext.Provider value={state}>{children}</CompanyZoneContext.Provider>;
}

/** Estado de la zona del `CompanyZoneScope` ancestro; fuera de él es un error de montaje. */
export function useCompanyZoneState(): CompanyZoneState {
  const state = useContext(CompanyZoneContext);
  if (!state) throw new Error('useCompanyZoneState exige un CompanyZoneScope ancestro.');
  return state;
}

/** Zona de la empresa dentro de un `CompanyZoneGate` o de la Agenda; si no hay, es un error de montaje. */
export function useCompanyTimeZone(): string {
  const state = useCompanyZoneState();
  if (state.status !== 'ready') throw new Error('useCompanyTimeZone exige un CompanyZoneGate.');
  return state.timeZone;
}

/**
 * Para pantallas de solo lectura: `null` mientras carga, si falla o si la persona no puede leerla;
 * esas pantallas no pintan horas sin zona. Dentro de un proveedor usa la de este; fuera, la pide
 * solo con alguno de los permisos de `COMPANY_ZONE_READ_PERMISSIONS` y si `enabled`.
 */
export function useOptionalCompanyTimeZone(enabled = true): string | null {
  return useOptionalCompanyZone(enabled).timeZone;
}

/**
 * Igual que `useOptionalCompanyTimeZone`, pero dice si la zona todavía carga: `loading` es `true`
 * solo mientras hay una lectura en curso; con error o sin permiso es `false` y `timeZone` `null`.
 */
export function useOptionalCompanyZone(enabled = true): {
  timeZone: string | null;
  loading: boolean;
} {
  const shared = useContext(CompanyZoneContext);
  const { hasPermission } = usePermissions();
  const allowed = COMPANY_ZONE_READ_PERMISSIONS.some((key) => hasPermission(key));
  const own = useCompanyZone(enabled && allowed && shared === undefined);
  const state = shared ?? own;
  return {
    timeZone: state.status === 'ready' ? state.timeZone : null,
    loading: state.status === 'loading' && (shared !== undefined || (enabled && allowed)),
  };
}

/** Para pantallas que guardan: esqueleto al cargar y «Reintentar» si falla; nunca hora del navegador. */
export function CompanyZoneStatus({
  state,
}: {
  state: Exclude<CompanyZoneState, { status: 'ready' }>;
}) {
  if (state.status === 'error') {
    return (
      <ErrorState
        message={state.message}
        retryLabel="Reintentar"
        onRetry={state.retry}
        isRetrying={state.isRetrying}
      />
    );
  }
  return (
    <div aria-busy="true">
      <SkeletonBlock className="h-40" />
    </div>
  );
}

interface CompanyZoneGateProps {
  /** Con título conserva el encabezado de la pantalla mientras la zona carga o falla. */
  title?: string;
  actions?: ReactNode;
  children: ReactNode;
}

/**
 * Pinta `children` solo con la zona resuelta, para pantallas que guardan fechas u horas. Mientras
 * carga: esqueleto. Si falla: `ErrorState` con «Reintentar». En ambos casos, nada que guarde.
 */
export function CompanyZoneGate({ title, actions, children }: CompanyZoneGateProps) {
  const state = useCompanyZone();
  if (state.status === 'ready') {
    return <CompanyZoneProvider timeZone={state.timeZone}>{children}</CompanyZoneProvider>;
  }
  return (
    <div className="space-y-4">
      {title ? <PageHeader title={title} actions={actions} /> : null}
      <CompanyZoneStatus state={state} />
    </div>
  );
}
