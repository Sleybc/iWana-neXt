import { EmptyState } from '@iwana/ui';
import {
  StockBalanceCondition,
  type MobileUnitContentGroup,
  type MobileUnitContentLine,
} from '@iwana/shared';
import { getStockBalanceConditionLabel } from '../inventory-labels';
import { contentKey, LIST, MUTED, quantityText } from './mobile-unit-utils';

const GROUPS: Array<[MobileUnitContentGroup, string]> = [
  ['EQUIPMENT', 'Equipos con serial'],
  ['MATERIAL', 'Materiales'],
  ['TOOL', 'Herramientas'],
];

export function contentDetail(line: MobileUnitContentLine): string {
  return [
    line.sku,
    line.lotNumber ? `Lote ${line.lotNumber}` : null,
    line.condition && line.condition !== StockBalanceCondition.NEW
      ? getStockBalanceConditionLabel(line.condition)
      : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** Lo que tiene una unidad, sin el vehículo. */
export function MobileUnitContents({ lines }: { lines: MobileUnitContentLine[] }) {
  const held = lines.filter((line) => !line.isVehicle);
  if (held.length === 0) {
    return (
      <EmptyState
        variant="block"
        size="compact"
        message="Esta unidad todavía no tiene equipos, materiales ni herramientas."
      />
    );
  }
  return (
    <div className="space-y-4">
      {GROUPS.map(([group, label]) => {
        const rows = held.filter((line) => line.group === group);
        if (rows.length === 0) return null;
        return (
          <section key={group} aria-label={label}>
            <h4 className="portal-eyebrow">
              {label} ({rows.length})
            </h4>
            <ul className={LIST}>
              {rows.map((line) => (
                <li key={contentKey(line)} className="flex flex-wrap justify-between gap-2 py-2">
                  <span className="min-w-0">
                    <span className="block text-sm font-medium">{line.itemName}</span>
                    <span className={`block text-xs ${MUTED}`}>{contentDetail(line)}</span>
                  </span>
                  <span className="font-mono text-sm tabular-nums">
                    {line.serialNumber ?? quantityText(line.quantity, line.unitOfMeasure)}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
