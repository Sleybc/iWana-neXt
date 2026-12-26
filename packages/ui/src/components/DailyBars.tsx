import { formatInt } from '../lib/format-int';
import { cn } from '../lib/utils';
import { stackedBarSeriesClassName } from './StackedBar';

/**
 * Barras por día con un día destacado y aparte (contrato DS 2026-12-08 §3.33, v2.61 y v2.62). No es
 * `Sparkline`: el último día no ha terminado. Es la franja de `MetricCard size="kpi"`: solo las
 * barras (20 px de alto), sin leyenda, foco, detalle emergente ni animación; carga y error son los de
 * la tarjeta.
 */
export interface DailyBarsProps {
  /** Encabeza el nombre accesible, que dice después cada día y su valor. */
  ariaLabel: string;
  /** En orden de fecha. */
  days: readonly { key: string; label: string; value: number }[];
  /**
   * Día destacado. `last` (por defecto): la serie termina en el día en curso. `first` (v2.62): días
   * por venir, el primero es el inmediato.
   */
  highlight?: 'first' | 'last' | undefined;
}

export function DailyBars({ ariaLabel, days, highlight = 'last' }: DailyBarsProps) {
  const isFirst = highlight === 'first';
  const current = days[isFirst ? 0 : days.length - 1];
  if (!current) return null;

  const max = Math.max(...days.map((day) => day.value));
  const name = `${ariaLabel}: ${days.map((day) => `${day.label} ${formatInt(day.value)}`).join(', ')}`;

  return (
    <span role="img" aria-label={name} className="flex h-5 w-full items-end gap-1">
      {days.map((day) => (
        <span
          key={day.key}
          data-day={day.key}
          className={cn(
            // Base recta y esquinas superiores de 2 px. En 0, marca de 2 px; con valor, mínimo 4 px.
            'flex-1 rounded-t-xs',
            day.value > 0 ? 'min-h-1' : 'h-0.5',
            day === current
              ? cn(isFirst ? 'mr-1' : 'ml-1', stackedBarSeriesClassName['chart-1'])
              : stackedBarSeriesClassName[isFirst ? 'chart-3' : 'chart-4-strong'],
          )}
          style={day.value > 0 ? { height: `${(day.value / max) * 100}%` } : undefined}
        />
      ))}
    </span>
  );
}
