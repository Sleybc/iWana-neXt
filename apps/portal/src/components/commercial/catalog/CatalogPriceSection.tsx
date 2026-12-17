'use client';

import { useCallback, useEffect, useId, useState } from 'react';
import {
  Button,
  DataList,
  DataListItem,
  Money,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  SkeletonBlock,
} from '@iwana/ui';
import { CustomerSegment } from '@iwana/shared';
import { commercialApi, type CommercialPriceHistoryEntry } from '@/lib/api-client';
import { formatInstantDate } from '@/components/commercial/commercial-validity';
import { MissingCurrentPriceBadge } from '@/components/commercial/catalog/MissingCurrentPriceBadge';
import {
  CATALOG_KIND_LABELS,
  type CatalogKind,
} from '@/components/commercial/catalog/catalog-copy';

function dateText(iso: string, timeZone: string | null): string {
  return timeZone ? formatInstantDate(iso, timeZone) : 'Fecha no disponible';
}

/** Precio base (registro residencial, válido para todos los clientes), del más reciente al más antiguo y con un único «Vigente». */
export function residentialPriceRows(
  entries: readonly CommercialPriceHistoryEntry[],
): Array<CommercialPriceHistoryEntry & { current: boolean }> {
  const rows = entries
    .filter((entry) => entry.customerSegment === CustomerSegment.RESIDENTIAL)
    .sort((a, b) => b.validFrom.localeCompare(a.validFrom));
  const currentId = rows.find((row) => row.isCurrent)?.id;
  return rows.map((row) => ({ ...row, current: row.id === currentId }));
}

interface CatalogPriceBlockProps {
  kind: CatalogKind;
  amount: number | null;
  /** «Vigente desde»: el inicio del precio vigente, si ya se leyó el historial. */
  since: string | null;
  timeZone: string | null;
  /** `commercial.pricing.manage`: sin ella el importe se ve y el botón no se pinta. */
  canChange: boolean;
  onChange: () => void;
}

/** Bloque de precio del panel: importe grande y «Cambiar precio» o, sin ninguno, «Definir precio». */
export function CatalogPriceBlock({
  kind,
  amount,
  since,
  timeZone,
  canChange,
  onChange,
}: CatalogPriceBlockProps) {
  return (
    <section
      aria-label={CATALOG_KIND_LABELS[kind].priceLabel}
      className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line p-4"
    >
      <div className="min-w-0 space-y-1">
        <p className="portal-eyebrow-muted">{CATALOG_KIND_LABELS[kind].priceLabel}</p>
        {amount == null ? (
          <MissingCurrentPriceBadge />
        ) : (
          <>
            <Money value={amount} bold className="block text-2xl" />
            {since ? (
              <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                {timeZone
                  ? `Vigente desde el ${formatInstantDate(since, timeZone)}`
                  : 'Fecha de inicio no disponible'}
              </p>
            ) : null}
          </>
        )}
      </div>
      {canChange ? (
        <Button type="button" variant="secondary" onClick={onChange}>
          {amount == null ? 'Definir precio' : 'Cambiar precio'}
        </Button>
      ) : null}
    </section>
  );
}

interface CatalogPriceHistoryProps {
  itemId: string;
  name: string;
  /** Solo los planes tienen cargo de instalación. */
  kind: CatalogKind;
  timeZone: string | null;
  /** Cambia tras guardar un precio: el historial se vuelve a pedir. */
  refreshKey?: number;
  /** Entrega el inicio del precio vigente al bloque de precio. */
  onCurrentSince?: ((iso: string | null) => void) | undefined;
}

/** Historial de precios (`commercial.prices.read`): el padre no lo monta sin la clave, así que no se pide. */
export function CatalogPriceHistory({
  itemId,
  name,
  kind,
  timeZone,
  refreshKey = 0,
  onCurrentSince,
}: CatalogPriceHistoryProps) {
  const captionId = useId();
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [rows, setRows] = useState<ReturnType<typeof residentialPriceRows>>([]);

  const load = useCallback(async () => {
    setState('loading');
    try {
      const next = residentialPriceRows(await commercialApi.getPriceHistory(itemId));
      setRows(next);
      onCurrentSince?.(next.find((row) => row.current)?.validFrom ?? null);
      setState('ready');
    } catch {
      setState('error');
    }
  }, [itemId, onCurrentSince]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const withInstallation = kind === 'plan';

  return (
    <section className="space-y-2" aria-labelledby={`${captionId}-title`}>
      <div>
        <h3 id={`${captionId}-title`} className="text-sm font-semibold">
          Historial de precios
        </h3>
        <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
          Precio para todos los clientes, sin IVA.
        </p>
      </div>
      {state === 'loading' ? (
        <div aria-busy="true">
          <SkeletonBlock className="h-24 rounded-xl" />
        </div>
      ) : state === 'error' ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p role="alert" className="text-sm font-medium text-error-700 dark:text-error-400">
            No pudimos cargar el historial de precios.
          </p>
          <Button type="button" variant="secondary" size="sm" onClick={() => void load()}>
            Volver a cargar
          </Button>
        </div>
      ) : rows.length === 0 ? (
        <p className="text-sm">Aún no hay precios registrados.</p>
      ) : (
        <>
          <span id={captionId} className="sr-only">
            Historial de precios de {name}
          </span>
          <Table
            caption={`Historial de precios de ${name}`}
            density="compact"
            fixedColumn="narrow"
            regionLabelledBy={captionId}
            className="max-md:hidden"
          >
            <TableHeader>
              <TableRow>
                <TableHead fixed align="right">
                  Precio
                </TableHead>
                {withInstallation ? <TableHead align="right">Instalación</TableHead> : null}
                <TableHead>Desde</TableHead>
                <TableHead>Hasta</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.id}>
                  <TableCell fixed numeric>
                    <Money value={Number(row.basePrice)} bold />
                  </TableCell>
                  {withInstallation ? (
                    <TableCell numeric>
                      {Number(row.installationFee) === 0 ? (
                        'Sin cargo'
                      ) : (
                        <Money value={Number(row.installationFee)} />
                      )}
                    </TableCell>
                  ) : null}
                  <TableCell>{dateText(row.validFrom, timeZone)}</TableCell>
                  <TableCell>
                    {row.current ? 'Vigente' : row.validTo ? dateText(row.validTo, timeZone) : '—'}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>

          <div className="md:hidden">
            <DataList label={`Historial de precios de ${name}`}>
              {rows.map((row) => (
                <DataListItem
                  key={row.id}
                  title={<Money value={Number(row.basePrice)} bold />}
                  fields={[
                    ...(withInstallation
                      ? [
                          {
                            label: 'Instalación',
                            value:
                              Number(row.installationFee) === 0 ? (
                                'Sin cargo'
                              ) : (
                                <Money value={Number(row.installationFee)} />
                              ),
                          },
                        ]
                      : []),
                    { label: 'Desde', value: dateText(row.validFrom, timeZone) },
                    {
                      label: 'Hasta',
                      value: row.current
                        ? 'Vigente'
                        : row.validTo
                          ? dateText(row.validTo, timeZone)
                          : '—',
                    },
                  ]}
                />
              ))}
            </DataList>
          </div>
        </>
      )}
    </section>
  );
}
