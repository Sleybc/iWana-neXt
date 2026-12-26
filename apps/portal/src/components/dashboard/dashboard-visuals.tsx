// apps/portal/src/components/dashboard/dashboard-visuals.tsx
import {
  cn,
  toneFillVariants,
  type FillEmphasis,
  type StackedBarSegment,
  type Tone,
} from '@iwana/ui';

/**
 * Visuales de proporción del inicio, sin librería de gráficas: barras en CSS.
 * Las series temporales llegan con el sistema de gráficas (Firma §4/Fase 3 ítem 3.1).
 */

export const formatDashboardNumber = (value: number) =>
  new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 }).format(value);

const compactMoneyFormat = new Intl.NumberFormat('es-CO', {
  style: 'currency',
  currency: 'COP',
  notation: 'compact',
  maximumFractionDigits: 1,
});

/** Importe abreviado para cifras de pulso y ejes («$148,2 M»). El valor completo va en la tabla. */
export const formatDashboardMoneyCompact = (value: number) => compactMoneyFormat.format(value);

/** Tramo de una proporción del inicio: el de `StackedBar` (contrato DS v1.1 §5.5), sin clase libre. */
export type DashboardSegment = StackedBarSegment;

export interface DashboardBarRow {
  key: string;
  label: string;
  value: number;
  /** Tono del relleno; sin tono, azul noche fuerte (contrato DS §7ter.2). */
  tone?: Tone | undefined;
  emphasis?: FillEmphasis | undefined;
}

/** Barras horizontales comparables; el ancho es relativo al mayor de la lista. */
export function DashboardBars({ rows }: { rows: readonly DashboardBarRow[] }) {
  const max = Math.max(...rows.map((row) => row.value), 1);
  return (
    <dl className="space-y-1.5 text-xs">
      {rows.map((row) => (
        <div
          key={row.key}
          className="grid grid-cols-[minmax(0,8rem)_1fr_2.5rem] items-center gap-3"
        >
          <dt className="wrap-break-word text-iwana-neutral-800 dark:text-iwana-neutral-300">
            {row.label}
          </dt>
          <span
            className="h-2 overflow-hidden rounded-full bg-iwana-neutral-100 dark:bg-dark-surface-4"
            aria-hidden={true}
          >
            <span
              className={cn(
                'block h-full rounded-full',
                toneFillVariants({
                  tone: row.tone ?? 'primary',
                  emphasis: row.tone ? row.emphasis : 'strong',
                }),
              )}
              style={{ width: `${(row.value / max) * 100}%` }}
            />
          </span>
          <dd className="text-right font-mono tabular-nums text-iwana-primary dark:text-white/90">
            {formatDashboardNumber(row.value)}
          </dd>
        </div>
      ))}
    </dl>
  );
}
