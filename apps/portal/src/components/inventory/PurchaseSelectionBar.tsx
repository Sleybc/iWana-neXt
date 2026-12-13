'use client';

import { Button, Card, CardContent } from '@iwana/ui';

interface PurchaseSelectionBarProps {
  count: number;
  disabled?: boolean;
  /** Etiqueta fija del CTA primario. */
  addLabel?: string;
  /** Resuelve la etiqueta del CTA según el conteo; tiene prioridad sobre el default. */
  resolveAddLabel?: (count: number) => string;
  onClear: () => void;
  onAdd: () => void;
}

function defaultResolveAddLabel(count: number): string {
  if (count === 0) {
    return 'Agregar al borrador';
  }

  return `Agregar ${count} producto${count === 1 ? '' : 's'}`;
}

export function PurchaseSelectionBar({
  count,
  disabled = false,
  addLabel,
  resolveAddLabel,
  onClear,
  onAdd,
}: PurchaseSelectionBarProps) {
  const primaryLabel =
    addLabel ?? (resolveAddLabel ? resolveAddLabel(count) : defaultResolveAddLabel(count));

  return (
    <Card variant="soft" density="compact" className="mt-3">
      <CardContent className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <span
          role="status"
          aria-live="polite"
          className="text-sm font-medium text-iwana-neutral-800 dark:text-iwana-neutral-300"
        >
          {count} productos seleccionados
        </span>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={onClear}
          disabled={count === 0}
        >
          Limpiar selección
        </Button>
        <Button type="button" size="sm" onClick={onAdd} disabled={disabled || count === 0}>
          {primaryLabel}
        </Button>
      </CardContent>
    </Card>
  );
}
