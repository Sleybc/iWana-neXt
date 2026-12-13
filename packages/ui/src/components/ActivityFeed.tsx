'use client';

import * as React from 'react';
import { Alert, AlertDescription, AlertTitle } from './Alert';
import {
  ActivityEventRow,
  ActivityEventRowSkeleton,
  type ActivityEventRowProps,
} from './ActivityEventRow';
import { Button } from './Button';
import { EmptyState } from './EmptyState';
import { LifecycleTimeline } from './LifecycleTimeline';
import { cn } from '../lib/utils';

/**
 * Historial de actividad agrupado por día (contrato DS 2026-12-08 §3.26 «Historial de actividad»,
 * v2.34): cuerpo y pie de la `Card padding="none"` de la pantalla (los filtros, si los hay, son de la
 * pantalla). Presentacional: la app pide cada tramo por cursor, arma las filas con su mapa acción →
 * icono y tono, agrupa por día (la fecha y su zona son de la empresa) y pasa los días ya
 * acumulados; un día que continúa en el tramo siguiente es el mismo grupo, no se repite su
 * encabezado. Sin total exacto, sin «página N de M» y sin desplazamiento infinito.
 */
export interface ActivityFeedEvent extends ActivityEventRowProps {
  id: string;
}

export interface ActivityFeedDay {
  /** `AAAA-MM-DD`; también es el `datetime` del encabezado. */
  key: string;
  /** «Hoy», «Ayer»; los demás días no lo llevan. */
  relativeLabel?: string | undefined;
  /** «miércoles 9 de diciembre» (con el año si el evento es de otro año). */
  dateLabel: string;
  /** Del más reciente al más antiguo. */
  events: readonly ActivityFeedEvent[];
}

export interface ActivityFeedProps {
  /** Del día más reciente al más antiguo. */
  days: readonly ActivityFeedDay[];
  /** `error` es el de la primera carga; el de «Ver más» es `loadMoreFailed`. */
  status: 'loading' | 'ready' | 'error';
  onRetry: () => void;
  /** Hay un tramo siguiente (cursor): ofrece «Ver más». */
  hasMore: boolean;
  loadingMore: boolean;
  /** El último «Ver más» falló: aviso con «Reintentar» que conserva lo cargado. */
  loadMoreFailed: boolean;
  onLoadMore: () => void;
  linkComponent?: React.ElementType;
  className?: string | undefined;
}

const SKELETON_ROWS = 5;

function eventsLabel(count: number): string {
  return count === 1 ? '1 evento' : `${count} eventos`;
}

function ActivityFeed({
  days,
  status,
  onRetry,
  hasMore,
  loadingMore,
  loadMoreFailed,
  onLoadMore,
  linkComponent,
  className,
}: ActivityFeedProps) {
  const rootRef = React.useRef<HTMLDivElement>(null);
  const loadMoreRef = React.useRef<HTMLButtonElement>(null);
  const headingPrefix = React.useId();
  const total = days.reduce((sum, day) => sum + day.events.length, 0);

  // Lo que ve quien escucha: la carga, o cuántos eventos trajo «Ver más».
  const [announcement, setAnnouncement] = React.useState('');
  // Cuántos eventos había cuando empezó «Ver más»; null mientras no hay una carga en curso.
  const totalAtStart = React.useRef<number | null>(null);

  React.useEffect(() => {
    if (loadingMore) {
      totalAtStart.current ??= total;
      return;
    }
    const start = totalAtStart.current;
    if (start === null) return;
    totalAtStart.current = null;
    const added = total - start;
    if (added > 0) {
      setAnnouncement(`${added === 1 ? '1 evento más' : `${added} eventos más`}.`);
      // El foco va al primer evento nuevo: su enlace si lo tiene, si no la fila (§3.26).
      const row = rootRef.current?.querySelectorAll<HTMLElement>('ol > li[tabindex="-1"]')[start];
      (row?.querySelector<HTMLElement>('a[href]') ?? row)?.focus();
    } else {
      setAnnouncement('');
      loadMoreRef.current?.focus();
    }
  }, [total, loadingMore]);

  const liveText = status === 'loading' ? 'Cargando actividad…' : announcement;

  return (
    <div
      ref={rootRef}
      aria-busy={status === 'loading' || undefined}
      className={cn('flex flex-col', className)}
    >
      <p role="status" aria-atomic="true" className="sr-only">
        {liveText}
      </p>

      {status === 'loading' ? (
        <ol aria-hidden="true" className="p-4 md:p-5">
          {Array.from({ length: SKELETON_ROWS }, (_, index) => (
            <ActivityEventRowSkeleton key={index} />
          ))}
        </ol>
      ) : status === 'error' ? (
        <div className="p-4 md:p-5">
          <Alert variant="error">
            <AlertTitle>No pudimos cargar el historial</AlertTitle>
            <AlertDescription>
              Revisa tu conexión e inténtalo de nuevo. Si el problema continúa, avisa a soporte.
            </AlertDescription>
            <Button type="button" variant="secondary" size="sm" className="mt-3" onClick={onRetry}>
              Reintentar
            </Button>
          </Alert>
        </div>
      ) : total === 0 ? (
        <EmptyState
          variant="block"
          title="Aún no hay actividad"
          message="Cuando tu equipo cree, cambie o elimine datos, aparecerá aquí."
        />
      ) : (
        <>
          <div className="flex flex-col gap-6 p-4 md:p-5">
            {days.map((day) => {
              const headingId = `${headingPrefix}-${day.key}`;
              return (
                <section key={day.key} aria-labelledby={headingId}>
                  <h2
                    id={headingId}
                    className="mb-2 text-sm font-semibold text-iwana-primary dark:text-white/90"
                  >
                    {day.relativeLabel ? <>{day.relativeLabel} · </> : null}
                    <time
                      dateTime={day.key}
                      className={cn(
                        day.relativeLabel &&
                          'font-normal text-iwana-neutral-700 dark:text-iwana-neutral-400',
                      )}
                    >
                      {day.dateLabel}
                    </time>
                  </h2>
                  <LifecycleTimeline aria-label={`Eventos del ${day.dateLabel}`}>
                    {day.events.map(({ id, ...row }) => (
                      <ActivityEventRow
                        key={id}
                        {...row}
                        {...(linkComponent ? { linkComponent } : {})}
                      />
                    ))}
                  </LifecycleTimeline>
                </section>
              );
            })}
          </div>

          <div className="flex flex-col items-start gap-3 border-t border-line-subtle px-4 py-4 md:px-5">
            <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
              Mostrando {eventsLabel(total)}.{hasMore ? '' : ' No hay eventos anteriores.'}
            </p>
            <div role="alert" aria-atomic="true" className="w-full empty:hidden">
              {loadMoreFailed ? (
                <Alert variant="error" live="off">
                  <AlertTitle>No pudimos cargar más eventos</AlertTitle>
                  <AlertDescription>
                    Los eventos que ya ves siguen aquí. Inténtalo de nuevo en unos segundos.
                  </AlertDescription>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    className="mt-3"
                    onClick={() => {
                      loadMoreRef.current?.focus();
                      onLoadMore();
                    }}
                  >
                    Reintentar
                  </Button>
                </Alert>
              ) : null}
            </div>
            {hasMore ? (
              <Button
                ref={loadMoreRef}
                type="button"
                variant="secondary"
                size="md"
                loading={loadingMore}
                aria-label={loadingMore ? 'Cargando más eventos…' : 'Ver más eventos'}
                onClick={onLoadMore}
              >
                {loadingMore ? 'Cargando más eventos…' : 'Ver más'}
              </Button>
            ) : null}
          </div>
        </>
      )}
    </div>
  );
}

export { ActivityFeed };
