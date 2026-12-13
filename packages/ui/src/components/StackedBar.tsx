import * as React from 'react';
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
 */
export type StackedBarSeries = 'chart-1' | 'chart-3' | 'chart-4';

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
    })
  | (StackedBarSegmentBase & {
      series: StackedBarSeries;
      tone?: never;
      emphasis?: never;
    });

const seriesFillClassName: Record<StackedBarSeries, string> = {
  'chart-1': 'bg-(--chart-1)',
  'chart-3': 'bg-(--chart-3)',
  'chart-4': 'bg-(--chart-4)',
};

const fillClassName = (segment: StackedBarSegment): string =>
  segment.series !== undefined
    ? seriesFillClassName[segment.series]
    : toneFillVariants({ tone: segment.tone, emphasis: segment.emphasis });

export interface StackedBarProps {
  segments: readonly StackedBarSegment[];
  ariaLabel: string;
  formatValue?: ((value: number) => string) | undefined;
  size?: 'sm' | 'md' | undefined;
  /**
   * Leyenda bajo la franja (v2.35, E6): una muestra por tramo con su nombre y su valor
   * (`formatValue`) en `font-mono tabular-nums`. El nombre accesible de la franja sigue resumiendo
   * los tramos; la leyenda repite lo que ya dice (no lo sustituye).
   */
  legend?: boolean | undefined;
  className?: string | undefined;
}

export function StackedBar({
  segments,
  ariaLabel,
  formatValue,
  size = 'md',
  legend = false,
  className,
}: StackedBarProps) {
  const visible = segments.filter((segment) => segment.value > 0);
  const painted = segments.filter((segment) => segment.value > 0 || segment.spacer);
  const total = visible.reduce((sum, segment) => sum + segment.value, 0);
  if (total <= 0) return null;

  const format = formatValue ?? ((value: number) => String(value));
  const name = `${ariaLabel}: ${visible.map((s) => `${s.label} ${format(s.value)}`).join(', ')}`;

  const bar = (
    <div
      role="img"
      aria-label={name}
      className={cn(
        'flex w-full gap-0.5 overflow-hidden rounded-full bg-iwana-neutral-100 dark:bg-dark-surface-3',
        size === 'sm' ? 'h-2' : 'h-2.5',
        legend ? undefined : className,
      )}
    >
      {painted.map((segment) =>
        segment.value > 0 ? (
          <span
            key={segment.key}
            data-tone={segment.tone}
            data-series={segment.series}
            className={cn('h-full', fillClassName(segment))}
            style={{ width: `${(segment.value / total) * 100}%` }}
          />
        ) : (
          <span
            key={segment.key}
            data-spacer=""
            aria-hidden="true"
            className="h-full w-1 shrink-0 bg-line-control"
          />
        ),
      )}
    </div>
  );
  if (!legend) return bar;

  return (
    <div className={cn('flex w-full flex-col gap-3', className)}>
      {bar}
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
        {painted.map((segment) => (
          <div key={segment.key} className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className={cn('size-2 shrink-0 rounded-sm', fillClassName(segment))}
            />
            <dt className="min-w-0 flex-1 truncate text-iwana-neutral-800 dark:text-iwana-neutral-300">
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
