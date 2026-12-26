'use client';

import {
  Button,
  Card,
  Input,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@iwana/ui';
import { formatInventoryQuantity } from './inventory-labels';
import { typedNumberError } from './decimal-cents';

export interface CounterPurchaseLineDraft {
  id: string;
  itemId: string;
  sku: string;
  name: string;
  quantityReceived: string;
  unitCost: string;
  serialNumbers: string;
  requiresSerials: boolean;
}

/** Línea con lo que se calcula a partir del maestro del producto. */
export interface CounterPurchaseLineView extends CounterPurchaseLineDraft {
  /** Un serial por unidad base; `null` si no se puede calcular en pantalla. */
  expectedSerials: number | null;
  equivalence: string | null;
}

function serialHint({ expectedSerials, equivalence }: CounterPurchaseLineView): string {
  if (expectedSerials === null) {
    return 'Indica un serial por cada unidad base.';
  }
  const hint = `Indica ${formatInventoryQuantity(String(expectedSerials))} serial${expectedSerials === 1 ? '' : 'es'}`;
  return equivalence ? `${hint} (${equivalence}).` : `${hint}.`;
}

interface CounterPurchaseLinesTableProps {
  lines: CounterPurchaseLineView[];
  onQuantityChange: (lineId: string, value: string) => void;
  onUnitCostChange: (lineId: string, value: string) => void;
  onSerialNumbersChange: (lineId: string, value: string) => void;
  onRemove: (lineId: string) => void;
}

export function CounterPurchaseLinesTable({
  lines,
  onQuantityChange,
  onUnitCostChange,
  onSerialNumbersChange,
  onRemove,
}: CounterPurchaseLinesTableProps) {
  return (
    <Card padding="none" className="overflow-hidden">
      <Table caption="Líneas de la compra de mostrador" wide>
        <TableHeader>
          <TableRow>
            <TableHead>Producto</TableHead>
            <TableHead>Cantidad</TableHead>
            <TableHead>Costo unitario (sin impuestos)</TableHead>
            <TableHead>Seriales</TableHead>
            <TableHead>
              <span className="sr-only">Acción</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {lines.map((line) => (
            <TableRow key={line.id}>
              <TableCell>
                <p className="font-medium">{line.name}</p>
                <p className="mt-0.5 font-mono text-xs tabular-nums text-iwana-neutral-700 dark:text-iwana-neutral-400">
                  {line.sku}
                </p>
              </TableCell>
              <TableCell>
                <Input
                  id={`counter-line-qty-${line.id}`}
                  aria-label={`Cantidad de ${line.name}`}
                  type="number"
                  min="0.01"
                  step="0.01"
                  value={line.quantityReceived}
                  error={typedNumberError(line.quantityReceived)}
                  onChange={(event) => onQuantityChange(line.id, event.target.value)}
                  containerClassName="min-w-28"
                />
              </TableCell>
              <TableCell>
                <Input
                  id={`counter-line-cost-${line.id}`}
                  aria-label={`Costo unitario (sin impuestos) de ${line.name}`}
                  type="number"
                  min="0"
                  step="0.01"
                  value={line.unitCost}
                  error={typedNumberError(line.unitCost)}
                  onChange={(event) => onUnitCostChange(line.id, event.target.value)}
                  containerClassName="min-w-32"
                />
              </TableCell>
              <TableCell>
                {line.requiresSerials ? (
                  <Input
                    id={`counter-line-serials-${line.id}`}
                    aria-label={`Seriales de ${line.name}`}
                    value={line.serialNumbers}
                    onChange={(event) => onSerialNumbersChange(line.id, event.target.value)}
                    placeholder="Separados por coma"
                    helperText={serialHint(line)}
                    containerClassName="min-w-48"
                  />
                ) : (
                  <span className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                    No aplica
                  </span>
                )}
              </TableCell>
              <TableCell className="text-right">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => onRemove(line.id)}
                >
                  Quitar
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Card>
  );
}
