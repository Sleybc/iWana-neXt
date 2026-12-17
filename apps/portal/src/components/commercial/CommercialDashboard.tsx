'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import {
  AttentionQueue,
  Button,
  ModuleDashboard,
  StackedBar,
  type MetricCardProps,
} from '@iwana/ui';
import { commercialApi, type CommercialDashboardSummary } from '@/lib/api-client';
import { useAuth } from '@/components/auth/AuthProvider';
import { useCommercialAccess, useRulesAccess } from '@/components/commercial/commercial-access';
import { buildCommercialAttentionRows } from '@/components/commercial/commercial-attention';

const QUEUE_LABELS = {
  severity: { 'at-risk': 'Bloquea la venta', attention: 'Requiere atención' },
  partial: 'Algunos datos no se pudieron cargar.',
  retry: 'Volver a cargar',
  allClear: 'Todo al día',
  allClearHint: 'No hay asuntos por atender.',
  showMore: (hidden: number) => `Ver ${hidden} más`,
  showLess: 'Ver menos',
  countNoun: 'asuntos',
} as const;

const timeFormatter = new Intl.DateTimeFormat('es-CO', { hour: '2-digit', minute: '2-digit' });

function countText(count: number, one: string, many: string): string {
  return count === 1 ? `1 ${one}` : `${count} ${many}`;
}

/**
 * Tablero del catálogo comercial (contrato DS §3.33 y §3.40): una foto de hoy, sin periodo ni
 * gráfica. Las cifras salen del resumen; la cola usa sus conteos, no la muestra de `attentionItems`.
 */
export function CommercialDashboard() {
  const { user } = useAuth();
  const { loading: accessLoading, canReadOffers } = useCommercialAccess();
  const { canReadTax } = useRulesAccess();
  const [summary, setSummary] = useState<CommercialDashboardSummary | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [readAt, setReadAt] = useState<Date | null>(null);

  const load = useCallback(async () => {
    setState('loading');
    try {
      setSummary(await commercialApi.getDashboardSummary());
      setReadAt(new Date());
      setState('ready');
    } catch {
      setSummary(null);
      setState('error');
    }
  }, []);

  useEffect(() => {
    if (user) void load();
  }, [load, user]);

  // Sin permisos resueltos no se sabe si la tercera tarjeta y la cola nombran ofertas.
  const cardState =
    state === 'ready' && !accessLoading ? 'idle' : state === 'error' ? 'error' : 'loading';
  const ready = cardState === 'idle' && summary !== null;
  const metricBase = { state: cardState, onRetry: () => void load() } as const;

  const inactiveCount = summary
    ? summary.plansCount -
      summary.activePlansCount +
      (summary.productsCount - summary.activeProductsCount) +
      (summary.servicesCount - summary.activeServicesCount)
    : null;
  const sellable = summary ? summary.activeProductsCount + summary.activeServicesCount : null;

  const metrics: [MetricCardProps, MetricCardProps, MetricCardProps, MetricCardProps] = [
    {
      ...metricBase,
      label: 'Planes activos',
      value: ready ? summary.activePlansCount : null,
      description: ready
        ? `De ${countText(summary.plansCount, 'plan', 'planes')} del catálogo`
        : undefined,
      visual: null,
    },
    {
      ...metricBase,
      label: 'Productos y servicios activos',
      value: ready ? sellable : null,
      description: 'Productos y servicios a la venta',
      visual: ready ? (
        <StackedBar
          size="sm"
          ariaLabel="Activos por tipo"
          segments={[
            {
              key: 'products',
              label: 'Productos',
              value: summary.activeProductsCount,
              series: 'chart-1',
            },
            {
              key: 'services',
              label: 'Servicios',
              value: summary.activeServicesCount,
              series: 'chart-3',
            },
          ]}
        />
      ) : null,
    },
    canReadOffers
      ? {
          ...metricBase,
          label: 'Ofertas en riesgo',
          value: ready ? summary.offersAtRiskCount : null,
          description: 'Por vencer o cerca del límite',
          visual: null,
        }
      : {
          ...metricBase,
          label: 'Inactivos',
          value: ready ? inactiveCount : null,
          description: 'Se pueden volver a activar',
          visual: null,
        },
    {
      ...metricBase,
      label: 'Sin precio vigente',
      value: ready ? summary.missingCurrentPriceCount : null,
      description: 'Activos sin precio para vender',
      visual: null,
    },
  ];

  const readText = readAt ? ` · Última lectura a las ${timeFormatter.format(readAt)}` : '';

  return (
    <ModuleDashboard
      title="Catálogo comercial"
      description={`Lo que se vende, a qué precio y con qué ofertas${readText}`}
      actions={
        <Button asChild variant="secondary" size="sm">
          <Link href="/dashboard/commercial?tab=plans">Ver planes</Link>
        </Button>
      }
      metricsLabel="Indicadores del catálogo comercial"
      metrics={metrics}
      queue={
        <AttentionQueue
          state={cardState === 'idle' ? 'ready' : cardState}
          rows={ready ? buildCommercialAttentionRows(summary, { canReadOffers, canReadTax }) : []}
          onRetry={() => void load()}
          title="Requiere atención"
          description="Asuntos pendientes hoy"
          labels={QUEUE_LABELS}
          linkComponent={Link}
        />
      }
      liveMessage={
        state === 'error'
          ? 'No pudimos cargar el tablero.'
          : ready
            ? `Tablero actualizado${readText}`
            : 'Cargando el tablero…'
      }
    />
  );
}
