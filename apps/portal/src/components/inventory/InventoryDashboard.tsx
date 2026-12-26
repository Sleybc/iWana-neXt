'use client';

import type { InventoryDashboardSummary } from '@/lib/api-client';
import {
  formatInventoryCurrency,
  formatInventoryQuantity,
  INVENTORY_ESTIMATED_VALUE_HELP_TEXT,
  INVENTORY_ESTIMATED_VALUE_LABEL,
} from './inventory-labels';
import { MetricCard } from '@iwana/ui';

interface InventoryDashboardProps {
  summary: InventoryDashboardSummary | null;
  isLoading?: boolean;
  /** «Bajo mínimo» lleva a Existencias con ese filtro. */
  onShowBelowMinimum?: (() => void) | undefined;
}

const LABELS = {
  products: 'Productos con existencia',
  belowMinimum: 'Bajo mínimo',
  serialized: 'Equipos con serial',
  value: INVENTORY_ESTIMATED_VALUE_LABEL,
} as const;

function buildIndicators(summary: InventoryDashboardSummary) {
  const stock = summary.stockIndicators;
  return [
    {
      label: LABELS.products,
      value: formatInventoryQuantity(stock.productsWithStock),
      description: `De ${formatInventoryQuantity(stock.products)} en el catálogo`,
    },
    {
      label: LABELS.belowMinimum,
      value: formatInventoryQuantity(stock.belowMinimum),
      description:
        stock.outOfStock === 0
          ? 'Ninguno sin disponible'
          : `${formatInventoryQuantity(stock.outOfStock)} sin disponible`,
    },
    {
      label: LABELS.serialized,
      value: formatInventoryQuantity(
        stock.serializedInWarehouses + stock.serializedWithTechnicians,
      ),
      description: `${formatInventoryQuantity(stock.serializedInWarehouses)} en bodegas · ${formatInventoryQuantity(stock.serializedWithTechnicians)} con técnicos`,
    },
    {
      label: LABELS.value,
      // A cuatro columnas la cifra grande no cabe hasta miles de millones: un paso menor.
      value: (
        <span className="tabular-nums xl:text-2xl">
          {formatInventoryCurrency(summary.estimatedTotalValue)}
        </span>
      ),
      description: INVENTORY_ESTIMATED_VALUE_HELP_TEXT,
    },
  ];
}

export function InventoryDashboard({
  summary,
  isLoading = false,
  onShowBelowMinimum,
}: InventoryDashboardProps) {
  return (
    <div
      role="group"
      aria-label="Indicadores del inventario"
      aria-busy={isLoading}
      className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4"
    >
      {isLoading
        ? Object.values(LABELS).map((label) => (
            <MetricCard key={label} state="loading" label={label} value={null} />
          ))
        : summary?.stockIndicators
          ? buildIndicators(summary).map((item) => (
              <MetricCard
                key={item.label}
                label={item.label}
                value={item.value}
                description={item.description}
                {...(item.label === LABELS.belowMinimum && onShowBelowMinimum
                  ? { onActivate: onShowBelowMinimum }
                  : {})}
              />
            ))
          : Object.values(LABELS).map((label) => (
              <MetricCard key={label} label={label} value={null} description="Sin lectura" />
            ))}
    </div>
  );
}
