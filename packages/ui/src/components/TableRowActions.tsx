// packages/ui/src/components/TableRowActions.tsx
'use client';

import * as React from 'react';
import { Loader2, MoreHorizontal } from 'lucide-react';
import { Button } from './Button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from './DropdownMenu';

export interface TableRowActionsProps {
  /**
   * Única acción visible de la fila (`Button variant="secondary" size="sm"` con su `aria-label`,
   * p. ej. «Cambiar plan de Ana Pérez»). También debe estar en el menú: la tarjeta móvil solo
   * muestra el «⋯» (§3.12).
   */
  action?: React.ReactNode;
  /** Nombre accesible del «⋯» con la fila nombrada: «Más acciones de Ana Pérez». */
  moreLabel: string;
  /** `DropdownMenuItem` y `DropdownMenuSeparator` de la fila. */
  children: React.ReactNode;
  /** Sin permiso para ninguna acción en el menú: el «⋯» queda `disabled`. */
  disabled?: boolean;
  /**
   * Una acción de la fila está en curso: el «⋯» gira y lleva `aria-busy`. No se deshabilita:
   * conserva el foco y el menú se puede abrir.
   */
  busy?: boolean;
}

/**
 * Acciones de una fila (§3.12 «RowActions»): una acción visible y un menú «⋯». Nunca acciones
 * solo visibles en hover. Elegir un ítem devuelve el foco al «⋯» (si la acción quita la fila de
 * la vista, la pantalla mueve el foco al cuerpo del listado); `Esc` lo devuelve el menú, y un
 * clic fuera cierra sin mover el foco.
 */
function TableRowActions({ action, moreLabel, children, disabled, busy }: TableRowActionsProps) {
  const [open, setOpen] = React.useState(false);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const menuRef = React.useRef<HTMLDivElement | null>(null);
  const returnFocusRef = React.useRef(false);

  // Foco al primer ítem al abrir (§3.12): `DropdownMenu` solo lo da con las flechas.
  React.useEffect(() => {
    if (!open) return;
    const frame = window.requestAnimationFrame(() =>
      menuRef.current
        ?.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled):not([aria-disabled="true"])')
        ?.focus(),
    );
    return () => window.cancelAnimationFrame(frame);
  }, [open]);

  return (
    <div className="flex items-center justify-end gap-1">
      {action}
      <DropdownMenu
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next && returnFocusRef.current) {
            returnFocusRef.current = false;
            window.requestAnimationFrame(() => triggerRef.current?.focus());
          }
        }}
      >
        <DropdownMenuTrigger asChild>
          <Button
            ref={triggerRef}
            variant="ghost"
            size="icon-sm"
            aria-label={moreLabel}
            aria-busy={busy || undefined}
            disabled={disabled}
          >
            {busy ? (
              <Loader2 className="animate-spin" aria-hidden="true" />
            ) : (
              <MoreHorizontal aria-hidden="true" />
            )}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          ref={menuRef}
          onClickCapture={(event) => {
            if ((event.target as Element).closest('[role="menuitem"]'))
              returnFocusRef.current = true;
          }}
        >
          {children}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
TableRowActions.displayName = 'TableRowActions';

export { TableRowActions };
