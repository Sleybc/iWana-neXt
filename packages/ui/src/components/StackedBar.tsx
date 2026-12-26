import * as React from 'react';
import { formatInt } from '../lib/format-int';
import { cn } from '../lib/utils';
import { toneFillVariants, type FillEmphasis, type Tone } from './Tone';

/**
 * Barra apilada (U-3, contrato DS 2026-11-21 §5.4). Segmentos contiguos se separan por forma
 * (`gap-0.5`), no solo por color (contrato 2026-12-08 §3.5bis).
 *
 * Cada tramo se pinta con un tono de estado (`tone`) o, si es una categoría ordenada (antigüedad,
 * prioridad), con una serie del contrato de gráficas (`series`, §3.33 «Regla de color de las franjas,
 * v2.35 E6»): son excluyentes por tipo. `chart-2` es del avance y no es una serie de esta barra;
 * `chart-1` y `chart-4` no deben quedar contiguos (1,45:1 en oscuro).
 *
 * Tercera forma (v2.53, §3.5bis «Barra por etapa en una celda»): `ramp` 1 a 4, una rampa de cuatro
 * etapas ordenadas de `iwana-primary` con su texto de contraste fijo; con `showValue` el tramo muestra
 * su cifra si mide al menos 18 px (consulta de contenedor del propio tramo, sin medir en JS). Es
 * excluyente con `tone` y `series`.
 *
 * `size="kpi"` (v2.61, §3.33 «Tarjeta de indicador») es la franja de 6 px de `MetricCard size="kpi"`:
 * sin leyenda, el nombre accesible dice todos los tramos (también en 0), pista solo si todo es 0 y
 * elementos de frase, para caber en el enlace o el botón de la tarjeta.
 */
export type StackedBarRamp = 1 | 2 | 3 | 4;
/** `chart-1-alt` (v2.58) y `chart-4-strong` (v2.59): solo relleno de barra; no son tokens nuevos. */
export type StackedBarSeries = 'chart-1' | 'chart-1-alt' | 'chart-3' | 'chart-4' | 'chart-4-strong';

interface StackedBarSegmentBase {
  key: string;
  label: string;
  value: number;
  /**
   * Con valor 0, no se omite: se pinta como espaciador de 4 px (más el separador), oculto a la
   * accesibilidad y con el color del riel; no cuenta en el nombre ni en la suma. Lo activa la
   * pantalla cuando al quitar los ceros quedarían contiguos tramos que no se distinguen (§3.33).
   */
  spacer?: boolean | undefined;
}

export type StackedBarSegment =
  | (StackedBarSegmentBase & {
      tone: Tone;
      /** Intensidad para escalas ordinales (contrato DS v1.1 §5.5). */
      emphasis?: FillEmphasis | undefined;
      series?: never;
      ramp?: never;
    })
  | (StackedBarSegmentBase & {
      series: StackedBarSeries;
      tone?: never;
      emphasis?: never;
      ramp?: never;
    })
  | (StackedBarSegmentBase & {
      ramp: StackedBarRamp;
      tone?: never;
      emphasis?: never;
      series?: never;
    });

export const stackedBarSeriesClassName: Record<StackedBarSeries, string> = {
  'chart-1': 'bg-(--chart-1)',
  'chart-1-alt': 'bg-iwana-primary-600 dark:bg-iwana-primary-200',
  'chart-3': 'bg-(--chart-3)',
  'chart-4': 'bg-(--chart-4)',
  'chart-4-strong': 'bg-iwana-neutral-700 dark:bg-iwana-neutral-600',
};

// Relleno y texto por etapa, claro / oscuro (§3.5bis): el par de cada una pasa 4,5:1 (6,97 a 17,32).
const rampClassName: Record<StackedBarRamp, string> = {
  1: 'bg-iwana-primary text-white dark:bg-iwana-primary-200 dark:text-iwana-primary',
  2: 'bg-iwana-primary-600 text-white dark:bg-iwana-primary-300 dark:text-iwana-primary',
  3: 'bg-iwana-primary-200 text-iwana-primary dark:bg-iwana-primary-600 dark:text-white',
  4: 'bg-iwana-primary-300 text-iwana-primary dark:bg-iwana-primary-500 dark:text-white',
};

const fillClassName = (segment: StackedBarSegment): string => {
  if (segment.series !== undefined) return stackedBarSeriesClassName[segment.series];
  if (segment.ramp !== undefined) return rampClassName[segment.ramp];
  return toneFillVariants({ tone: segment.tone, emphasis: segment.emphasis });
};

export interface StackedBarProps {
  segments: readonly StackedBarSegment[];
  ariaLabel: string;
  formatValue?: ((value: number) => string) | undefined;
  size?: 'sm' | 'md' | 'kpi' | undefined;
  /**
   * Leyenda bajo la franja (v2.35, E6): una muestra por tramo con su nombre y su valor
   * (`formatValue`) en `font-mono tabular-nums`. El nombre accesible de la franja sigue resumiendo
   * los tramos; la leyenda repite lo que ya dice (no lo sustituye). No se admite con `size="kpi"`.
   */
  legend?: boolean | undefined;
  /** La cifra del tramo dentro de él, solo si mide al menos 18 px (v2.53). La barra crece a `h-4`. */
  showValue?: boolean | undefined;
  className?: string | undefined;
}

export function StackedBar({
  segments,
  ariaLabel,
  formatValue,
  size = 'md',
  legend = false,
  showValue = false,
  className,
}: StackedBarProps) {
  const isKpi = size === 'kpi';
  const visible = segments.filter((segment) => segment.value > 0);
  const painted = segments.filter((segment) => segment.value > 0 || segment.spacer);
  const total = visible.reduce((sum, segment) => sum + segment.value, 0);
  if (total <= 0 && !isKpi) return null;

  const format = formatValue ?? formatInt;
  const named = isKpi ? segments : visible;
  const name = `${ariaLabel}: ${named.map((s) => `${s.label} ${format(s.value)}`).join(', ')}`;
  const Track = isKpi ? 'span' : 'div';

  const bar = (
    <Track
      role="img"
      aria-label={name}
      className={cn(
        'flex w-full gap-0.5 overflow-hidden rounded-full',
        // En `kpi` la pista se ve solo con todo en 0; `neutral-100` / `surface-3` no se distinguiría.
        !isKpi
          ? 'bg-iwana-neutral-100 dark:bg-dark-surface-3'
          : total <= 0 && 'bg-iwana-neutral-300 dark:bg-dark-border-2',
        isKpi ? 'h-1.5' : showValue ? 'h-4' : size === 'sm' ? 'h-2' : 'h-2.5',
        legend ? undefined : className,
      )}
    >
      {(isKpi ? visible : painted).map((segment) =>
        segment.value > 0 ? (
          <span
            key={segment.key}
            data-tone={segment.tone}
            data-series={segment.series}
            className={cn(
              'h-full',
              fillClassName(segment),
              showValue &&
                '@container flex items-center justify-center overflow-hidden text-[10px] leading-none font-semibold tabular-nums',
            )}
            style={{ width: `${(segment.value / total) * 100}%` }}
          >
            {showValue ? (
              <span className="hidden @[18px]:inline">{format(segment.value)}</span>
            ) : null}
          </span>
        ) : (
          <span
            key={segment.key}
            data-spacer=""
            aria-hidden="true"
            className="h-full w-1 shrink-0 bg-line-control"
          />
        ),
      )}
    </Track>
  );
  if (!legend) return bar;

  return (
    <div className={cn('flex w-full flex-col gap-3', className)}>
      {bar}
      <dl className="grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] gap-x-4 gap-y-1 text-xs">
        {painted.map((segment) => (
          <div key={segment.key} className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className={cn('size-2 shrink-0 rounded-sm', fillClassName(segment))}
            />
            <dt
              title={segment.label}
              className="min-w-0 flex-1 wrap-break-word text-iwana-neutral-800 dark:text-iwana-neutral-300"
            >
              {segment.label}
            </dt>
            <dd className="font-mono tabular-nums text-iwana-primary dark:text-white/90">
              {format(segment.value)}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
