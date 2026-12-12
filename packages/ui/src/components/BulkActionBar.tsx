// packages/ui/src/components/BulkActionBar.tsx
'use client';

import * as React from 'react';
import { cn } from '../lib/utils';
import { Button } from './Button';
import type { TableResource } from './Table';

export interface BulkActionBarProps {
  /** Registros seleccionados en total (la selección se conserva entre páginas, §3.15). */
  count: number;
  resource: TableResource;
  /** Acciones en bloque: `Button` `secondary` o `softDestructive` de tamaño `sm`. */
  children: React.ReactNode;
  /** «Deseleccionar»: la pantalla limpia la selección y mueve el foco a la casilla maestra. */
  onClear: () => void;
  className?: string;
}

/**
 * Barra de acciones en bloque (contrato DS 2026-12-08 §3.15 «BulkActionBar»). Pegada bajo el
 * `TopHeader` (`--portal-sticky-offset`) con fondo opaco, solo con selección; sin permiso de
 * acción masiva la pantalla no la renderiza. El anuncio `role="status"` vive **fuera** de la barra
 * y siempre en el árbol, porque un `status` que aparece ya con texto no se anuncia de forma fiable.
 * La acción destructiva abre un `ConfirmDialog` (la pantalla); el padre del `Card` no lleva
 * `overflow-hidden` o la barra deja de fijarse (§2.12 regla a).
 */
function BulkActionBar({ count, resource, children, onClear, className }: BulkActionBarProps) {
  const [announcement, setAnnouncement] = React.useState('');
  const hadSelection = React.useRef(false);

  const selected = resource.feminine ? 'seleccionadas' : 'seleccionados';
  const noun = count === 1 ? resource.singular : resource.plural;
  const participle = count === 1 ? selected.slice(0, -1) : selected;

  React.useEffect(() => {
    if (count > 0) {
      hadSelection.current = true;
      setAnnouncement(`${count} ${noun} ${participle}. Acciones en bloque disponibles.`);
    } else {
      setAnnouncement(hadSelection.current ? 'Selección borrada.' : '');
      hadSelection.current = false;
    }
  }, [count, noun, participle]);

  return (
    <>
      <p role="status" className="sr-only">
        {announcement}
      </p>
      <div
        role="toolbar"
        aria-label={`Acciones sobre ${resource.feminine ? 'las' : 'los'} ${resource.plural} ${selected}`}
        hidden={count <= 0}
        className={cn(
          'sticky top-(--portal-sticky-offset) z-(--z-sticky) flex flex-wrap items-center gap-x-4 gap-y-2 border-y border-line bg-iwana-primary-50 px-4 py-2 md:px-5 dark:bg-dark-surface-4',
          className,
        )}
      >
        <span
          aria-hidden="true"
          className="order-1 text-sm font-semibold text-iwana-primary dark:text-white/90"
        >
          {count} {participle}
        </span>
        <div className="order-3 flex flex-wrap items-center gap-2 sm:order-2">{children}</div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="order-2 ml-auto sm:order-3"
          onClick={onClear}
        >
          Deseleccionar
        </Button>
      </div>
    </>
  );
}
BulkActionBar.displayName = 'BulkActionBar';

export { BulkActionBar };
