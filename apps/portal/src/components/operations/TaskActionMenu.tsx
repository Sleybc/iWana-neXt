// «Más acciones» del detalle (contrato DS §3.28). El disparador va en el pie del panel y el
// contenido en su cuerpo, para que el portal quede dentro del diálogo; comparten el `DropdownMenu`
// que envuelve al panel.
'use client';

import { useEffect, useRef, type KeyboardEvent, type RefObject } from 'react';
import { ChevronDown } from 'lucide-react';
import {
  Button,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@iwana/ui';
import { TaskStatus } from '@iwana/shared';
import { TASK_TRANSITION_LABELS, type TaskAction } from './task-detail-actions';

const MENU_ID = 'task-actions-menu';

const OTHER_LABELS = {
  openOrder: 'Abrir orden',
  requestVisit: 'Pedir visita',
  edit: 'Editar',
  reassign: 'Reasignar',
} as const;

function itemTone(to: TaskStatus) {
  if (to === TaskStatus.RESOLVED) return 'success' as const;
  if (to === TaskStatus.BLOCKED) return 'warning' as const;
  return 'default' as const;
}

interface MenuControl {
  open: boolean;
  onClose: () => void;
  triggerRef: RefObject<HTMLButtonElement | null>;
}

/** Tab cierra el menú y devuelve el foco al botón, sin llegar a la trampa del panel. Escape ya
 *  lo resuelve `DropdownMenu`. */
function closeOnKey(event: KeyboardEvent, { open, onClose, triggerRef }: MenuControl) {
  if (!open || event.key !== 'Tab') return;
  event.preventDefault();
  event.stopPropagation();
  onClose();
  triggerRef.current?.focus();
}

export function TaskActionMenuTrigger({ busy, ...control }: MenuControl & { busy: boolean }) {
  return (
    <DropdownMenuTrigger
      asChild
      ref={control.triggerRef}
      onClick={(event) => {
        if (busy) event.preventDefault();
      }}
      onKeyDown={(event) => {
        if (busy) event.preventDefault();
        else closeOnKey(event, control);
      }}
    >
      <Button
        type="button"
        variant="secondary"
        aria-controls={control.open ? MENU_ID : undefined}
        aria-busy={busy || undefined}
        aria-disabled={busy || undefined}
      >
        Más acciones
        <ChevronDown aria-hidden="true" />
      </Button>
    </DropdownMenuTrigger>
  );
}

export function TaskActionMenuContent({
  actions,
  canCancel,
  onSelect,
  ...control
}: MenuControl & {
  actions: TaskAction[];
  canCancel: boolean;
  onSelect: (action: TaskAction) => void;
}) {
  const menuRef = useRef<HTMLDivElement>(null);

  // Al abrir, el foco va al primer ítem.
  useEffect(() => {
    if (!control.open) return undefined;
    const frame = window.requestAnimationFrame(() => {
      menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [control.open]);

  return (
    <DropdownMenuContent
      ref={menuRef}
      id={MENU_ID}
      aria-label="Más acciones"
      width="w-64"
      // Fuera del flujo también mientras mide: si no, empuja el pie.
      className="fixed"
      onKeyDown={(event) => closeOnKey(event, control)}
    >
      {actions.map((action) => (
        <DropdownMenuItem
          key={action.kind === 'transition' ? action.to : action.kind}
          variant={action.kind === 'transition' ? itemTone(action.to) : 'default'}
          onClick={() => onSelect(action)}
        >
          {action.kind === 'transition'
            ? TASK_TRANSITION_LABELS[action.to]
            : OTHER_LABELS[action.kind]}
        </DropdownMenuItem>
      ))}
      {canCancel ? (
        <>
          {actions.length > 0 ? <DropdownMenuSeparator /> : null}
          <DropdownMenuItem
            variant="danger"
            onClick={() => onSelect({ kind: 'transition', to: TaskStatus.CANCELLED })}
          >
            {TASK_TRANSITION_LABELS[TaskStatus.CANCELLED]}
          </DropdownMenuItem>
        </>
      ) : null}
    </DropdownMenuContent>
  );
}
