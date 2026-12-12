'use client';

import * as React from 'react';
import { ChartColumn, CircleAlert } from 'lucide-react';
import { cn } from '../lib/utils';
import { DeltaBadge, type DeltaData } from '../lib/delta';
import { SkeletonBlock } from '../skeleton';
import { Button } from './Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './Card';
import {
  Chart,
  ChartLegend,
  ChartSkeleton,
  ChartViewToggle,
  isChartDataEmpty,
  type ChartProps,
} from './Chart';
import { SegmentedControl, type SegmentedControlOption } from './SegmentedControl';

/**
 * Tarjeta de gráfica (contrato DS 2026-12-08 §3.3 «ChartCard», v2.1, y §3.33 / gráficas §2.6 para
 * `variant="module"`). Marco sobre `Card`: cabecera con título fijo (`h2` que nombra la tarjeta),
 * descripción y selectores; cifra, variación y frase (solo `default`); leyenda y conmutador de
 * `Chart`; recuadro de alto fijo igual en datos, carga, vacío y error. NO importa Recharts: el
 * plot lo inyecta la app en `chart.Plot` (ADR-112).
 */
export interface ChartCardSelector {
  /** Nombre accesible del grupo: «Serie de la gráfica», «Periodo de la gráfica». */
  label: string;
  options: readonly SegmentedControlOption[];
  value: string;
  onValueChange: (value: string) => void;
}

export interface ChartCardFigure {
  /** Cambia con la serie: «Altas en el periodo». */
  label: React.ReactNode;
  /** Suma de la serie principal, ya formateada. En vacío es «0» o «$ 0»; en carga y error no se usa. */
  value: React.ReactNode;
  /** El `Badge` de variación de §3.5bis; se omite sin información. */
  delta?: DeltaData | undefined;
  /** «Frente al mismo tramo de noviembre». */
  comparison?: React.ReactNode;
}

interface ChartCardBase<K extends string> {
  /** Título fijo; lo que sigue a la selección es la descripción y la etiqueta de la cifra. */
  title: string;
  /** «{qué} {unidad} · {periodo}». */
  description?: React.ReactNode;
  /** Todas las props de `Chart` (incluido `status` y `Plot`); `onRetry` va aparte y es obligatorio. */
  chart: Omit<ChartProps<K>, 'liveRegion' | 'onRetry' | 'height'> & { height?: number };
  /** Obligatorio (§3.3): el error de la tarjeta siempre ofrece «Reintentar». */
  onRetry: () => void;
  className?: string | undefined;
}

export type ChartCardProps<K extends string> = ChartCardBase<K> &
  (
    | {
        variant?: 'default';
        seriesSelector?: ChartCardSelector | undefined;
        periodSelector?: ChartCardSelector | undefined;
        figure?: ChartCardFigure | undefined;
        /** Anuncio de la región viva de la tarjeta, siempre en el árbol: cambio de serie, de periodo y de estado. */
        liveMessage?: string | undefined;
      }
    | {
        /** Sin cifra, variación ni selectores; sin región viva propia (§2.6). */
        variant: 'module';
        seriesSelector?: never;
        periodSelector?: never;
        figure?: never;
        liveMessage?: never;
      }
  );

/** Alto del recuadro en px; `Chart` y su plot lo reciben en píxeles, así que no sigue los tres breakpoints de §3.3. */
const CHART_CARD_HEIGHT = 256;

const mutedClassName = 'text-iwana-neutral-700 dark:text-iwana-neutral-400';

function Selector({ selector }: { selector: ChartCardSelector | undefined }) {
  if (!selector || selector.options.length < 2) return null;
  return (
    <SegmentedControl
      shape="pill"
      size="sm"
      aria-label={selector.label}
      options={selector.options}
      value={selector.value}
      onValueChange={selector.onValueChange}
    />
  );
}

export function ChartCard<K extends string>(props: ChartCardProps<K>) {
  const { title, description, chart, onRetry, className } = props;
  const isModule = props.variant === 'module';
  const titleId = React.useId();
  const bodyId = React.useId();
  const frameRef = React.useRef<HTMLDivElement>(null);

  const height = chart.height ?? CHART_CARD_HEIGHT;
  const status =
    (chart.status ?? 'ready') === 'ready' && isChartDataEmpty(chart.data, chart.series)
      ? 'empty'
      : (chart.status ?? 'ready');
  const ready = status === 'ready';

  const figure = props.variant === 'module' ? undefined : props.figure;
  const hint = isModule ? 'Prueba con otro periodo.' : 'Prueba con otro periodo o con otra serie.';

  const stateFrame = (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <ChartLegend
          kind={chart.kind}
          series={chart.series}
          pending
          formatValue={chart.formatValue}
        />
        <ChartViewToggle view="chart" controls={bodyId} onToggle={() => undefined} disabled />
      </div>
      <div
        id={bodyId}
        ref={frameRef}
        tabIndex={-1}
        aria-busy={status === 'loading' || undefined}
        style={{ height }}
        className="focus-visible:outline-none"
      >
        {status === 'loading' ? <ChartSkeleton kind={chart.kind} /> : null}
        {status === 'empty' ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-line px-4 text-center">
            <ChartColumn
              className="size-6 text-iwana-neutral-600 dark:text-iwana-neutral-400"
              aria-hidden="true"
            />
            <p className="text-sm font-semibold text-iwana-primary dark:text-white/90">
              {chart.emptyLabel ?? 'Sin movimiento en el periodo'}
            </p>
            <p className={cn('text-sm', mutedClassName)}>{hint}</p>
            {chart.emptyAction}
          </div>
        ) : null}
        {status === 'error' ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 px-4 text-center">
            <CircleAlert className="size-6 text-error-600 dark:text-error-500" aria-hidden="true" />
            <p className="text-sm font-semibold text-iwana-primary dark:text-white/90">
              No se pudo cargar la gráfica
            </p>
            <p className={cn('text-sm', mutedClassName)}>
              Revisa la conexión e inténtalo de nuevo.
            </p>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                onRetry();
                // El botón desaparece al pedir de nuevo: el foco pasa al recuadro (§3.3 «error»).
                frameRef.current?.focus();
              }}
            >
              Reintentar
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );

  return (
    <Card
      role="region"
      aria-labelledby={titleId}
      className={cn('flex min-w-0 flex-col', className)}
    >
      <CardHeader className="flex-wrap">
        <div className="min-w-0">
          <CardTitle as="h2" id={titleId}>
            {title}
          </CardTitle>
          {description ? <CardDescription>{description}</CardDescription> : null}
        </div>
        {props.variant === 'module' ? null : (
          <div className="flex flex-wrap items-center gap-2">
            <Selector selector={props.seriesSelector} />
            <Selector selector={props.periodSelector} />
          </div>
        )}
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-4">
        {figure ? (
          <div>
            <p className="text-sm font-medium text-iwana-neutral-800 dark:text-iwana-neutral-300">
              {figure.label}
            </p>
            <div className="mt-1 flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1">
              {status === 'loading' ? (
                <>
                  <SkeletonBlock className="h-8 w-28 rounded-lg" />
                  <span className="sr-only">Cargando</span>
                </>
              ) : (
                <>
                  <span className="font-sans text-3xl font-bold tabular-nums text-iwana-primary dark:text-white">
                    {status === 'error' ? '—' : figure.value}
                  </span>
                  {ready && figure.delta ? <DeltaBadge delta={figure.delta} /> : null}
                  {status === 'ready' && figure.comparison ? (
                    <span className={cn('text-xs', mutedClassName)}>{figure.comparison}</span>
                  ) : status === 'empty' ? (
                    <span className={cn('text-xs', mutedClassName)}>
                      Sin movimiento en el periodo
                    </span>
                  ) : status === 'error' ? (
                    <span className={cn('text-xs', mutedClassName)}>No se pudo cargar</span>
                  ) : null}
                </>
              )}
            </div>
          </div>
        ) : null}

        {ready ? (
          <Chart {...({ ...chart, height, liveRegion: false, onRetry } as ChartProps<K>)} />
        ) : (
          stateFrame
        )}

        {props.variant === 'module' ? null : (
          <p className="sr-only" aria-live="polite" aria-atomic="true">
            {props.liveMessage}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
