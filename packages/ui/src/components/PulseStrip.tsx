'use client';

import * as React from 'react';
import { Check } from 'lucide-react';
import { cn } from '../lib/utils';
import { interactiveFocusClassName } from '../focus';
import { SkeletonBlock } from '../skeleton';
import { DeltaBadge, type DeltaData, type DeltaTone } from '../lib/delta';
import { Button } from './Button';

/** `progress` (lima) es exclusivo de la señal del pulso; nunca entra en `Tone` (contrato DS §7bis.2, R7). */
export type PulseDeltaTone = DeltaTone;

export interface PulseCellData {
  id: string;
  label: string;
  /** `null` = la fuente no entregó el dato: se dice, nunca se pinta cero. */
  value: number | null;
  /** Por defecto, entero con `Intl` es-CO. */
  formatValue?: ((value: number) => string) | undefined;
  /** Variación del periodo; el primitive la omite del todo si no hay (la fila `h-5` se reserva). No se admite con `density="compact"`. */
  delta?: DeltaData | undefined;
  hint?: string | undefined;
  /** Solo con dato real (p. ej. `StackedBar`). */
  visual?: React.ReactNode;
  state: 'idle' | 'loading' | 'error';
  updating?: boolean | undefined;
  href?: string | null | undefined;
  onClick?: (() => void) | undefined;
  /**
   * Celda que filtra (v2.53, §3.5bis): con `onClick` y `pressed` definido es un `button` con
   * `aria-pressed`; seleccionada se ve por forma (fondo, borde interior de 2 px e icono), no solo por color.
   */
  pressed?: boolean | undefined;
  /**
   * Nombre accesible completo de la celda (p. ej. «Abiertas, 12 oportunidades», spec CRM §9.1). Sin él
   * es «{rótulo}: {cifra}». La acción de `actionLabel` se sigue añadiendo.
   */
  accessibleName?: string | undefined;
  /** Solo la acción: PulseStrip antepone rótulo y cifra al nombre accesible (contrato DS v1.6). */
  actionLabel?: string | undefined;
  onRetry?: (() => void) | undefined;
}

export interface PulseStripProps {
  cells: readonly PulseCellData[];
  /** Toda la franja en esqueleto. */
  loading?: boolean | undefined;
  ariaLabel: string;
  /**
   * `compact` (v2.53): franja de cifras que acompaña a un listado y no a un Inicio. Sin alto mínimo,
   * rótulo de una línea, sin fila de variación ni hueco de 32 px; 2 columnas bajo `lg`.
   */
  density?: 'default' | 'compact' | undefined;
  labels: { unavailable: string; noData: string; retry: string; updating: string };
  /** El consumidor pasa `next/link`; por defecto `a`. */
  linkComponent?: React.ElementType | undefined;
  className?: string | undefined;
}

// Clases literales por mapa: Tailwind no ve clases interpoladas.
const pulseColumns: Record<number, string> = {
  1: 'xl:grid-cols-1',
  2: 'xl:grid-cols-2',
  3: 'xl:grid-cols-3',
  4: 'xl:grid-cols-4',
  5: 'xl:grid-cols-5',
};

const pulseColumnsCompact: Record<number, string> = {
  1: 'lg:grid-cols-1',
  2: 'lg:grid-cols-2',
  3: 'lg:grid-cols-3',
  4: 'lg:grid-cols-4',
  5: 'lg:grid-cols-5',
};

const integerFormatter = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 });
const formatInteger = (value: number) => integerFormatter.format(value);

// Celda de la franja (contrato DS 2026-12-08 §3.5bis): rótulo de 2 líneas, cifra, fila de variación
// `h-5` y hueco `h-8` reservados en TODAS las celdas para que la franja no cambie de alto.
const cellClassName =
  'flex min-h-48 flex-col gap-1.5 bg-white px-5 py-4 text-left dark:bg-dark-surface-2';
const compactCellClassName =
  'flex flex-col gap-1 bg-white px-5 py-3 text-left dark:bg-dark-surface-2';
// Foco interior: la celda vive dentro de un contenedor con `overflow-hidden` (§2.4, tercera forma).
const interactiveCellClassName = cn(
  'transition-colors hover:bg-iwana-surface-soft dark:hover:bg-dark-surface-3',
  interactiveFocusClassName,
  'focus-visible:ring-inset focus-visible:ring-offset-0',
);
// Esquinas exteriores de la franja compacta: el anillo de la celda seleccionada sigue el radio de la
// tarjeta (`rounded-2xl`). Bajo `lg` la retícula es de 2 columnas; desde `lg`, una sola fila.
const cornerClassName = {
  tl: ['rounded-tl-2xl', 'lg:rounded-tl-2xl', 'lg:rounded-tl-none'],
  tr: ['rounded-tr-2xl', 'lg:rounded-tr-2xl', 'lg:rounded-tr-none'],
  bl: ['rounded-bl-2xl', 'lg:rounded-bl-2xl', 'lg:rounded-bl-none'],
  br: ['rounded-br-2xl', 'lg:rounded-br-2xl', 'lg:rounded-br-none'],
} as const;

function compactCorners(index: number, count: number): string {
  const rows = Math.ceil(count / 2);
  const last = count - 1;
  const small = {
    tl: index === 0,
    tr: index === Math.min(1, last),
    bl: index === (rows - 1) * 2,
    br: index === rows * 2 - 1 && index <= last,
  };
  const wide = { tl: index === 0, tr: index === last, bl: index === 0, br: index === last };
  return (Object.keys(cornerClassName) as (keyof typeof cornerClassName)[])
    .map((corner) => {
      const [onSmall, onWide, offWide] = cornerClassName[corner];
      if (small[corner]) return wide[corner] ? onSmall : `${onSmall} ${offWide}`;
      return wide[corner] ? onWide : '';
    })
    .filter(Boolean)
    .join(' ');
}

// Celda que filtra (§3.5bis, v2.53): el borde de 2 px va por dentro (anillo interior) y el foco, con
// contorno, 4 px más adentro para que ambos se vean a la vez. Mezcla opaca del oscuro: primary-800 al 50 % sobre d2.
const filterCellClassName =
  'relative transition-colors focus-visible:outline-2 focus-visible:-outline-offset-6 focus-visible:outline-focus';
const filterCellIdleClassName = 'hover:bg-iwana-surface-soft dark:hover:bg-dark-surface-3';
const filterCellPressedClassName =
  'bg-iwana-primary-100 inset-ring-2 inset-ring-iwana-primary dark:bg-[color-mix(in_srgb,var(--color-iwana-primary-800)_50%,var(--color-dark-surface-2))] dark:inset-ring-iwana-primary-300';
const missingValueClassName =
  'text-sm font-semibold text-iwana-neutral-800 dark:text-iwana-neutral-300';

/**
 * Pulso: una sola superficie dividida en hasta cinco celdas (contrato DS v1.3 §7bis.2).
 * Precedencia: `loading` de franja > `state` de celda > `value === null` > cifra.
 */
export function PulseStrip({
  cells,
  loading,
  ariaLabel,
  density = 'default',
  labels,
  linkComponent: LinkComponent = 'a',
  className,
}: PulseStripProps) {
  const idPrefix = React.useId();
  const compact = density === 'compact';
  const baseCell = compact ? compactCellClassName : cellClassName;
  if (cells.length === 0) return null;

  return (
    <section
      aria-label={ariaLabel}
      aria-busy={loading || undefined}
      className={cn(
        // `gap-px` sobre `bg-line` dibuja los divisores en cualquier retícula; sin sombra marcada.
        'grid gap-px overflow-hidden rounded-2xl border border-line bg-line shadow-iwana-soft',
        compact
          ? cn('grid-cols-2', pulseColumnsCompact[Math.min(cells.length, 5)])
          : cn('grid-cols-1 sm:grid-cols-2', pulseColumns[Math.min(cells.length, 5)]),
        className,
      )}
    >
      {cells.map((cell, index) => {
        const corners = compact ? compactCorners(index, cells.length) : '';
        // Con cantidad impar, la última ocupa las dos columnas de `sm` a `xl`: sin celda gris vacía.
        const baseCellClassName = cn(
          baseCell,
          !compact && cells.length % 2 === 1 && index === cells.length - 1
            ? 'sm:col-span-2 xl:col-span-1'
            : '',
        );
        if (loading || cell.state === 'loading') {
          return (
            <article
              key={cell.id}
              aria-label={cell.label}
              // F1-D5 (§7ter.1): ocupada la celda que carga, no la franja; con la franja
              // en carga ya lo dice la sección. `updating` no: silenciaría su aria-live.
              aria-busy={!loading || undefined}
              className={baseCellClassName}
            >
              <SkeletonBlock className="h-3 w-28 rounded-lg" />
              <SkeletonBlock className="h-9 w-20 rounded-lg" />
              <SkeletonBlock className="h-4 w-32 rounded-lg" />
              {compact ? null : <SkeletonBlock className="mt-auto h-8 w-full rounded-lg" />}
            </article>
          );
        }

        const isError = cell.state === 'error';
        const valueText =
          cell.value === null ? labels.noData : (cell.formatValue ?? formatInteger)(cell.value);
        // El aria-label tapa el contenido: la cifra entra en el nombre; señal y frase, en la descripción.
        const accessibleName = [
          cell.accessibleName ?? `${cell.label}: ${valueText}`,
          cell.actionLabel,
        ]
          .filter(Boolean)
          .join('. ');
        const delta = compact ? undefined : cell.delta;
        const filters = cell.onClick !== undefined && cell.pressed !== undefined;
        const deltaId = `${idPrefix}-${cell.id}-delta`;
        const hintId = `${idPrefix}-${cell.id}-hint`;
        const visualId = `${idPrefix}-${cell.id}-visual`;
        const describedBy =
          [
            delta ? deltaId : null,
            // Si la frase repite la acción, ya está en el nombre: no se lee dos veces.
            cell.hint && cell.hint !== cell.actionLabel ? hintId : null,
            // Compacta (§3.5bis): la barra es decorativa y su reparto se dice en la descripción.
            compact && !isError && cell.visual ? visualId : null,
          ]
            .filter(Boolean)
            .join(' ') || undefined;
        // Sobre el fondo de la celda seleccionada (iwana-primary-100) el neutral-700 da 4,09:1: neutral-800 pasa 4,5:1.
        const pressedText =
          filters && cell.pressed ? 'text-iwana-neutral-800 dark:text-iwana-neutral-400' : '';
        const body = (
          <>
            {/* Dos líneas reservadas: un rótulo largo no desalinea las cifras. */}
            <span
              className={cn(
                'portal-eyebrow-muted',
                !compact && 'flex min-h-8 items-start',
                pressedText,
              )}
            >
              {cell.label}
            </span>
            {isError ? (
              <span className={missingValueClassName}>{labels.unavailable}</span>
            ) : cell.value === null ? (
              <span className={missingValueClassName}>{valueText}</span>
            ) : (
              <span className="text-4xl leading-none font-bold tabular-nums text-iwana-primary dark:text-white">
                {valueText}
              </span>
            )}
            {/* Fila reservada con o sin badge: la alineación cifra-frase-hueco no se rompe. */}
            {compact ? null : (
              <span
                className="flex h-5 items-center"
                {...(!isError && delta ? {} : { 'aria-hidden': true })}
              >
                {!isError && delta ? (
                  <span id={deltaId}>
                    <DeltaBadge delta={delta} />
                  </span>
                ) : null}
              </span>
            )}
            {!isError && cell.hint ? (
              <span
                id={hintId}
                className={cn(
                  'text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400',
                  pressedText,
                )}
              >
                {cell.hint}
              </span>
            ) : null}
            {cell.updating ? (
              <span className="sr-only" aria-live="polite">
                {labels.updating}
              </span>
            ) : null}
            {/* Hueco reservado en todos los estados; la pantalla pasa `visual`, no estilos. */}
            {compact ? (
              !isError && cell.visual ? (
                <span id={visualId} className="mt-1 flex w-full">
                  {cell.visual}
                </span>
              ) : null
            ) : (
              <span className="mt-auto flex h-8 w-full items-end pt-1">
                {!isError ? cell.visual : null}
              </span>
            )}
            {filters && cell.pressed ? (
              <Check
                aria-hidden="true"
                className="absolute right-3 top-3 size-4 text-iwana-primary dark:text-iwana-primary-300"
              />
            ) : null}
          </>
        );

        if (isError) {
          return (
            <article key={cell.id} className={baseCellClassName}>
              {body}
              {cell.onRetry ? (
                <span>
                  <Button type="button" variant="ghost" size="sm" onClick={cell.onRetry}>
                    {labels.retry}
                  </Button>
                </span>
              ) : null}
            </article>
          );
        }

        if (cell.href) {
          return (
            <LinkComponent
              key={cell.id}
              href={cell.href}
              aria-label={accessibleName}
              aria-describedby={describedBy}
              className={cn(baseCellClassName, interactiveCellClassName)}
            >
              {body}
            </LinkComponent>
          );
        }

        if (cell.onClick) {
          return (
            <button
              key={cell.id}
              type="button"
              aria-label={accessibleName}
              aria-describedby={describedBy}
              aria-pressed={filters ? cell.pressed : undefined}
              onClick={cell.onClick}
              className={
                filters
                  ? cn(
                      baseCellClassName,
                      corners,
                      filterCellClassName,
                      cell.pressed ? filterCellPressedClassName : filterCellIdleClassName,
                    )
                  : cn(baseCellClassName, corners, interactiveCellClassName)
              }
            >
              {body}
            </button>
          );
        }

        return (
          <article key={cell.id} className={baseCellClassName}>
            {body}
          </article>
        );
      })}
    </section>
  );
}
