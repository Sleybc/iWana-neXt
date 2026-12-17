'use client';

import * as React from 'react';
import { Pencil, Repeat2, TriangleAlert } from 'lucide-react';
import { cn } from '../lib/utils';
import { DragHandle } from './DragHandle';
import { eventStateClasses } from './EventBlock';

/**
 * DraftEventBlock — el borrador de una visita nueva (contrato DS 2026-12-08 §3.19 y §3.41.14):
 * `group` con `tabIndex={0}`, nombre «{título}, {inicio} a {fin}» y `aria-keyshortcuts`.
 * Alt + ← → lo mueve 30 min, Alt + ↑ ↓ cambia de técnico y Alt + Mayús + ← → cambia la duración
 * en pasos de 30 min. Las callbacks pueden devolver un texto cuando el cambio topa un límite
 * («No se puede mover antes de las 07:00»): se anuncia.
 *
 * `variant="ghost"` (v2.49, «Reagendar visitas»): el fantasma de una visita guardada. Borde
 * discontinuo de 2 px `--color-focus` (con choque conocido, `error-600` / `error-400` más icono de
 * alerta, nunca solo color) y sin asas: no se pinta como el borrador de una visita nueva. El bloque
 * real no cambia hasta guardar.
 */
export const DRAFT_STEP_MINUTES = 30;

export interface DraftEventBlockProps extends Omit<
  React.HTMLAttributes<HTMLDivElement>,
  'title' | 'role' | 'tabIndex' | 'onKeyDown'
> {
  title: string;
  time: { start: string; end: string };
  /** Mueve el borrador `deltaMinutes` (± 30). Devuelve un texto si topa un límite. */
  onMove: (deltaMinutes: number) => string | void;
  /** Cambia de técnico: −1 el anterior, 1 el siguiente. */
  onChangeResource: (delta: -1 | 1) => string | void;
  /** Cambia la duración `deltaMinutes` (± 30). */
  onResize: (deltaMinutes: number) => string | void;
  /** Asas de arrastre con puntero fino (solo aquí, sobre el borrador). */
  onHandlePointerDown?:
    | ((edge: 'start' | 'end', event: React.PointerEvent<HTMLDivElement>) => void)
    | undefined;
  /** Semana estira el borde inferior (`vertical`); Día, el derecho. */
  orientation?: 'horizontal' | 'vertical' | undefined;
  /** Un límite («No se puede mover antes de las 07:00») va a la región viva estable de la rejilla. */
  onAnnounce?: ((text: string) => void) | undefined;
  /** Contenido adicional bajo el título (por ejemplo el motivo por el que no se puede confirmar). */
  children?: React.ReactNode;
  /** Acciones en el borde derecho («Confirmar agenda», «Quitar borrador»); el texto les deja sitio. */
  actions?: React.ReactNode;
  /** Con un arrastre en curso no se muestra la ayuda nativa (`title`). */
  dragging?: boolean;
  /** `draft`: visita nueva (defecto). `ghost`: fantasma de una visita guardada que se reagenda. */
  variant?: 'draft' | 'ghost' | undefined;
  /** Solo `ghost`: hay un choque conocido; borde de error e icono de alerta. */
  conflict?: boolean | undefined;
  /** Pinta las asas de arrastre (defecto sí); el fantasma de teclado no las lleva. */
  handles?: boolean | undefined;
  /**
   * Teclas de Alt: `day` (defecto) ← → mueven la hora y ↑ ↓ cambian de fila; `week` ↑ ↓ mueven la
   * hora y ← → cambian de día. Con Mayús cambian la duración (Día ← →, Semana ↑ ↓).
   */
  layout?: 'day' | 'week' | undefined;
}

const KEY_SHORTCUTS =
  'Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown Alt+Shift+ArrowLeft Alt+Shift+ArrowRight';

const DraftEventBlock = React.forwardRef<HTMLDivElement, DraftEventBlockProps>(
  (
    {
      title,
      time,
      onMove,
      onChangeResource,
      onResize,
      onAnnounce,
      onHandlePointerDown,
      orientation,
      className,
      children,
      actions,
      dragging = false,
      variant = 'draft',
      conflict = false,
      handles = true,
      layout = 'day',
      ...rest
    },
    ref,
  ) => {
    const { fill, bar, iconColor } = eventStateClasses('draft');
    const ghost = variant === 'ghost';

    const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
      // Solo el borrador: un Alt + flecha en un botón interno no se interpreta aquí.
      if (!event.altKey || event.target !== event.currentTarget) return;
      const horizontal = event.key === 'ArrowLeft' || event.key === 'ArrowRight';
      const vertical = event.key === 'ArrowUp' || event.key === 'ArrowDown';
      if (!horizontal && !vertical) return;
      event.preventDefault();
      const sign = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1;
      // Día: el eje de la hora es el horizontal; Semana: el vertical.
      const timeAxis = layout === 'week' ? vertical : horizontal;
      let limit: string | void;
      if (!timeAxis) {
        limit = onChangeResource(sign);
      } else if (event.shiftKey) {
        limit = onResize(sign * DRAFT_STEP_MINUTES);
      } else {
        limit = onMove(sign * DRAFT_STEP_MINUTES);
      }
      // El nuevo horario lo anuncia la rejilla (región estable); un límite se dice de inmediato.
      if (limit) onAnnounce?.(limit);
    };

    return (
      <div
        ref={ref}
        role="group"
        tabIndex={0}
        aria-label={`${title}, ${time.start} a ${time.end}`}
        // Sin ayuda nativa mientras se arrastra: taparía el borrador que sigue al puntero.
        title={dragging ? undefined : `${title}, ${time.start} a ${time.end}`}
        aria-keyshortcuts={KEY_SHORTCUTS}
        data-est={ghost ? 'ghost' : 'draft'}
        data-conflict={ghost && conflict ? 'true' : undefined}
        onKeyDown={handleKeyDown}
        className={cn(
          'relative h-full overflow-hidden rounded-lg py-0.5 pl-2.5 text-iwana-primary dark:text-white/90',
          actions ? 'pr-20' : 'pr-2',
          fill,
          ghost &&
            cn(
              'border-2 border-dashed',
              conflict ? 'border-error-600 dark:border-error-400' : 'border-focus',
            ),
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus',
          className,
        )}
        {...rest}
      >
        <span aria-hidden className={cn('absolute inset-y-0 left-0 w-1', bar)} />
        {/* Hora visible (mono) y título: se actualizan al moverlo y no dependen del lector de pantalla. */}
        <span className="flex items-center gap-1 font-mono text-xs font-medium tabular-nums">
          {ghost && conflict ? (
            <TriangleAlert
              aria-hidden
              className="size-3.5 shrink-0 text-error-700 dark:text-error-400"
            />
          ) : ghost ? (
            <Repeat2 aria-hidden className={cn('size-3.5 shrink-0', iconColor)} />
          ) : (
            <Pencil aria-hidden className={cn('size-3.5 shrink-0', iconColor)} />
          )}
          <span className="truncate">
            {time.start}–{time.end}
          </span>
        </span>
        <span className="block truncate text-xs font-semibold">{title}</span>
        {children}
        {actions ? (
          <span className="absolute top-1 right-3 z-10 flex items-center gap-0.5">{actions}</span>
        ) : null}
        {handles ? (
          <>
            <DragHandle
              edge="start"
              orientation={orientation}
              onPointerDown={(event) => onHandlePointerDown?.('start', event)}
            />
            <DragHandle
              edge="end"
              orientation={orientation}
              onPointerDown={(event) => onHandlePointerDown?.('end', event)}
            />
          </>
        ) : null}
      </div>
    );
  },
);
DraftEventBlock.displayName = 'DraftEventBlock';

export { DraftEventBlock };
