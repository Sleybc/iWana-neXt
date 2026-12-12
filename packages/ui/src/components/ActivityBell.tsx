'use client';

import * as React from 'react';
import { createPortal } from 'react-dom';
import { Bell, X } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from './Alert';
import {
  ActivityEventRow,
  ActivityEventRowSkeleton,
  type ActivityEventRowProps,
} from './ActivityEventRow';
import { Button } from './Button';
import { EmptyState } from './EmptyState';
import { overlayEdgeClassName } from './ModalLayer';
import { useLayerStack } from '../lib/layer-stack';
import { cn } from '../lib/utils';

/**
 * Campana «Actividad reciente» (contrato DS 2026-12-08 §3.26 «Campana» y §3.38, v2.34): `Button
 * secondary icon` con UN nombre que lleva el estado, y popover `role="dialog"` portalado con los
 * últimos eventos. Presentacional: la app decide el permiso (sin `audit.logs.read`, o con 403, NO la
 * monta), pide los datos, arma las filas con su mapa acción → icono y tono, y pone los textos propios.
 * No hay punto de color, número flotante ni «sin leer»: no existe leído / no leído.
 */

export type ActivityBellStatus = 'loading' | 'ready' | 'error';

export interface ActivityBellEvent extends ActivityEventRowProps {
  id: string;
}

export interface ActivityBellProps {
  /** Eventos ya sin consultas a datos personales; se muestran los 5 primeros. */
  events: readonly ActivityBellEvent[];
  status: ActivityBellStatus;
  /** Reintento del error de carga. */
  onRetry: () => void;
  /**
   * Estado abierto controlado: el shell lo cierra cuando abre la búsqueda (§3.38, una sola capa a la
   * vez). Sin `open` la campana lleva su propio estado.
   */
  open?: boolean | undefined;
  onOpenChange?: ((open: boolean) => void) | undefined;
  /** Destino de «Ver todo»: la pantalla «Historial de actividad» o «Registro de actividad». */
  viewAllHref: string;
  /** Nombre de la pantalla de destino; se lee tras «Ver todo» («Ver todo, Historial de actividad»). */
  viewAllDestination: string;
  /** Texto del vacío, por app (§3.38). */
  emptyDescription: string;
  emptyTitle?: string;
  errorTitle?: string;
  errorDescription?: string;
  retryLabel?: string;
  linkComponent?: React.ElementType;
  className?: string | undefined;
}

const MAX_EVENTS = 5;
const NAME = 'Actividad reciente';
const GAP = 8;

const countLabel = (n: number) => (n === 1 ? '1 evento reciente' : `${n} eventos recientes`);

const FOCUSABLE = 'button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';

function ActivityBell({
  events,
  status,
  onRetry,
  open: openProp,
  onOpenChange,
  viewAllHref,
  viewAllDestination,
  emptyDescription,
  emptyTitle = 'Sin actividad reciente',
  errorTitle = 'No pudimos cargar la actividad',
  errorDescription = 'Revisa tu conexión e inténtalo de nuevo. Si el problema continúa, avisa a soporte.',
  retryLabel = 'Reintentar',
  linkComponent: Link = 'a',
  className,
}: ActivityBellProps) {
  const [innerOpen, setInnerOpen] = React.useState(false);
  const open = openProp ?? innerOpen;
  const popoverId = React.useId();
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const popoverRef = React.useRef<HTMLDivElement>(null);

  const setOpen = React.useCallback(
    (next: boolean) => {
      setInnerOpen(next);
      onOpenChange?.(next);
    },
    [onOpenChange],
  );
  // Escape y «×» devuelven el foco al disparador; clic fuera, «Ver todo» y las filas no (§3.26).
  const close = React.useCallback(
    (returnFocus: boolean) => {
      setOpen(false);
      if (returnFocus) triggerRef.current?.focus();
    },
    [setOpen],
  );

  // Capa no modal: participa en Escape (solo la superior) sin candado de scroll; el foco de retorno
  // lo asegura `close(true)` porque el registro no lo devuelve a las capas `modal: false`.
  const { isTop } = useLayerStack(open, () => close(true), undefined, { modal: false });

  const visible = events.slice(0, MAX_EVENTS);
  const stateText =
    status === 'loading'
      ? 'cargando'
      : status === 'error'
        ? 'no se pudo cargar'
        : visible.length === 0
          ? 'sin eventos'
          : countLabel(visible.length);

  // Al abrir, el foco va al popover (ya en el DOM).
  React.useEffect(() => {
    if (open) popoverRef.current?.focus({ preventScroll: true });
  }, [open]);

  // Posición: bajo el botón a 8 px, al borde derecho de este y a 8 px de la ventana; alto máximo según
  // la ventana. Se recoloca al desplazar y al cambiar el tamaño.
  React.useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const trigger = triggerRef.current;
      const panel = popoverRef.current;
      if (!trigger || !panel) return;
      const rect = trigger.getBoundingClientRect();
      const viewportWidth = document.documentElement.clientWidth;
      const right = Math.max(
        GAP,
        Math.min(viewportWidth - rect.right, viewportWidth - GAP - panel.offsetWidth),
      );
      panel.style.top = `${rect.bottom + GAP}px`;
      panel.style.right = `${right}px`;
      panel.style.maxHeight = `${Math.max(0, window.innerHeight - rect.bottom - GAP * 2)}px`;
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, { capture: true, passive: true });
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, { capture: true });
    };
  }, [open, status, visible.length]);

  // Clic fuera: cierra sin mover el foco; solo si la campana es la capa superior.
  React.useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target || popoverRef.current?.contains(target) || triggerRef.current?.contains(target))
        return;
      if (isTop()) close(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open, close, isTop]);

  // Foco atrapado sin `aria-modal`: Tab y Shift+Tab rotan; sin nada enfocable, Tab no sale.
  const trapTab = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Tab') return;
    const panel = popoverRef.current;
    if (!panel) return;
    const items = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE));
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    if (!first || !last) {
      event.preventDefault();
    } else if (event.shiftKey && (active === first || active === panel)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  };

  // «Ver todo» y las filas con enlace navegan: cierran sin devolver el foco.
  const closeOnNavigate = (event: React.MouseEvent<HTMLDivElement>) => {
    if ((event.target as Element).closest('a[href]')) close(false);
  };

  const headerStatus =
    status === 'loading'
      ? 'Cargando…'
      : status === 'error'
        ? 'No se pudo cargar'
        : visible.length === 0
          ? 'Sin eventos'
          : countLabel(visible.length);

  const popover =
    open && typeof document !== 'undefined'
      ? createPortal(
          <div
            ref={popoverRef}
            id={popoverId}
            role="dialog"
            aria-label={NAME}
            tabIndex={-1}
            onKeyDown={trapTab}
            onClick={closeOnNavigate}
            className={cn(
              overlayEdgeClassName,
              'fixed z-(--z-popover) flex w-96 max-w-[calc(100vw-1rem)] flex-col rounded-2xl border bg-white p-0 text-iwana-neutral-800 shadow-iwana-overlay outline-none dark:bg-dark-surface-3 dark:text-iwana-neutral-300',
            )}
          >
            <div className="flex items-start gap-2 border-b border-line-subtle px-4 py-3">
              <div className="min-w-0 flex-1">
                <h2 className="text-base font-semibold text-iwana-primary dark:text-white/90">
                  {NAME}
                </h2>
                <p
                  role="status"
                  className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400"
                >
                  {headerStatus}
                </p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="Cerrar actividad reciente"
                className="-mr-2 shrink-0"
                onClick={() => close(true)}
              >
                <X aria-hidden="true" className="size-5" />
              </Button>
            </div>
            <div
              aria-busy={status === 'loading' || undefined}
              className="min-h-0 flex-1 overflow-y-auto px-4"
            >
              {status === 'loading' ? (
                <ul aria-hidden="true" className="divide-y divide-line-subtle">
                  {[0, 1, 2].map((key) => (
                    <ActivityEventRowSkeleton key={key} />
                  ))}
                </ul>
              ) : status === 'error' ? (
                <Alert variant="error" className="my-3">
                  <AlertTitle>{errorTitle}</AlertTitle>
                  <AlertDescription>{errorDescription}</AlertDescription>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    className="mt-3"
                    onClick={onRetry}
                  >
                    {retryLabel}
                  </Button>
                </Alert>
              ) : visible.length === 0 ? (
                <EmptyState variant="block" title={emptyTitle} message={emptyDescription} />
              ) : (
                <ul aria-label="Últimos eventos" className="divide-y divide-line-subtle">
                  {visible.map(({ id, ...row }) => (
                    <ActivityEventRow key={id} linkComponent={Link} {...row} />
                  ))}
                </ul>
              )}
            </div>
            <div className="border-t border-line-subtle px-4 py-3">
              <Button asChild variant="secondary" size="md" className="w-full">
                <Link href={viewAllHref}>
                  Ver todo<span className="sr-only">, {viewAllDestination}</span>
                </Link>
              </Button>
            </div>
          </div>,
          document.body,
        )
      : null;

  return (
    <>
      <Button
        ref={triggerRef}
        type="button"
        variant="secondary"
        size="icon"
        aria-label={`${NAME}, ${stateText}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={popoverId}
        className={cn('shrink-0', className)}
        onClick={() => setOpen(!open)}
      >
        <Bell aria-hidden="true" className="size-5" />
      </Button>
      {popover}
    </>
  );
}

export { ActivityBell };
