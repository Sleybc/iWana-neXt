'use client';

import { Badge, Button, Card, CardContent, EmptyState, ErrorState, SkeletonBlock } from '@iwana/ui';
import { inventoryApi } from '@/lib/api-client';
import { formatInventoryQuantity } from './inventory-labels';
import { formatAvailableStock } from './stock-existences';
import { useStockQuery } from './use-stock-query';

const LOW_STOCK_PREVIEW = 6;

interface LowStockListProps {
  /** Cambia cuando las existencias pudieron moverse: vuelve a leer. */
  refreshKey: number;
  onViewReplenishment: () => void;
}

/**
 * «Productos bajo mínimo» del resumen. Sale de la misma lectura que el indicador, no de las
 * sugerencias de reposición, para que las dos cifras coincidan.
 */
export function LowStockList({ refreshKey, onViewReplenishment }: LowStockListProps) {
  const list = useStockQuery(
    () => inventoryApi.stockOverview({ level: 'below-minimum', page: 1, limit: LOW_STOCK_PREVIEW }),
    String(refreshKey),
  );
  const rows = list.data?.data ?? [];
  const total = list.data?.meta.total ?? 0;

  return (
    <section className="space-y-3" aria-labelledby="overview-low-stock-heading">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3
          id="overview-low-stock-heading"
          className="text-sm font-semibold text-iwana-primary dark:text-white/90"
        >
          Productos bajo mínimo
        </h3>
        <Button
          type="button"
          variant="secondary"
          onClick={onViewReplenishment}
          data-testid="summary-replenishment-cta"
        >
          Ver reposición
        </Button>
      </div>
      {list.failed ? (
        <ErrorState
          message="No pudimos cargar los productos bajo mínimo."
          retryLabel="Reintentar"
          onRetry={list.reload}
        />
      ) : !list.data ? (
        <SkeletonBlock className="h-40" />
      ) : rows.length === 0 ? (
        <EmptyState
          variant="block"
          title="Sin alertas de reposición"
          message="El material disponible está por encima del mínimo definido."
        />
      ) : (
        <div className="space-y-2">
          {rows.map((row) => (
            <Card key={row.id} variant="soft" density="compact">
              {/* Con un nombre largo en pantalla estrecha, el nivel y la cifra pasan debajo. */}
              <CardContent className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-medium text-iwana-primary dark:text-white/90">{row.name}</p>
                  <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                    {`${row.sku} · mínimo ${formatInventoryQuantity(row.minimumStock)}`}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Badge variant="error">
                    {row.level === 'out' ? 'Sin disponible' : 'Bajo mínimo'}
                  </Badge>
                  <span className="text-sm font-medium tabular-nums text-iwana-neutral-800 dark:text-iwana-neutral-300">
                    {formatAvailableStock(row.available)}
                  </span>
                </div>
              </CardContent>
            </Card>
          ))}
          {total > rows.length ? (
            <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
              Mostrando {rows.length} de {total}.
            </p>
          ) : null}
        </div>
      )}
    </section>
  );
}
