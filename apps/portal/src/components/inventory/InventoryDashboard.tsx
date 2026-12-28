'use client';

import Link from 'next/link';
import {
  formatInt,
  MetricCard,
  MetricGrid,
  StackedBar,
  type MetricCardProps,
  type StackedBarSegment,
  type StackedBarSeries,
} from '@iwana/ui';
import type { InventoryDashboardSummary } from '@/lib/api-client';
import { formatMoneyCompact, isCompactMoney } from '@/lib/format-money-compact';
import {
  formatInventoryCurrency,
  INVENTORY_ESTIMATED_VALUE_HELP_TEXT,
  INVENTORY_ESTIMATED_VALUE_LABEL,
} from './inventory-labels';
import { useCanReadInventoryCosts } from './inventory-cost-access';

interface InventoryDashboardProps {
  summary: InventoryDashboardSummary | null;
  isLoading?: boolean;
  /** La última lectura falló: ninguna cifra se da por vigente. */
  failed?: boolean;
  onRetry?: (() => void) | undefined;
  /** «Bajo mínimo» lleva a Existencias con ese filtro. */
  belowMinimumHref: string;
  onFollowBelowMinimum?: (() => void) | undefined;
}

// «Valor estimado» para caber; el nombre completo va en la nota (ADR-059).
const LABELS = ['Con existencia', 'Bajo mínimo', 'Equipos con serial', 'Valor estimado'] as const;

const CATEGORY_SERIES: StackedBarSeries[] = ['chart-1', 'chart-3', 'chart-1-alt'];

function breakdown(ariaLabel: string, parts: readonly [string, number, StackedBarSeries][]) {
  return (
    <StackedBar
      size="kpi"
      ariaLabel={ariaLabel}
      segments={parts.map(([label, value, series]) => ({ key: label, label, value, series }))}
    />
  );
}

/**
 * Las tres categorías de más valor y «Las demás», que es la cifra menos esas tres (incluye lo que
 * no tiene categoría). `null` cuando los tramos no pueden sumar la cifra.
 */
function valueBreakdown(summary: InventoryDashboardSummary, total: number) {
  const values = summary.balancesByCategory.map((category) => ({
    key: category.categoryId,
    label: category.categoryName,
    value: category.estimatedValue ?? 0,
  }));
  const top = values
    .filter((category) => category.value > 0)
    .sort((a, b) => b.value - a.value)
    .slice(0, 3);
  const rest = Math.round(total - top.reduce((sum, category) => sum + category.value, 0));
  let segments: StackedBarSegment[];
  if (total === 0) {
    // Pista vacía: la cifra ya dice 0.
    segments = [{ key: 'total', label: 'Total', value: 0, series: 'chart-1' }];
  } else if (total < 0 || rest < 0 || top.length === 0 || values.some((item) => item.value < 0)) {
    return null;
  } else {
    segments = top.map((category, index) => ({ ...category, series: CATEGORY_SERIES[index]! }));
    if (rest > 0) {
      segments.push({ key: 'rest', label: 'Las demás', value: rest, series: 'chart-4-strong' });
    }
  }
  return (
    <StackedBar
      size="kpi"
      ariaLabel="Valor estimado por categoría"
      formatValue={formatInventoryCurrency}
      segments={segments}
    />
  );
}

function buildCards(
  summary: InventoryDashboardSummary,
  belowMinimumHref: string,
  onFollowBelowMinimum: (() => void) | undefined,
): Array<Omit<MetricCardProps, 'label'>> {
  const stock = summary.stockIndicators;
  const total = summary.estimatedTotalValue;
  return [
    {
      value: stock.productsWithStock,
      description: `De ${formatInt(stock.products)} ${stock.products === 1 ? 'producto' : 'productos'}`,
      visual: breakdown('Productos por existencia', [
        ['Con existencia', stock.productsWithStock, 'chart-1'],
        ['Sin existencia', stock.products - stock.productsWithStock, 'chart-4-strong'],
      ]),
    },
    {
      value: stock.belowMinimum,
      description:
        stock.outOfStock === 0
          ? 'Ninguno sin disponible'
          : `${formatInt(stock.outOfStock)} sin disponible`,
      visual: breakdown('Bajo mínimo por disponibilidad', [
        ['Con disponible', stock.belowMinimum - stock.outOfStock, 'chart-1'],
        ['Sin disponible', stock.outOfStock, 'chart-3'],
      ]),
      asChild: true,
      children: (
        <Link href={belowMinimumHref} onClick={() => onFollowBelowMinimum?.()}>
          <span className="sr-only">Ir a Existencias bajo mínimo: </span>
        </Link>
      ),
    },
    {
      value: stock.serializedInWarehouses + stock.serializedWithTechnicians,
      description: `${formatInt(stock.serializedWithTechnicians)} con técnicos`,
      visual: breakdown('Equipos por ubicación', [
        ['En bodegas', stock.serializedInWarehouses, 'chart-1'],
        ['Con técnicos', stock.serializedWithTechnicians, 'chart-3'],
      ]),
    },
    {
      value: formatMoneyCompact(total),
      description:
        total !== null && isCompactMoney(total)
          ? formatInventoryCurrency(total)
          : 'Según costo promedio',
      visual: total === null ? null : valueBreakdown(summary, total),
    },
  ];
}

export function InventoryDashboard({
  summary,
  isLoading = false,
  failed = false,
  onRetry,
  belowMinimumHref,
  onFollowBelowMinimum,
}: InventoryDashboardProps) {
  const canReadCosts = useCanReadInventoryCosts();
  const labels = canReadCosts ? LABELS : LABELS.slice(0, 3);
  const state = isLoading ? 'loading' : failed || !summary?.stockIndicators ? 'error' : 'idle';
  const cards =
    state === 'idle' ? buildCards(summary!, belowMinimumHref, onFollowBelowMinimum) : null;

  return (
    <div className="space-y-2">
      <MetricGrid
        aria-label="Indicadores del inventario"
        aria-busy={isLoading}
        columns={canReadCosts ? 4 : 3}
      >
        {labels.map((label, index) => (
          <MetricCard
            key={label}
            size="kpi"
            state={state}
            onRetry={onRetry}
            label={label}
            value={null}
            visual={null}
            {...cards?.[index]}
          />
        ))}
      </MetricGrid>
      {/* También cargando, para que lo de abajo no salte; en error no. */}
      {canReadCosts &&
      (isLoading || (state === 'idle' && summary!.estimatedTotalValue !== null)) ? (
        <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
          {`${INVENTORY_ESTIMATED_VALUE_LABEL}: ${INVENTORY_ESTIMATED_VALUE_HELP_TEXT.charAt(0).toLowerCase()}${INVENTORY_ESTIMATED_VALUE_HELP_TEXT.slice(1)}`}
        </p>
      ) : null}
    </div>
  );
}
