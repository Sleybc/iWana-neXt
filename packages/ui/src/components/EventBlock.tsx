import * as React from 'react';
import {
  ArrowRight,
  Check,
  Clock,
  Pencil,
  Play,
  Repeat2,
  TriangleAlert,
  UserX,
  X,
} from 'lucide-react';
import type { CalendarEventState } from '../lib/calendar-time';
import { cn } from '../lib/utils';

/**
 * EventBlock — bloque de una visita (contrato DS 2026-12-08 §3.19 «Estados de la visita y
 * EventBlock» y §3.41.14). El color lo da el estado; cada uno lleva relleno tintado, barra de
 * 4 px, icono y nombre (1.4.1: nunca solo color). El nombre del estado va en el nombre accesible y,
 * en la tarjeta de lista, también en texto visible.
 *
 * Pares de contraste: los de la tabla de §3.19 (el más justo, la barra de «Programada» en oscuro,
 * 3,18:1). El tinte oscuro es el tono del estado al 15 % (28 % en «No asistió» y «Vencida») sobre
 * `dark-surface-2`.
 */
export const EVENT_STATE_LABELS: Record<CalendarEventState, string> = {
  scheduled: 'Programada',
  enRoute: 'En ruta',
  inProgress: 'En progreso',
  completed: 'Completada',
  cancelled: 'Cancelada',
  rescheduled: 'Reagendada',
  draft: 'Borrador',
  noShow: 'No asistió',
  overdue: 'Vencida',
};

interface StateRecipe {
  icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
  fill: string;
  bar: string;
  iconColor: string;
}

const STATE_RECIPES: Record<CalendarEventState, StateRecipe> = {
  scheduled: {
    icon: Clock,
    fill: 'bg-iwana-primary-100 dark:bg-iwana-primary-400/15',
    bar: 'bg-iwana-primary-500 dark:bg-iwana-primary-400',
    iconColor: 'text-iwana-primary-500 dark:text-iwana-primary-400',
  },
  enRoute: {
    icon: ArrowRight,
    fill: 'bg-iwana-primary-50 dark:bg-iwana-primary-300/15',
    bar: 'bg-iwana-primary-700 dark:bg-iwana-primary-300',
    iconColor: 'text-iwana-primary-700 dark:text-iwana-primary-300',
  },
  inProgress: {
    icon: Play,
    fill: 'bg-warning-50 dark:bg-warning-400/15',
    bar: 'bg-warning-600 dark:bg-warning-400',
    iconColor: 'text-warning-600 dark:text-warning-400',
  },
  completed: {
    icon: Check,
    fill: 'bg-success-50 dark:bg-success-400/15',
    bar: 'bg-success-600 dark:bg-success-400',
    iconColor: 'text-success-600 dark:text-success-400',
  },
  cancelled: {
    icon: X,
    fill: 'bg-error-50 dark:bg-error-400/15',
    bar: 'bg-error-600 dark:bg-error-400',
    iconColor: 'text-error-600 dark:text-error-400',
  },
  rescheduled: {
    icon: Repeat2,
    fill: 'bg-iwana-secondary-100 dark:bg-iwana-secondary-400/15',
    bar: 'bg-iwana-secondary-700 dark:bg-iwana-secondary-400',
    iconColor: 'text-iwana-secondary-700 dark:text-iwana-secondary-400',
  },
  draft: {
    icon: Pencil,
    fill: 'bg-iwana-neutral-100 border border-dashed border-iwana-neutral-800 dark:bg-dark-surface-2 dark:bg-[linear-gradient(color-mix(in_oklab,var(--color-iwana-neutral-400)_15%,transparent),color-mix(in_oklab,var(--color-iwana-neutral-400)_15%,transparent))] dark:border-iwana-neutral-400',
    bar: 'bg-iwana-neutral-800 dark:bg-iwana-neutral-400',
    iconColor: 'text-iwana-neutral-800 dark:text-iwana-neutral-400',
  },
  noShow: {
    icon: UserX,
    fill: 'bg-error-50 dark:bg-error-400/28',
    bar: 'bg-iwana-error-700 dark:bg-error-400',
    iconColor: 'text-iwana-error-700 dark:text-error-400',
  },
  overdue: {
    icon: TriangleAlert,
    fill: 'bg-warning-200 dark:bg-warning-400/28',
    bar: 'bg-warning-700 dark:bg-warning-200',
    iconColor: 'text-warning-700 dark:text-warning-200',
  },
};

/** Clases de relleno, barra e icono de un estado, para piezas que lo pintan sin ser un bloque (borrador). */
export function eventStateClasses(state: CalendarEventState): {
  fill: string;
  bar: string;
  iconColor: string;
} {
  const { fill, bar, iconColor } = STATE_RECIPES[state];
  return { fill, bar, iconColor };
}

export type EventBlockView = 'day' | 'week' | 'list';

export interface EventBlockProps extends Omit<
  React.ButtonHTMLAttributes<HTMLButtonElement>,
  'title' | 'children'
> {
  state: CalendarEventState;
  /** Cliente o título de la visita. */
  title: string;
  /** Hora de inicio y de fin (`HH:mm`), en la zona de la empresa. */
  time: { start: string; end: string };
  /** Avatar `T#` y nombre del técnico (el nombre va en el nombre accesible). */
  technician?: { initials: string; name: string } | undefined;
  /** Tipo de trabajo: texto en Semana (desde 60 min) y en la tarjeta de lista. */
  typeLabel?: string | undefined;
  /** Icono del tipo para Día (desde 60 min); decorativo. */
  typeIcon?: React.ReactNode;
  /** Chip del Mes: `h-6`, barra de 3 px y una sola línea. */
  compact?: boolean | undefined;
  selected?: boolean | undefined;
  /** Píxeles (a 16 px de raíz; se pintan en rem) que la zona táctil de 44 px (puntero grueso) sobresale por arriba y por abajo; la calcula la rejilla. */
  touchZone?: { top: number; bottom: number } | undefined;
  /** Duración en minutos: a 30 min, una sola línea; el tipo entra desde 60. */
  durationMinutes?: number | undefined;
  /** Contenido por vista (§3.19): Día, Semana (defecto) o tarjeta de lista del celular. */
  view?: EventBlockView | undefined;
}

/** Nombre accesible de §3.19: «HH:mm a HH:mm, visita, técnico, estado, tipo». */
export function eventBlockLabel(
  props: Pick<EventBlockProps, 'state' | 'title' | 'time' | 'technician' | 'typeLabel'>,
): string {
  return [
    `${props.time.start} a ${props.time.end}`,
    props.title,
    props.technician?.name,
    EVENT_STATE_LABELS[props.state],
    props.typeLabel,
  ]
    .filter(Boolean)
    .join(', ');
}

const EventBlock = React.forwardRef<HTMLButtonElement, EventBlockProps>(
  (
    {
      state,
      title,
      time,
      technician,
      typeLabel,
      typeIcon,
      compact = false,
      selected = false,
      touchZone,
      durationMinutes,
      view = 'week',
      className,
      type = 'button',
      'aria-label': ariaLabel,
      ...rest
    },
    ref,
  ) => {
    const recipe = STATE_RECIPES[state];
    const Icon = recipe.icon;
    const oneLine = compact || (durationMinutes !== undefined && durationMinutes <= 30);
    const withType = durationMinutes === undefined || durationMinutes >= 60;
    const stateLabel = EVENT_STATE_LABELS[state];
    const name = ariaLabel ?? eventBlockLabel({ state, title, time, technician, typeLabel });

    const icon = (
      <Icon
        aria-hidden
        className={cn(compact ? 'size-3' : 'size-3.5', 'shrink-0', recipe.iconColor)}
      />
    );

    let body: React.ReactNode;
    if (view === 'list') {
      // La hora va a la izquierda de la tarjeta (AgendaDayList, §3.19); aquí nada se recorta.
      body = (
        <>
          <span className="flex items-start gap-1.5 text-sm font-semibold break-words">
            <span className="mt-0.5">{icon}</span>
            {title}
          </span>
          <span className="block text-xs break-words text-iwana-neutral-800 dark:text-iwana-neutral-300">
            {[technician?.name, typeLabel, stateLabel].filter(Boolean).join(' · ')}
          </span>
        </>
      );
    } else if (oneLine) {
      body = (
        <span className="flex items-center gap-1">
          {icon}
          <span className="shrink-0 font-mono text-xs font-medium tabular-nums">{time.start}</span>
          <span className="min-w-0 truncate text-xs font-semibold">{title}</span>
        </span>
      );
    } else if (view === 'day') {
      body = (
        <>
          <span className="flex items-center gap-1 font-mono text-xs font-medium tabular-nums">
            {icon}
            <span className="truncate">
              {time.start}–{time.end}
            </span>
            {withType && typeIcon ? (
              <span aria-hidden className="ml-auto shrink-0">
                {typeIcon}
              </span>
            ) : null}
          </span>
          <span className="block truncate text-xs font-semibold">{title}</span>
        </>
      );
    } else {
      // Semana: por ancho del bloque (container query), bajo 8 rem se ocultan hora de fin, avatar y tipo.
      body = (
        <span className="@container block w-full">
          <span className="flex items-center gap-1 font-mono text-xs font-medium tabular-nums">
            {icon}
            <span className="truncate">
              {time.start}
              <span className="hidden @min-[8rem]:inline">–{time.end}</span>
            </span>
            {technician ? (
              <span
                aria-hidden
                className="ml-auto hidden size-4 shrink-0 place-items-center rounded-full bg-iwana-neutral-200 font-sans text-[9px] leading-none font-semibold text-iwana-neutral-900 @min-[8rem]:grid dark:bg-dark-surface-4 dark:text-white"
              >
                {technician.initials}
              </span>
            ) : null}
          </span>
          <span className="line-clamp-2 block text-xs font-semibold">{title}</span>
          {withType && typeLabel ? (
            <span className="hidden items-center gap-1 text-xs text-iwana-neutral-800 @min-[8rem]:flex dark:text-iwana-neutral-300">
              <span className="truncate">{typeLabel}</span>
            </span>
          ) : null}
        </span>
      );
    }

    return (
      <button
        ref={ref}
        type={type}
        data-est={state}
        data-selected={selected ? 'true' : undefined}
        aria-label={name}
        // Mismo texto que el nombre accesible: el recorte no oculta el detalle al pasar el ratón y el lector no lo repite.
        title={name}
        className={cn(
          // Base opaca bajo el tinte (en oscuro es translúcido): nada de la rejilla se transparenta al texto.
          'group/event relative block w-full rounded-lg bg-white text-left dark:bg-dark-surface-2',
          'text-iwana-primary dark:text-white/90',
          compact && 'h-6',
          'transition-shadow hover:ring-1 hover:ring-iwana-neutral-500/45',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus',
          selected && 'shadow-iwana-active ring-1 ring-focus',
          className,
        )}
        {...rest}
      >
        {touchZone && touchZone.top + touchZone.bottom > 0 ? (
          // Zona táctil de 44 px (§3.41.14, regla 7): solo con puntero grueso y fuera del recorte.
          <span
            aria-hidden
            className="absolute inset-x-0 hidden pointer-coarse:block"
            style={{ top: `${-touchZone.top / 16}rem`, bottom: `${-touchZone.bottom / 16}rem` }}
          />
        ) : null}
        {/* El recorte (`overflow-hidden`) vive en el contenido interior, no en el botón. */}
        <span
          className={cn(
            'relative block h-full overflow-hidden rounded-lg py-0.5 pr-1.5 pl-2.5',
            view === 'list' && 'py-2 pr-3 pl-4',
            recipe.fill,
          )}
        >
          <span
            aria-hidden
            className={cn('absolute inset-y-0 left-0', compact ? 'w-[3px]' : 'w-1', recipe.bar)}
          />
          {body}
        </span>
      </button>
    );
  },
);
EventBlock.displayName = 'EventBlock';

export { EventBlock };
