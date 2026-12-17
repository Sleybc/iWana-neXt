'use client';

import { useEffect, useRef, useState } from 'react';
import { addCivilDays, WfmWorkType } from '@iwana/shared';
import { ApiError, wfmApi, type WfmOperatingWindowResult } from '@/lib/api-client';
import { civilWeekday, startOfCivilMonth } from '@/lib/agenda-time';

interface UseOperatingWindowInput {
  workType?: WfmWorkType | null | undefined;
  dateLocal?: string | null | undefined;
  organizationSiteId?: string | null | undefined;
  technicianId?: string | null | undefined;
  enabled?: boolean | undefined;
  /**
   * Resuelve la ventana para cualquier tipo de visita (aviso «Revisa el horario» de reagendar).
   * `POST /wfm/operating-window/resolve` no recibe el tipo: responde igual para todos.
   */
  anyWorkType?: boolean | undefined;
}

function mapError(error: unknown): string {
  if (error instanceof ApiError) {
    return error.message;
  }

  if (error instanceof Error && error.message) {
    return error.message;
  }

  return 'No fue posible resolver la ventana operativa.';
}

export function getOperatingWindowMessage(window: WfmOperatingWindowResult | null): string | null {
  if (!window) {
    return null;
  }

  if (window.status === 'OPEN' && window.startTime && window.endTime) {
    return `Ventana operativa vigente: ${window.startTime} a ${window.endTime}.`;
  }

  return (
    window.reason ??
    {
      HOLIDAY_BLACKOUT: 'La fecha seleccionada está cerrada por festivo o cierre especial.',
      SITE_HOURS: 'La sede operativa está cerrada para la fecha seleccionada.',
      COMPANY_HOURS: 'La empresa está cerrada para la fecha seleccionada.',
      MISSING_CONFIGURATION:
        'No existe una configuración operativa vigente para la fecha seleccionada.',
    }[window.source]
  );
}

export function useOperatingWindow({
  workType,
  dateLocal,
  organizationSiteId,
  technicianId,
  enabled = true,
  anyWorkType = false,
}: UseOperatingWindowInput) {
  const [operatingWindow, setOperatingWindow] = useState<WfmOperatingWindowResult | null>(null);
  const [isLoadingOperatingWindow, setIsLoadingOperatingWindow] = useState(false);
  const [operatingWindowError, setOperatingWindowError] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled || (!anyWorkType && workType !== WfmWorkType.INSTALLATION) || !dateLocal) {
      setOperatingWindow(null);
      setOperatingWindowError(null);
      setIsLoadingOperatingWindow(false);
      return;
    }

    let cancelled = false;
    setIsLoadingOperatingWindow(true);
    setOperatingWindowError(null);

    void wfmApi.operatingWindow
      .resolve({
        dateLocal,
        organizationSiteId: organizationSiteId ?? undefined,
        technicianId: technicianId ?? undefined,
      })
      .then((result) => {
        if (!cancelled) {
          setOperatingWindow(result);
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setOperatingWindow(null);
          setOperatingWindowError(mapError(error));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoadingOperatingWindow(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [anyWorkType, dateLocal, enabled, organizationSiteId, technicianId, workType]);

  return {
    operatingWindow,
    isLoadingOperatingWindow,
    operatingWindowError,
  };
}

export function useDailyDisplayOperatingWindow({
  dateLocal,
  organizationSiteId,
  enabled = true,
}: {
  dateLocal?: string | null;
  organizationSiteId?: string | null;
  enabled?: boolean;
}) {
  const [operatingWindow, setOperatingWindow] = useState<WfmOperatingWindowResult | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled || !dateLocal) {
      setOperatingWindow(null);
      setError(null);
      setIsLoading(false);
      return;
    }

    let cancelled = false;
    setIsLoading(true);
    setError(null);

    void wfmApi.operatingWindow
      .resolve({
        dateLocal,
        organizationSiteId: organizationSiteId ?? undefined,
      })
      .then((result) => {
        if (!cancelled) {
          setOperatingWindow(result);
        }
      })
      .catch((resolveError: unknown) => {
        if (!cancelled) {
          setOperatingWindow(null);
          setError(mapError(resolveError));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [dateLocal, enabled, organizationSiteId]);

  return {
    operatingWindow,
    isLoadingOperatingWindow: isLoading,
    operatingWindowError: error,
  };
}

/**
 * Ventana operativa de cada fecha visible (Semana): la de la empresa cambia con el día de la semana y
 * con los festivos, y el servidor solo la resuelve por fecha. Cada fecha se pide una vez por sede y
 * queda en memoria: refrescar o volver a la semana no repite la consulta. Una fecha que no se pudo
 * resolver queda sin ventana (sin trama ni festivo), no inventa un horario.
 */
export function useOperatingWindowsByDate({
  dates,
  organizationSiteId,
  enabled = true,
}: {
  dates: readonly string[];
  organizationSiteId?: string | null;
  enabled?: boolean;
}): Readonly<Record<string, WfmOperatingWindowResult>> {
  const cache = useRef(new Map<string, WfmOperatingWindowResult>());
  const [windows, setWindows] = useState<Readonly<Record<string, WfmOperatingWindowResult>>>({});
  const datesKey = dates.join(',');

  useEffect(() => {
    if (!enabled || datesKey === '') {
      setWindows({});
      return;
    }
    let cancelled = false;
    const keyOf = (date: string) => `${organizationSiteId ?? ''}|${date}`;
    const snapshot = () =>
      Object.fromEntries(
        datesKey.split(',').flatMap((date) => {
          const found = cache.current.get(keyOf(date));
          return found ? [[date, found] as const] : [];
        }),
      );
    setWindows(snapshot());

    const missing = datesKey.split(',').filter((date) => !cache.current.has(keyOf(date)));
    void Promise.all(
      missing.map((dateLocal) =>
        wfmApi.operatingWindow
          .resolve({ dateLocal, organizationSiteId: organizationSiteId ?? undefined })
          .then((result) => {
            cache.current.set(keyOf(dateLocal), result);
          })
          .catch(() => undefined),
      ),
    ).then(() => {
      if (!cancelled) setWindows(snapshot());
    });

    return () => {
      cancelled = true;
    };
  }, [datesKey, enabled, organizationSiteId]);

  return windows;
}

/** Fecha → nombre del cierre o festivo de la empresa. */
export type CalendarClosures = Readonly<Record<string, string>>;

const NO_CLOSURES: CalendarClosures = {};
const MONTH_GRID_CELLS = 42;

/**
 * Rango de cierres que necesita lo que se pinta: en Mes, las 42 celdas de la rejilla (lunes primero,
 * con días de otros meses); en Día, Semana y la lista del celular, los días visibles.
 */
export function calendarClosuresRange(
  view: 'day' | 'week' | 'month',
  dayKeys: readonly string[],
): { from: string; to: string } | null {
  const first = dayKeys[0];
  const last = dayKeys[dayKeys.length - 1];
  if (!first || !last) return null;
  if (view === 'month') {
    const start = startOfCivilMonth(first);
    const from = addCivilDays(start, -((civilWeekday(start) + 6) % 7));
    return { from, to: addCivilDays(from, MONTH_GRID_CELLS - 1) };
  }
  // Sin recorte: el rango solo sale de `buildSchedulingRangeForView` (1, 7 o un mes ≤ 31 días; la URL
  // no admite `toDate`), siempre dentro del tope del servidor.
  return { from: first, to: last };
}

/**
 * Cierres y festivos de la empresa en el rango visible: una lectura por rango (no por día), con
 * `wfm.schedule.read`. Una respuesta de otro rango o sede, o ya superada, nunca se pinta. Si falla,
 * `failed` lo avisa: la agenda no aparenta que no hay festivos.
 */
export function useCalendarClosures({
  range,
  organizationSiteId,
  enabled = true,
  refreshKey = 0,
}: {
  range: { from: string; to: string } | null;
  organizationSiteId?: string | null;
  enabled?: boolean;
  /** Cambia con «Actualizar»: vuelve a leer los cierres. */
  refreshKey?: number;
}): { closures: CalendarClosures; failed: boolean } {
  const [result, setResult] = useState<{
    scope: string;
    closures: CalendarClosures;
    failed: boolean;
  } | null>(null);
  const from = range?.from;
  const to = range?.to;
  const scope = `${from}|${to}|${organizationSiteId ?? ''}`;

  useEffect(() => {
    if (!enabled || !from || !to) {
      setResult(null);
      return;
    }
    let cancelled = false;
    void wfmApi.calendarClosures
      .list({ from, to, organizationSiteId: organizationSiteId ?? undefined })
      .then((response) => {
        if (cancelled) return;
        setResult({
          scope,
          closures: Object.fromEntries(
            response.data.map((closure) => [closure.date, closure.name]),
          ),
          failed: false,
        });
      })
      .catch(() => {
        if (!cancelled) setResult({ scope, closures: NO_CLOSURES, failed: true });
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, from, to, organizationSiteId, refreshKey, scope]);

  const current = result?.scope === scope ? result : null;
  return { closures: current?.closures ?? NO_CLOSURES, failed: current?.failed ?? false };
}
