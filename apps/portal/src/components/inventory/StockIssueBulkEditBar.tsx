'use client';

import { useState } from 'react';
import { Button, Card, Input } from '@iwana/ui';

interface StockIssueBulkEditBarProps {
  selectedCount: number;
  disabled?: boolean;
  onApplyQuantity: (quantity: string) => void;
}

export function StockIssueBulkEditBar({
  selectedCount,
  disabled = false,
  onApplyQuantity,
}: StockIssueBulkEditBarProps) {
  const [bulkQuantity, setBulkQuantity] = useState('1');

  if (selectedCount === 0) {
    return null;
  }

  return (
    <Card variant="soft" padding="none">
      <div className="flex flex-col gap-2 p-1 sm:flex-row sm:flex-wrap sm:items-center">
        <span className="px-3 py-2 text-sm font-medium text-iwana-neutral-800 dark:text-iwana-neutral-300">
          {selectedCount} línea{selectedCount === 1 ? '' : 's'} seleccionada
          {selectedCount === 1 ? '' : 's'}
        </span>
        <div className="flex min-w-[180px] flex-1 items-end gap-2">
          <Input
            id="issue-bulk-quantity"
            label="Cantidad masiva"
            value={bulkQuantity}
            disabled={disabled}
            onChange={(event) => setBulkQuantity(event.target.value)}
          />
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={disabled}
            onClick={() => onApplyQuantity(bulkQuantity)}
          >
            Aplicar cantidad
          </Button>
        </div>
      </div>
    </Card>
  );
}
