'use client';

import { MetricCard, Panel } from '@iwana/ui';
import { StockIssueStatus } from '@iwana/shared';
import type { StockIssueRecord } from '@/lib/api-client';

export type StockIssueKpiPreset = 'requested' | 'approved' | 'picking' | 'ready';

interface MetricCardConfig {
  preset: StockIssueKpiPreset;
  status: StockIssueStatus;
  eyebrow: string;
  title: string;
  description: string;
}

const METRIC_CARDS: MetricCardConfig[] = [
  {
    preset: 'requested',
    status: StockIssueStatus.REQUESTED,
    eyebrow: 'Ingreso',
    title: 'Solicitadas',
    description: 'Salidas registradas pendientes de confirmación interna.',
  },
  {
    preset: 'approved',
    status: StockIssueStatus.APPROVED,
    eyebrow: 'Aprobación',
    title: 'Aprobadas',
    description: 'Listas para preparar y revisar material antes de entregar.',
  },
  {
    preset: 'picking',
    status: StockIssueStatus.PICKING,
    eyebrow: 'Preparación',
    title: 'En preparación',
    description: 'Material en preparación y verificación de cantidades.',
  },
  {
    preset: 'ready',
    status: StockIssueStatus.READY_TO_DISPATCH,
    eyebrow: 'Despacho',
    title: 'Listas para despacho',
    description: 'Listas para confirmar entrega y generar el movimiento.',
  },
];

function countMetric(issues: StockIssueRecord[], status: StockIssueStatus): number {
  return issues.filter((issue) => issue.status === status).length;
}

export interface StockIssuesSummaryProps {
  issues: StockIssueRecord[];
  activeStatus: StockIssueStatus | undefined;
  isLoading?: boolean;
  onStatusFilterChange: (status: StockIssueStatus) => void;
}

export function StockIssuesSummary({
  issues,
  activeStatus,
  isLoading = false,
  onStatusFilterChange,
}: StockIssuesSummaryProps) {
  return (
    <Panel
      title="Resumen de salidas"
      description="Indicadores para priorizar preparación, aprobación y despacho."
    >
      <section aria-label="Indicadores de salidas" className="space-y-3">
        <p className="text-sm font-medium text-iwana-neutral-800 dark:text-iwana-neutral-300">
          Haz clic en un indicador para filtrar por estado
        </p>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {METRIC_CARDS.map((metric) => (
            <MetricCard
              key={metric.preset}
              state={isLoading ? 'loading' : 'idle'}
              eyebrow={metric.eyebrow}
              label={metric.title}
              value={countMetric(issues, metric.status)}
              description={metric.description}
              isActive={activeStatus === metric.status}
              onActivate={() => onStatusFilterChange(metric.status)}
            />
          ))}
        </div>
      </section>
    </Panel>
  );
}
