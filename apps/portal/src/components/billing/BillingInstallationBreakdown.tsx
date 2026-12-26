import { useId } from 'react';
import {
  getInventoryUnitOfMeasureLabel,
  type BillingDocumentInstallationBreakdown,
  type BillingInstallationBreakdownItem,
} from '@iwana/shared';
import { Badge, Card, CardContent } from '@iwana/ui';
import { formatBillingMoney, INSTALLATION_VALUE_SOURCES } from './billing-copy';
import { BillingTable } from './billing-ui';

/** «UND» es la unidad de respaldo del cálculo; se muestra como unidad del catálogo. */
function unitLabel(code: string): string {
  return getInventoryUnitOfMeasureLabel(code === 'UND' || !code ? 'UNIT' : code);
}

const closedAtFormat = new Intl.DateTimeFormat('es-CO', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});

function formatQuantity(quantity: string): string {
  return Number(quantity).toLocaleString('es-CO', { maximumFractionDigits: 2 });
}

function itemsWithoutValueNote(count: number): string {
  return count === 1
    ? '1 ítem no tiene un valor disponible y no suma en el valor real.'
    : `${count} ítems no tienen un valor disponible y no suman en el valor real.`;
}

/**
 * Valor real de la instalación (spec MOD14 2026-11-13 R3, R4): materiales y equipos que el técnico
 * registró en la OT, con su valor de referencia congelado. Es informativo: no cambia el total.
 */
export function BillingInstallationBreakdown({
  breakdown,
}: {
  breakdown: BillingDocumentInstallationBreakdown;
}) {
  const headingId = useId();
  // Sin ningún ítem valorado, la suma es 0 pero no es el valor de la instalación.
  const noItemHasValue =
    breakdown.items.length > 0 && breakdown.items.every((item) => item.referenceValue == null);
  const orders = breakdown.executionOrders
    .map(
      (order) =>
        `${order.executionOrderNumber} (cerrada el ${closedAtFormat.format(new Date(order.closedAt))})`,
    )
    .join(', ');
  return (
    <section aria-labelledby={headingId} className="space-y-3">
      <div className="space-y-1">
        <h3 id={headingId} className="text-sm font-semibold">
          Valor real de la instalación (informativo, no se cobra)
        </h3>
        <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
          Materiales y equipos registrados en{' '}
          {breakdown.executionOrders.length === 1 ? 'la orden' : 'las órdenes'} {orders}. No cambia
          el total de la factura.
        </p>
      </div>
      {breakdown.items.length ? (
        <BillingTable
          label="Materiales y equipos de la instalación"
          columns={['Descripción', 'Cantidad', 'Unidad', 'Valor unitario', 'Total']}
          rows={breakdown.items.map((item) => ({
            id: `${item.executionOrderNumber}-${item.position}`,
            cells: [
              <ItemDescription item={item} serialsProtected={breakdown.serialsProtected} />,
              formatQuantity(item.quantity),
              unitLabel(item.unitOfMeasure),
              item.unitReferenceValue == null ? (
                INSTALLATION_VALUE_SOURCES.SIN_VALOR
              ) : (
                <div className="space-y-0.5">
                  <p>{formatBillingMoney(item.unitReferenceValue)}</p>
                  <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                    {INSTALLATION_VALUE_SOURCES[item.valueSource]}
                  </p>
                </div>
              ),
              item.referenceValue == null ? '—' : formatBillingMoney(item.referenceValue),
            ],
          }))}
        />
      ) : (
        <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
          La orden no registró materiales ni equipos.
        </p>
      )}
      <div className="grid gap-2 text-sm sm:grid-cols-2">
        <Card variant="outline" density="compact">
          <CardContent>
            <dl>
              <dt className="font-medium">Valor real</dt>
              <dd className="tabular-nums text-base font-semibold">
                {noItemHasValue
                  ? INSTALLATION_VALUE_SOURCES.SIN_VALOR
                  : formatBillingMoney(breakdown.realValue)}
              </dd>
            </dl>
          </CardContent>
        </Card>
        <Card variant="outline" density="compact">
          <CardContent>
            <dl>
              <dt className="font-medium">Valor cobrado</dt>
              <dd className="tabular-nums text-base font-semibold">
                {formatBillingMoney(breakdown.chargedValue)}
              </dd>
            </dl>
          </CardContent>
        </Card>
      </div>
      {breakdown.itemsWithoutValue > 0 ? (
        <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
          {itemsWithoutValueNote(breakdown.itemsWithoutValue)}
        </p>
      ) : null}
      {breakdown.items.some((item) => item.isLoan) ? (
        <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
          Los equipos en comodato se devuelven al terminar el servicio; si tienen valor disponible,
          suman en el valor real.
        </p>
      ) : null}
      {breakdown.serialsProtected ? (
        <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
          Los seriales no se muestran porque los datos del titular están protegidos.
        </p>
      ) : null}
    </section>
  );
}

function ItemDescription({
  item,
  serialsProtected,
}: {
  item: BillingInstallationBreakdownItem;
  serialsProtected: boolean;
}) {
  return (
    <div className="space-y-0.5 whitespace-normal">
      <p>
        {item.description}
        {item.isLoan ? (
          <>
            {' '}
            <Badge variant="info">En comodato</Badge>
          </>
        ) : null}
      </p>
      {!serialsProtected && item.serialNumbers.length ? (
        <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
          {item.serialNumbers.length === 1 ? 'Serial' : 'Seriales'}: {item.serialNumbers.join(', ')}
        </p>
      ) : null}
    </div>
  );
}
