'use client';

import { Badge, MetricCard, Panel } from '@iwana/ui';
import { PurchaseRequestPriority, PurchaseRequestStatus } from '@iwana/shared';
import type { PurchaseRequestRecord } from '@/lib/api-client';
import {
  type PurchaseKpiPreset,
  isPendingQuoteStatus,
  isPurchaseRequestOverdue,
  isPurchaseRequestPendingReceipt,
  resolveActiveKpiPreset,
  type PurchaseRequestFilters,
} from './purchase-filters';

interface PurchaseWorkspaceSummaryProps {
  requests: PurchaseRequestRecord[];
  filters: PurchaseRequestFilters;
  isLoading?: boolean;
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

function countMetric(requests: PurchaseRequestRecord[], preset: PurchaseKpiPreset): number {
  switch (preset) {
    case 'pendingQuotes':
      return requests.filter((r) => isPendingQuoteStatus(r.status)).length;
    case 'pendingApproval':
      return requests.filter((r) => r.status === PurchaseRequestStatus.PENDING_APPROVAL).length;
    case 'readyForPo':
      return requests.filter((r) => r.status === PurchaseRequestStatus.APPROVED).length;
    case 'pendingReceipt':
      // Cuenta por abastecimiento (mercancía en tránsito), no por estado
      // administrativo: una solicitud ya recibida no está «por recibir».
      return requests.filter(isPurchaseRequestPendingReceipt).length;
    case 'urgent':
      return requests.filter((r) => r.priority === PurchaseRequestPriority.URGENT).length;
    case 'overdue':
      return requests.filter(isPurchaseRequestOverdue).length;
    default:
      return 0;
  }
}

export function PurchaseWorkspaceSummary({
  requests,
  filters,
  isLoading = false,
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
              state={isLoading ? 'loading' : 'idle'}
              eyebrow={metric.eyebrow}
              label={metric.title}
              value={countMetric(requests, metric.preset)}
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
