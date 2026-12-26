'use client';

import { useCallback } from 'react';
import { Eye, FileText } from 'lucide-react';
import type { BillingSubscriberDocumentsSummary } from '@iwana/shared';
import { Badge, Button, EmptyState, TablePageSizeSelect } from '@iwana/ui';
import { formatBillingShortDate } from '@/components/crm/subscribers/billing-cycle-ui';
import { billingApi, type BillingDocumentsQuery } from '@/lib/api-client';
import { formatBillingMoney, PROTECTED_LABEL } from './billing-copy';
import { BillingRowCell, BillingRowMenu, type BillingRowAction } from './billing-row-actions';
import {
  BillingLoadState,
  BillingPager,
  BillingTable,
  useBillingLoad,
  BillingClientName,
} from './billing-ui';

const RESOURCE = { singular: 'cliente', plural: 'clientes' };

/**
 * Vista «Por cliente» de Facturas (usuario 2026-11-14): cuánto debe cada cliente, cuántas
 * facturas tiene vencidas y desde cuándo, con los mismos filtros de la lista. La API pagina por
 * cliente, así que la suma de cada uno incluye todas sus facturas que cumplen el filtro.
 */
export function BillingDocumentsBySubscriber({
  query,
  limitOptions,
  filtered,
  onPage,
  onPageSize,
  onShowDocuments,
  onClearFilters,
}: {
  query: Omit<BillingDocumentsQuery, 'subscriberId'>;
  limitOptions: readonly number[];
  filtered: boolean;
  onPage: (page: number) => void;
  onPageSize: (size: number) => void;
  /** Pasa a la vista por factura filtrada por ese cliente. */
  onShowDocuments: (summary: BillingSubscriberDocumentsSummary) => void;
  onClearFilters: () => void;
}) {
  const queryKey = JSON.stringify(query);
  const load = useCallback(
    () => billingApi.documentsBySubscriber(JSON.parse(queryKey) as typeof query),
    [queryKey],
  );
  const { data, loading, error, reload } = useBillingLoad(load);

  return (
    <>
      <BillingLoadState loading={loading} error={error} onRetry={reload} />
      {data?.data.length ? (
        <>
          <div className="flex justify-end">
            <TablePageSizeSelect
              value={query.limit ?? 20}
              options={limitOptions}
              onChange={onPageSize}
            />
          </div>
          <BillingTable
            label="Facturas por cliente"
            columns={[
              'Cliente',
              'Facturas',
              'Vencidas',
              'Vence desde',
              'Total',
              'Saldo',
              'Acciones',
            ]}
            alignEnd={['Facturas', 'Vencidas', 'Total', 'Saldo']}
            cards={{ label: 'Facturas por cliente', title: 'Cliente', actions: 'Acciones' }}
            rows={data.data.map((summary) => {
              const name = summary.buyerProtected
                ? PROTECTED_LABEL
                : (summary.displayName ?? 'No disponible');
              const ficha = summary.buyerProtected
                ? null
                : `/dashboard/crm/subscribers/${encodeURIComponent(summary.subscriberId)}?tab=facturacion&sub=facturas`;
              const actions: BillingRowAction[] = [
                {
                  text: 'Ver facturas',
                  label: `Ver las facturas de ${name}`,
                  icon: FileText,
                  run: () => onShowDocuments(summary),
                },
              ];
              if (ficha)
                actions.push({
                  text: 'Abrir ficha',
                  label: `Abrir la ficha de ${name}`,
                  icon: Eye,
                  href: ficha,
                });
              return {
                id: summary.subscriberId,
                cells: [
                  // En la tarjeta móvil el nombre se lee completo, en las líneas que necesite.
                  <div className="md:min-w-40 @max-[64rem]/billing-table:[&_*]:text-xs @max-[64rem]/billing-table:[&_*]:leading-4">
                    <BillingClientName name={name} href={ficha} />
                  </div>,
                  summary.documentCount,
                  summary.overdueCount ? (
                    <Badge variant="warning">{summary.overdueCount}</Badge>
                  ) : (
                    '0'
                  ),
                  summary.oldestPendingDueDate
                    ? formatBillingShortDate(summary.oldestPendingDueDate)
                    : '—',
                  formatBillingMoney(summary.total),
                  <span className="font-semibold">
                    {formatBillingMoney(summary.pendingAmount)}
                  </span>,
                  <BillingRowCell
                    fit="byClient"
                    moreLabel={`Más acciones de ${name}`}
                    actions={actions}
                  />,
                ],
                cardActions: (
                  <BillingRowMenu moreLabel={`Más acciones de ${name}`} actions={actions} />
                ),
              };
            })}
          />
          <BillingPager meta={data.meta} resource={RESOURCE} onPage={onPage} />
        </>
      ) : data ? (
        <EmptyState
          variant="embedded"
          title={filtered ? 'No encontramos clientes con estos filtros' : 'Aún no hay facturas'}
          message={
            filtered
              ? 'Ajusta los filtros para ampliar la búsqueda.'
              : 'Las facturas aparecerán aquí cuando generes la primera o se ejecute el proceso diario.'
          }
          {...(filtered
            ? {
                action: (
                  <Button size="lg" variant="secondary" onClick={onClearFilters}>
                    Limpiar filtros
                  </Button>
                ),
              }
            : {})}
        />
      ) : null}
    </>
  );
}
