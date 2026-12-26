'use client';

import { Badge, MetricCard, Panel } from '@iwana/ui';
import type { PurchaseRequestSummary } from '@iwana/shared';
import {
  type PurchaseKpiPreset,
  resolveActiveKpiPreset,
  type PurchaseRequestFilters,
} from './purchase-filters';

interface PurchaseWorkspaceSummaryProps {
  /** Totales del servidor; `null` mientras no llegan. */
  summary: PurchaseRequestSummary | null;
  failed?: boolean;
  onRetry?: () => void;
  filters: PurchaseRequestFilters;
  onKpiFilterChange: (preset: PurchaseKpiPreset) => void;
}

interface MetricCardConfig {
  preset: PurchaseKpiPreset;
  eyebrow: string;
  title: string;
  description: string;
}

const METRIC_CARDS: MetricCardConfig[] = [
  {
    preset: 'pendingQuotes',
    eyebrow: 'Cotización',
    title: 'Por cotizar',
    description: 'Solicitudes esperando cotización del proveedor.',
  },
  {
    preset: 'pendingApproval',
    eyebrow: 'Aprobación',
    title: 'Por aprobar',
    description: 'Solicitudes listas o con requisitos pendientes.',
  },
  {
    preset: 'readyForPo',
    eyebrow: 'Orden de compra',
    title: 'Listas para orden de compra',
    description: 'Solicitudes aprobadas pendientes de emitir la orden.',
  },
  {
    preset: 'pendingReceipt',
    eyebrow: 'Recepción',
    title: 'Por recibir',
    description: 'Órdenes emitidas con mercancía en tránsito.',
  },
  {
    preset: 'urgent',
    eyebrow: 'Prioridad',
    title: 'Urgentes',
    description: 'Solicitudes marcadas con prioridad urgente.',
  },
  {
    preset: 'overdue',
    eyebrow: 'Plazo',
    title: 'Vencidas',
    description: 'Fecha requerida superada sin cierre.',
  },
];

export function PurchaseWorkspaceSummary({
  summary,
  failed = false,
  onRetry,
  filters,
  onKpiFilterChange,
}: PurchaseWorkspaceSummaryProps) {
  const activePreset = resolveActiveKpiPreset(filters);

  return (
    <Panel
      title="Resumen de compras"
      description="Indicadores para priorizar cotizaciones, aprobaciones y recepciones."
    >
      <section aria-label="Indicadores de compras" className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm font-medium text-iwana-neutral-800 dark:text-iwana-neutral-300">
            Haz clic en un indicador para filtrar el listado
          </p>
          <Badge variant="neutral">Resumen rápido</Badge>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-6">
          {METRIC_CARDS.map((metric) => (
            <MetricCard
              key={metric.preset}
              state={failed ? 'error' : summary ? 'idle' : 'loading'}
              onRetry={onRetry}
              eyebrow={metric.eyebrow}
              label={metric.title}
              value={summary?.[metric.preset] ?? null}
              description={metric.description}
              isActive={activePreset === metric.preset}
              onActivate={() => onKpiFilterChange(metric.preset)}
            />
          ))}
        </div>
      </section>
    </Panel>
  );
}
