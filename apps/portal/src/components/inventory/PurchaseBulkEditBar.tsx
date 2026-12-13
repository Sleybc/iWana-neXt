'use client';

import { useState } from 'react';
import { Button, Card, CardContent, Input } from '@iwana/ui';
import { SupplierPicker } from './SupplierPicker';

interface PurchaseBulkEditBarProps {
  selectedCount: number;
  onApplyQuantity: (quantity: string) => void;
  onApplySupplier: (partyRefId: string, displayName: string) => void;
}

export function PurchaseBulkEditBar({
  selectedCount,
  onApplyQuantity,
  onApplySupplier,
}: PurchaseBulkEditBarProps) {
  const [bulkQuantity, setBulkQuantity] = useState('1');
  const [bulkSupplierRefId, setBulkSupplierRefId] = useState<string | null>(null);
  const [bulkSupplierName, setBulkSupplierName] = useState<string | null>(null);

  if (selectedCount === 0) {
    return null;
  }

  return (
    <Card variant="soft" density="compact">
      <CardContent className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium text-iwana-neutral-800 dark:text-iwana-neutral-300">
          {selectedCount} línea{selectedCount === 1 ? '' : 's'} seleccionada
          {selectedCount === 1 ? '' : 's'}
        </span>
        <div className="flex min-w-[180px] flex-1 items-end gap-2">
          <Input
            id="purchase-bulk-quantity"
            label="Cantidad masiva"
            value={bulkQuantity}
            onChange={(event) => setBulkQuantity(event.target.value)}
          />
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => onApplyQuantity(bulkQuantity)}
          >
            Aplicar cantidad
          </Button>
        </div>
        <div className="flex min-w-[240px] flex-[2] items-end gap-2">
          <div className="min-w-0 flex-1">
            <SupplierPicker
              label="Proveedor masivo"
              value={bulkSupplierRefId}
              selectedLabel={bulkSupplierName}
              onChange={(partyRefId, displayName) => {
                setBulkSupplierRefId(partyRefId);
                setBulkSupplierName(displayName);
              }}
            />
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={!bulkSupplierRefId}
            onClick={() => {
              if (!bulkSupplierRefId) {
                return;
              }

              onApplySupplier(bulkSupplierRefId, bulkSupplierName ?? '');
            }}
          >
            Aplicar proveedor
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
