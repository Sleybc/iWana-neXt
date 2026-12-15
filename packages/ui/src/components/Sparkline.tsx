'use client';

import * as React from 'react';
import { cn } from '../lib/utils';

/**
 * Minigráfica de tendencia de una celda de indicador (contrato DS 2026-12-08 §3.5bis y §3.41.8,
 * ADR-112 D5/D6). Decorativa: la cifra, la variación y la frase de la tarjeta dicen el dato, así
 * que va siempre `aria-hidden` y sin tabla, leyenda, ejes ni tooltip. Reserva `h-8` (32 px) en
 * todos los estados para que la tarjeta no salte al llegar el trazo.
 *
 * Este módulo NO importa Recharts: el trazo lo dibuja `SparklinePlot` (entrada `@iwana/ui/chart`),
 * que la app inyecta en `Plot` con carga diferida (mismo patrón que `Chart`; `PortalSparkline`).
 */

/** Una serie sin variación (incluso toda en cero) o de menos de dos puntos no dice nada: no se dibuja. */
export function hasSeriesVariation(values: readonly number[]): boolean {
  return values.length >= 2 && new Set(values).size >= 2;
}

export interface SparklinePlotProps {
  data: readonly number[];
}

export interface SparklineProps {
  /** El último punto es el valor de la cifra de la tarjeta. */
  data: readonly number[];
  /** Lo inyecta `PortalSparkline`; las pantallas no lo pasan. */
  Plot: React.ComponentType<SparklinePlotProps>;
}

const rootClassName = 'h-8 w-full';
// Par de descripción de §3.5 (5,02 claro / 8,02 oscuro).
const messageClassName =
  'flex items-end text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400';

/** El chunk diferido del trazo o su render fallaron: el hueco queda vacío, la tarjeta sigue entera. */
class SparklinePlotBoundary extends React.Component<
  { children: React.ReactNode },
  { failed: boolean }
> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    return this.state.failed ? null : this.props.children;
  }
}

export function Sparkline({ data, Plot }: SparklineProps) {
  if (!hasSeriesVariation(data)) {
    return (
      <div aria-hidden="true" className={cn(rootClassName, messageClassName)}>
        {data.length < 2 ? 'Sin historial suficiente' : 'Sin movimiento en el periodo'}
      </div>
    );
  }
  return (
    <div aria-hidden="true" className={rootClassName}>
      <SparklinePlotBoundary>
        <Plot data={data} />
      </SparklinePlotBoundary>
    </div>
  );
}
