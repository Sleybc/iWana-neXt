import * as React from 'react';
import { cn } from '../lib/utils';
import { MetricCard, type MetricCardProps } from './MetricCard';
import { SegmentedControl, type SegmentedControlOption } from './SegmentedControl';

/**
 * Plantilla del tablero de módulo (contrato DS 2026-12-08 §3.33, v2.17; reparto 8 + 4 de v2.20 y
 * cuatro tarjetas de v2.25; fila secundaria 5 + 7 de §3.37). Pone el orden, el `gap-4` único, las
 * rejillas y la región viva única; **no consulta nada**: los datos, textos y acciones son de la
 * pantalla del módulo, que pasa las tarjetas, la `ChartCard variant="module"` (opcional) y la
 * `AttentionQueue` ya compuestas.
 */
export interface ModuleDashboardPeriod {
  value: string;
  /** Solo las que entrega la fuente del módulo («7 días», «Este mes», «12 meses»). */
  options: readonly SegmentedControlOption[];
  /** Por defecto «Periodo del tablero». */
  label?: string;
}

interface ModuleDashboardBaseProps {
  /** `h1` con el nombre del módulo. */
  title: string;
  /** «{qué} · Última lectura a las {hora}». */
  description?: React.ReactNode;
  /** `aria-label` del grupo de tarjetas: «Indicadores de {módulo}». */
  metricsLabel: string;
  /** Exactamente cuatro; la rejilla de seis tarjetas se retiró en v2.25. */
  metrics: readonly [MetricCardProps, MetricCardProps, MetricCardProps, MetricCardProps];
  /** `ChartCard variant="module"`. Sin serie temporal real no se pasa: la cola ocupa las 12 columnas. */
  chart?: React.ReactNode;
  /** `AttentionQueue`. No cambia con el periodo. */
  queue: React.ReactNode;
  /** Fila secundaria opcional (§3.37): dos `Card` en 5 + 7 bajo la gráfica y la cola. */
  secondary?: { start: React.ReactNode; end: React.ReactNode } | undefined;
  /** Texto de la única región viva: periodo, carga, error, recuperación y punto de la gráfica. */
  liveMessage?: string | undefined;
  className?: string | undefined;
}

export type ModuleDashboardProps = ModuleDashboardBaseProps &
  (
    | { period?: undefined; onPeriodChange?: undefined }
    | { period: ModuleDashboardPeriod; onPeriodChange: (value: string) => void }
  );

/** Cada hijo de la rejilla llena su celda para que gráfica y cola midan lo mismo. */
const cellClassName = 'min-w-0 *:h-full';

export function ModuleDashboard({
  title,
  description,
  period,
  onPeriodChange,
  metricsLabel,
  metrics,
  chart,
  queue,
  secondary,
  liveMessage,
  className,
}: ModuleDashboardProps) {
  return (
    <div className={cn('flex flex-col gap-4', className)}>
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold text-iwana-primary dark:text-white/90">{title}</h1>
          {description ? (
            <p className="mt-1 text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
              {description}
            </p>
          ) : null}
        </div>
        {period ? (
          <SegmentedControl
            shape="pill"
            size="sm"
            aria-label={period.label ?? 'Periodo del tablero'}
            options={period.options}
            value={period.value}
            onValueChange={onPeriodChange}
          />
        ) : null}
      </header>

      <div
        role="group"
        aria-label={metricsLabel}
        className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4"
      >
        {metrics.map((metric, index) => (
          <MetricCard key={index} {...metric} />
        ))}
      </div>

      <div className="grid gap-4 xl:grid-cols-12">
        {chart ? <div className={cn(cellClassName, 'xl:col-span-8')}>{chart}</div> : null}
        <div className={cn(cellClassName, chart ? 'xl:col-span-4' : 'xl:col-span-12')}>{queue}</div>
      </div>

      {secondary ? (
        <div className="grid gap-4 xl:grid-cols-12">
          <div className={cn(cellClassName, 'xl:col-span-5')}>{secondary.start}</div>
          <div className={cn(cellClassName, 'xl:col-span-7')}>{secondary.end}</div>
        </div>
      ) : null}

      <p className="sr-only" aria-live="polite" aria-atomic="true">
        {liveMessage}
      </p>
    </div>
  );
}
