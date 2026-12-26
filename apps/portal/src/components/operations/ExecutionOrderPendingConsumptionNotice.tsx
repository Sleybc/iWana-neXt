'use client';

import { useEffect, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle, Button } from '@iwana/ui';
import type { ExecutionOrderItemUsage } from '@iwana/shared';
import { inventoryApi } from '@/lib/api-client';
import { isAwaitingInventory } from './execution-order-item-usage';

/** El consumo no trae el nombre del producto: se consulta, y sin él queda el genérico. */
function useItemNames(itemIds: string[], enabled: boolean): ReadonlyMap<string, string> {
  const [names, setNames] = useState<ReadonlyMap<string, string>>(new Map());
  const key = enabled ? [...new Set(itemIds)].sort().join(',') : '';

  useEffect(() => {
    if (!key) return;
    let current = true;
    void Promise.allSettled(key.split(',').map(async (id) => inventoryApi.getItem(id))).then(
      (results) => {
        if (!current) return;
        setNames(
          new Map(
            results.flatMap((result) =>
              result.status === 'fulfilled' && result.value?.name
                ? [[result.value.id, result.value.name] as const]
                : [],
            ),
          ),
        );
      },
    );
    return () => {
      current = false;
    };
  }, [key]);

  return names;
}

/** Aviso antes de cerrar: informa y no bloquea (ADR-068, punto 10). */
export function ExecutionOrderPendingConsumptionNotice({
  itemUsage,
  onRefresh,
  closing,
}: {
  itemUsage: ExecutionOrderItemUsage[];
  onRefresh?: (() => void | Promise<void>) | undefined;
  /** Abrir la OT no consulta inventario: los nombres se piden al empezar a cerrar. */
  closing: boolean;
}) {
  const pending = itemUsage.filter(isAwaitingInventory);
  const names = useItemNames(
    pending.map((usage) => usage.itemId),
    closing,
  );
  if (pending.length === 0) return null;

  return (
    <Alert
      variant="warning"
      icon={<AlertTriangle />}
      live="polite"
      className="min-w-0"
      action={
        onRefresh ? (
          <Button
            type="button"
            variant="secondary"
            className="min-h-11"
            onClick={() => void onRefresh()}
          >
            Actualizar estado
          </Button>
        ) : undefined
      }
    >
      <AlertTitle>Inventario aún no confirma este material</AlertTitle>
      <AlertDescription>
        <ul className="list-disc pl-4 [overflow-wrap:anywhere]">
          {pending.map((usage) => (
            <li key={usage.id}>
              {[
                names.get(usage.itemId) ?? 'Material registrado',
                usage.serial && `serial ${usage.serial}`,
              ]
                .filter(Boolean)
                .join(' · ')}
            </li>
          ))}
        </ul>
        <p className="mt-2">
          Si lo rechaza después de cerrar, ya no podrás corregirlo en esta orden: tendrás que crear
          una de seguimiento.
        </p>
      </AlertDescription>
    </Alert>
  );
}
