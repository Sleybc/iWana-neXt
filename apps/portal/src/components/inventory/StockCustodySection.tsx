'use client';

import { useId } from 'react';
import Link from 'next/link';
import { StockLocationType, type CustodySummaryRecord } from '@iwana/shared';
import {
  Avatar,
  Button,
  Card,
  CardContent,
  EmptyState,
  ErrorState,
  SkeletonBlock,
} from '@iwana/ui';
import { inventoryApi } from '@/lib/api-client';
import { stockLocationName } from './stock-existences';
import { useStockQuery } from './use-stock-query';
import { mobileUnitHref } from './mobile-units/mobile-unit-utils';

// Tope del servidor: con más técnicos se dice cuántos quedan fuera.
const CUSTODY_LIMIT = 100;
const DAY_MS = 86_400_000;

function heldSince(value: string | null): string {
  if (!value) return 'Sin fecha registrada';
  const days = Math.floor((Date.now() - new Date(value).getTime()) / DAY_MS);
  if (days <= 0) return 'Desde hoy';
  return days === 1 ? 'Hace 1 día' : `Hace ${days} días`;
}

interface StockCustodySectionProps {
  refreshKey: number;
  userLabelById?: Map<string, string> | undefined;
  canManage: boolean;
  onReturn: (record: CustodySummaryRecord) => void;
}

/** Lo que cada técnico tiene en su poder (contrato §3.21 «CustodyCard»). */
export function StockCustodySection({
  refreshKey,
  userLabelById,
  canManage,
  onReturn,
}: StockCustodySectionProps) {
  const headingId = useId();
  const custody = useStockQuery(
    () => inventoryApi.custodySummary({ limit: CUSTODY_LIMIT }),
    String(refreshKey),
  );
  const rows = custody.data?.data ?? [];
  const total = custody.data?.meta.total ?? rows.length;

  return (
    <section aria-labelledby={headingId} className="space-y-3">
      <div>
        <h3 id={headingId} className="text-lg font-semibold text-iwana-primary dark:text-white">
          En custodia de técnicos
        </h3>
        <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
          Lo que cada técnico tiene en su poder y desde cuándo. Pide la devolución con «Trasladar de
          vuelta».
        </p>
      </div>
      {custody.failed ? (
        <ErrorState
          message="No pudimos cargar la custodia."
          retryLabel="Reintentar"
          onRetry={custody.reload}
        />
      ) : (
        <div
          aria-live="polite"
          aria-busy={custody.loading}
          className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3"
        >
          {!custody.data ? (
            <>
              <SkeletonBlock className="h-40" />
              <SkeletonBlock className="h-40" />
            </>
          ) : rows.length === 0 ? (
            <div className="sm:col-span-2 xl:col-span-3">
              <EmptyState
                variant="block"
                title="Ningún técnico tiene existencias en custodia"
                message="Aparecen cuando entregas equipos o materiales a un técnico."
              />
            </div>
          ) : (
            rows.map((record) => {
              const name = stockLocationName(record, userLabelById);
              const titleId = `custody-${record.locationId}`;
              return (
                <article key={record.locationId} aria-labelledby={titleId}>
                  <Card>
                    <CardContent className="space-y-3">
                      <div className="flex items-center gap-3">
                        <Avatar shape="tile" size="md" name={name} labelledById={titleId} />
                        <h4
                          id={titleId}
                          className="min-w-0 truncate font-semibold text-iwana-primary dark:text-white"
                        >
                          {name}
                        </h4>
                      </div>
                      <dl className="grid grid-cols-2 gap-3 text-sm">
                        <div>
                          <dt className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                            Equipos con serial
                          </dt>
                          <dd className="font-mono tabular-nums">{record.serializedUnits}</dd>
                        </div>
                        <div>
                          <dt className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                            Materiales
                          </dt>
                          <dd>
                            {record.quantityProducts}{' '}
                            {record.quantityProducts === 1 ? 'producto' : 'productos'}
                          </dd>
                        </div>
                        <div className="col-span-2">
                          <dt className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                            Lo más antiguo
                          </dt>
                          <dd>{heldSince(record.oldestSince)}</dd>
                        </div>
                      </dl>
                      <div className="flex flex-wrap items-center gap-2">
                        {canManage ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            aria-label={`Trasladar de vuelta lo que tiene ${name}`}
                            onClick={() => onReturn(record)}
                          >
                            Trasladar de vuelta
                          </Button>
                        ) : null}
                        {record.type === StockLocationType.MOBILE_TECHNICIAN ? (
                          <Button asChild size="sm" variant="link">
                            <Link
                              href={mobileUnitHref(record.locationId)}
                              aria-label={`Ver la unidad de ${name}`}
                            >
                              Ver unidad
                            </Link>
                          </Button>
                        ) : null}
                      </div>
                    </CardContent>
                  </Card>
                </article>
              );
            })
          )}
        </div>
      )}
      {total > rows.length && rows.length > 0 ? (
        <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
          Mostrando {rows.length} de {total} técnicos.
        </p>
      ) : null}
    </section>
  );
}
