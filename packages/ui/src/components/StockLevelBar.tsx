import * as React from 'react';
import { CircleCheck, CircleX, Clock, TriangleAlert } from 'lucide-react';
import type { StockLevel } from '@iwana/shared';
import { cn } from '../lib/utils';
import { Badge } from './Badge';

/**
 * Nivel de existencia de un producto (contrato DS 2026-12-08 §3.21). El texto es obligatorio y la
 * barra es refuerzo (`aria-hidden`). El nivel lo decide la API y llega por `level`: aquí no se
 * recalcula. La barra mide el disponible, en escala de 0 a 1,5 veces el punto de reorden (o 1,05
 * veces el disponible si la supera).
 */
const LEVELS: Record<
  StockLevel,
  {
    label: string;
    badge: 'error' | 'warning' | 'success';
    Icon: typeof CircleCheck;
    fill: string;
  }
> = {
  out: {
    label: 'Sin disponible',
    badge: 'error',
    Icon: CircleX,
    fill: 'bg-error-700 dark:bg-error-400',
  },
  'below-minimum': {
    label: 'Bajo mínimo',
    badge: 'error',
    Icon: TriangleAlert,
    fill: 'bg-error-700 dark:bg-error-400',
  },
  'below-reorder': {
    label: 'Por reponer',
    badge: 'warning',
    Icon: Clock,
    fill: 'bg-warning-700 dark:bg-warning-400',
  },
  ok: {
    label: 'Suficiente',
    badge: 'success',
    Icon: CircleCheck,
    fill: 'bg-success-700 dark:bg-success-400',
  },
};

// Las marcas llevan halo: sin él, la marca sobre el relleno rojo mide 2,41:1.
const markClassName =
  'w-0.5 rounded-full bg-iwana-primary ring-[1.5px] ring-white dark:bg-iwana-neutral-200 dark:ring-dark-surface-2';
const dotClassName =
  'absolute -top-1 left-1/2 size-1.5 -translate-x-1/2 rounded-full bg-iwana-primary ring-[1.5px] ring-white dark:bg-iwana-neutral-200 dark:ring-dark-surface-2';
const mutedClassName = 'text-iwana-neutral-700 dark:text-iwana-neutral-400';

const formatQuantity = (value: number) =>
  value.toLocaleString('es-CO', { maximumFractionDigits: 2 });

export interface StockLevelBarProps {
  level: StockLevel;
  /** Cantidad disponible (existencia menos comprometido). */
  available: number;
  minimum: number;
  reorderPoint: number;
  className?: string;
}

export function StockLevelBar({
  level,
  available,
  minimum,
  reorderPoint,
  className,
}: StockLevelBarProps) {
  const { label, badge, Icon, fill } = LEVELS[level];
  const scale = Math.max(reorderPoint * 1.5, available * 1.05, minimum, 1);
  const position = (value: number) => `${Math.min(100, (value / scale) * 100)}%`;

  return (
    <div className={cn('flex min-w-48 flex-col gap-2.5', className)} data-level={level}>
      <div
        aria-hidden="true"
        data-slot="track"
        className="relative h-2.5 w-full rounded-full bg-iwana-neutral-200 ring-1 ring-inset ring-line-control dark:bg-dark-surface-4"
      >
        {available > 0 ? (
          <span
            data-slot="fill"
            className={cn('absolute inset-y-0 left-0 rounded-full', fill)}
            style={{ width: position(available) }}
          />
        ) : null}
        {/* Un umbral en 0 no está definido: no dibuja marca. */}
        {minimum > 0 ? (
          <span
            data-slot="mark-minimum"
            className={cn('absolute -inset-y-1 -ml-px', markClassName)}
            style={{ left: position(minimum) }}
          />
        ) : null}
        {reorderPoint > 0 ? (
          <span
            data-slot="mark-reorder"
            className={cn('absolute -inset-y-1 -ml-px', markClassName)}
            style={{ left: position(reorderPoint) }}
          >
            <span className={dotClassName} />
          </span>
        ) : null}
      </div>
      <p className={cn('flex flex-wrap items-center gap-x-2 gap-y-1 text-xs', mutedClassName)}>
        <Badge variant={badge}>
          <Icon aria-hidden="true" className="size-3.5" />
          {label}
        </Badge>
        <span>
          Mín. <span className="font-mono tabular-nums">{formatQuantity(minimum)}</span> · Reorden{' '}
          <span className="font-mono tabular-nums">{formatQuantity(reorderPoint)}</span>
        </span>
      </p>
    </div>
  );
}

/** Leyenda de las dos marcas; va en la franja sobre la tabla o la lista. */
export function StockLevelBarLegend({ className }: { className?: string }) {
  return (
    <p
      className={cn(
        'flex flex-wrap items-center gap-x-4 gap-y-1 text-xs',
        mutedClassName,
        className,
      )}
    >
      <span className="inline-flex items-center gap-2">
        <span aria-hidden="true" className={cn('relative inline-block h-3', markClassName)} />
        Mínimo
      </span>
      <span className="inline-flex items-center gap-2">
        <span aria-hidden="true" className={cn('relative inline-block h-3', markClassName)}>
          <span className={dotClassName} />
        </span>
        Punto de reorden
      </span>
    </p>
  );
}
