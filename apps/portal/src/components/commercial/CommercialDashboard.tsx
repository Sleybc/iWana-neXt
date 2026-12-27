'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AttentionQueue,
  Button,
  formatInt,
  ModuleDashboard,
  StackedBar,
  type MetricCardProps,
  type StackedBarSeries,
} from '@iwana/ui';
import { commercialApi, type CommercialDashboardSummary } from '@/lib/api-client';
import { useAuth } from '@/components/auth/AuthProvider';
import { useCommercialAccess, useRulesAccess } from '@/components/commercial/commercial-access';
import { buildCommercialAttentionRows } from '@/components/commercial/commercial-attention';
import { useOptionalCompanyTimeZone } from '@/components/shared/company-zone';
import { formatInstantTime } from '@/lib/agenda-time';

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

const ACTIVE_PLANS_PATH = '/dashboard/commercial?tab=plans&status=ACTIVE';

function countText(count: number, one: string, many: string): string {
  return count === 1 ? `1 ${one}` : `${formatInt(count)} ${many}`;
}

function breakdown(ariaLabel: string, parts: readonly [string, number, StackedBarSeries][]) {
  return (
    <StackedBar
      size="kpi"
      ariaLabel={ariaLabel}
      segments={parts.map(([label, value, series]) => ({ key: label, label, value, series }))}
    />
  );
}

/** Reparto por tipo de ítem del catálogo, siempre con los mismos colores. */
function byCatalogType(ariaLabel: string, plans: number, products: number, services: number) {
  return breakdown(ariaLabel, [
    ['Planes', plans, 'chart-1'],
    ['Productos', products, 'chart-3'],
    ['Servicios', services, 'chart-1-alt'],
  ]);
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
  const timeZone = useOptionalCompanyTimeZone();
  // El proveedor cambia el objeto `user` de la misma persona (llega el nombre, o recupera la
  // sesión): solo se vuelve a pedir con otra persona o si la última lectura falló.
  const requestedForRef = useRef<string | null>(null);
  const failedRef = useRef(false);

  const load = useCallback(async () => {
    failedRef.current = false;
    setState('loading');
    try {
      setSummary(await commercialApi.getDashboardSummary());
      setReadAt(new Date());
      setState('ready');
    } catch {
      failedRef.current = true;
      setSummary(null);
      setState('error');
    }
  }, []);

  useEffect(() => {
    if (!user || (requestedForRef.current === user.id && !failedRef.current)) return;
    requestedForRef.current = user.id;
    void load();
  }, [load, user]);

  // Sin permisos resueltos no se sabe si la tercera tarjeta y la cola nombran ofertas.
  const cardState =
    state === 'ready' && !accessLoading ? 'idle' : state === 'error' ? 'error' : 'loading';
  const ready = cardState === 'idle' && summary !== null;
  const metricBase = {
    size: 'kpi',
    state: cardState,
    onRetry: () => void load(),
  } as const;

  const inactivePlans = summary ? summary.plansCount - summary.activePlansCount : 0;
  const inactiveProducts = summary ? summary.productsCount - summary.activeProductsCount : 0;
  const inactiveServices = summary ? summary.servicesCount - summary.activeServicesCount : 0;
  const promotionsAtRisk = summary
    ? Math.max(0, summary.offersAtRiskCount - summary.bundlesExpiringSoonCount)
    : 0;

  const metrics: [MetricCardProps, MetricCardProps, MetricCardProps, MetricCardProps] = [
    {
      ...metricBase,
      label: 'Planes activos',
      value: ready ? summary.activePlansCount : null,
      description: ready ? `De ${formatInt(summary.plansCount)} del catálogo` : undefined,
      // La barra suma todo el catálogo de planes; la cifra es su primer tramo.
      visual: ready
        ? breakdown('Planes del catálogo', [
            ['Activos', summary.activePlansCount, 'chart-1'],
            ['Inactivos', inactivePlans, 'chart-4-strong'],
          ])
        : null,
      asChild: true,
      children: (
        <Link href={ACTIVE_PLANS_PATH}>
          <span className="sr-only">Ver planes activos</span>
        </Link>
      ),
    },
    {
      ...metricBase,
      label: 'Productos y servicios',
      value: ready ? summary.activeProductsCount + summary.activeServicesCount : null,
      description: ready
        ? countText(summary.activeProductsCount, 'producto activo', 'productos activos')
        : undefined,
      visual: ready
        ? breakdown('Activos por tipo', [
            ['Productos', summary.activeProductsCount, 'chart-1'],
            ['Servicios', summary.activeServicesCount, 'chart-3'],
          ])
        : null,
    },
    canReadOffers
      ? {
          ...metricBase,
          label: 'Ofertas en riesgo',
          value: ready ? summary.offersAtRiskCount : null,
          description: ready ? countText(promotionsAtRisk, 'promoción', 'promociones') : undefined,
          visual: ready
            ? breakdown('Ofertas en riesgo por tipo', [
                ['Combos', summary.bundlesExpiringSoonCount, 'chart-1'],
                ['Promociones', promotionsAtRisk, 'chart-3'],
              ])
            : null,
        }
      : {
          ...metricBase,
          label: 'Inactivos',
          value: ready ? inactivePlans + inactiveProducts + inactiveServices : null,
          description: ready ? countText(inactivePlans, 'plan', 'planes') : undefined,
          visual: ready
            ? byCatalogType('Inactivos por tipo', inactivePlans, inactiveProducts, inactiveServices)
            : null,
        },
    {
      ...metricBase,
      label: 'Sin precio vigente',
      value: ready ? summary.missingCurrentPriceCount : null,
      description: ready ? countText(summary.missingPricePlansCount, 'plan', 'planes') : undefined,
      visual: ready
        ? byCatalogType(
            'Sin precio vigente por tipo',
            summary.missingPricePlansCount,
            summary.missingPriceProductsCount,
            summary.missingPriceServicesCount,
          )
        : null,
    },
  ];

  // Sin la zona de la empresa no se escribe la hora (nunca la del equipo).
  const readText =
    readAt && timeZone ? ` · Última lectura a las ${formatInstantTime(readAt, timeZone)}` : '';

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
