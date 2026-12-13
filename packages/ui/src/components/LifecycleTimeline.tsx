'use client';

import * as React from 'react';
import { Button } from './Button';
import { cn } from '../lib/utils';

/**
 * `LifecycleTimeline` (contrato DS 2026-12-08 §3.21, v2.35 E4e): historia vertical de un objeto o de
 * la actividad, con pastilla de 32 px por evento y conector de 2 px. Es la única fuente del conector:
 * `ActivityFeed` y la ficha del serial la componen. No sustituye a `Timeline` (§4.4, congelada).
 * El icono y el título los pone quien la usa; la receta es una.
 *
 * - Reposo: `iwana-primary-100` con icono `iwana-primary`; el evento actual (`current`) va relleno
 *   `iwana-primary` con icono blanco. Oscuro: `dark-surface-4` con icono blanco y, el actual,
 *   `iwana-primary-300` con icono `dark-surface`.
 * - `tone` (§3.26, aditivo): pinta la pastilla con el par de `Badge` del tono; sin `tone`, lo de
 *   arriba. Quien no marca un evento como actual no lleva relleno `primary` (el historial de actividad).
 */
export type LifecycleTone = 'primary' | 'warning' | 'error' | 'neutral';

// Pares de `Badge` (§3.11): la pastilla no define colores nuevos.
const toneClassName: Record<LifecycleTone, string> = {
  primary:
    'bg-iwana-primary-100 text-iwana-primary dark:bg-iwana-primary-800/50 dark:text-iwana-primary-200',
  warning: 'bg-warning-50 text-warning-700 dark:bg-warning-500/15 dark:text-warning-400',
  error: 'bg-error-50 text-error-700 dark:bg-error-500/15 dark:text-error-400',
  neutral:
    'bg-iwana-neutral-100 text-iwana-neutral-800 dark:bg-dark-surface-4 dark:text-iwana-neutral-300',
};

const restClassName =
  'bg-iwana-primary-100 text-iwana-primary dark:bg-dark-surface-4 dark:text-white';
const currentClassName =
  'bg-iwana-primary text-white dark:bg-iwana-primary-300 dark:text-dark-surface';

/** Fila de un evento: pastilla de 2 rem y texto. La usa también el esqueleto de la actividad. */
export const lifecycleRowClassName = 'grid grid-cols-[2rem_minmax(0,1fr)] gap-x-3 rounded-xl py-3';

// Conector de 2 px entre pastillas: de la base de una pastilla a la cima de la siguiente; el último
// evento no lo lleva.
const connectorClassName = cn(
  '[&>li]:relative [&>li]:before:absolute [&>li]:before:top-11 [&>li]:before:-bottom-3 [&>li]:before:left-4',
  '[&>li]:before:w-0.5 [&>li]:before:-translate-x-1/2 [&>li]:before:bg-iwana-neutral-300',
  '[&>li:last-child]:before:hidden dark:[&>li]:before:bg-iwana-neutral-600',
);

export interface LifecycleTimelineItemProps extends React.LiHTMLAttributes<HTMLLIElement> {
  /** Icono por tipo de evento (decorativo; la pastilla lo dimensiona a 20 px). */
  icon: React.ReactNode;
  tone?: LifecycleTone | undefined;
  /** El evento más reciente de un objeto con ciclo de vida: relleno `primary`. */
  current?: boolean | undefined;
}

function LifecycleTimelineItem({
  icon,
  tone,
  current = false,
  className,
  children,
  ...props
}: LifecycleTimelineItemProps) {
  const pill = tone ? toneClassName[tone] : current ? currentClassName : restClassName;
  return (
    <li className={cn(lifecycleRowClassName, className)} {...props}>
      <span
        aria-hidden="true"
        className={cn('grid size-8 place-items-center rounded-full [&_svg]:size-5', pill)}
      >
        {icon}
      </span>
      <div className="min-w-0">{children}</div>
    </li>
  );
}

export interface LifecycleTimelineProps extends Omit<
  React.OlHTMLAttributes<HTMLOListElement>,
  'children'
> {
  /** «Historia del equipo {serial}, del evento más reciente al más antiguo». */
  'aria-label': string;
  /** Del más reciente al más antiguo: `LifecycleTimelineItem` o filas con la misma receta. */
  children: React.ReactNode;
  /**
   * Muestra solo los primeros N eventos y ofrece «Ver todo (M eventos)» / «Ver solo los últimos N»
   * (`aria-expanded`, `aria-controls`), con «M eventos · se muestran N» sobre la lista.
   */
  limit?: number | undefined;
}

function LifecycleTimeline({ children, className, limit, id, ...props }: LifecycleTimelineProps) {
  const [expanded, setExpanded] = React.useState(false);
  const generatedId = React.useId();
  const listId = id ?? generatedId;
  const items = React.Children.toArray(children);
  const collapsible = limit !== undefined && items.length > limit;

  const list = (
    <ol id={listId} className={cn(connectorClassName, className)} {...props}>
      {collapsible && !expanded ? items.slice(0, limit) : items}
    </ol>
  );
  if (!collapsible) return list;

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
        {items.length} eventos{expanded ? '' : ` · se muestran ${limit}`}
      </p>
      {list}
      <Button
        type="button"
        variant="secondary"
        size="sm"
        className="self-start"
        aria-expanded={expanded}
        aria-controls={listId}
        onClick={() => setExpanded((value) => !value)}
      >
        {expanded ? `Ver solo los últimos ${limit}` : `Ver todo (${items.length} eventos)`}
      </Button>
    </div>
  );
}

export { LifecycleTimeline, LifecycleTimelineItem };
