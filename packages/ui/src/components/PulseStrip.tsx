'use client';

import * as React from 'react';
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
  /** Variación del periodo; el primitive la omite del todo si no hay (la fila `h-5` se reserva). */
  delta?: DeltaData | undefined;
  hint?: string | undefined;
  /** Solo con dato real (p. ej. `StackedBar`). */
  visual?: React.ReactNode;
  state: 'idle' | 'loading' | 'error';
  updating?: boolean | undefined;
  href?: string | null | undefined;
  onClick?: (() => void) | undefined;
  /** Solo la acción: PulseStrip antepone rótulo y cifra al nombre accesible (contrato DS v1.6). */
  actionLabel?: string | undefined;
  onRetry?: (() => void) | undefined;
}

export interface PulseStripProps {
  cells: readonly PulseCellData[];
  /** Toda la franja en esqueleto. */
  loading?: boolean | undefined;
  ariaLabel: string;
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

const integerFormatter = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 });
const formatInteger = (value: number) => integerFormatter.format(value);

// Celda de la franja (contrato DS 2026-12-08 §3.5bis): rótulo de 2 líneas, cifra, fila de variación
// `h-5` y hueco `h-8` reservados en TODAS las celdas para que la franja no cambie de alto.
const cellClassName =
  'flex min-h-48 flex-col gap-1.5 bg-white px-5 py-4 text-left dark:bg-dark-surface-2';
// Foco interior: la celda vive dentro de un contenedor con `overflow-hidden` (§2.4, tercera forma).
const interactiveCellClassName = cn(
  'transition-colors hover:bg-iwana-surface-soft dark:hover:bg-dark-surface-3',
  interactiveFocusClassName,
  'focus-visible:ring-inset focus-visible:ring-offset-0',
);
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
  labels,
  linkComponent: LinkComponent = 'a',
  className,
}: PulseStripProps) {
  const idPrefix = React.useId();
  if (cells.length === 0) return null;

  return (
    <section
      aria-label={ariaLabel}
      aria-busy={loading || undefined}
      className={cn(
        // `gap-px` sobre `bg-line` dibuja los divisores en cualquier retícula; sin sombra marcada.
        'grid grid-cols-1 gap-px overflow-hidden rounded-2xl border border-line bg-line shadow-iwana-rest sm:grid-cols-2',
        pulseColumns[Math.min(cells.length, 5)],
        className,
      )}
    >
      {cells.map((cell) => {
        if (loading || cell.state === 'loading') {
          return (
            <article
              key={cell.id}
              aria-label={cell.label}
              // F1-D5 (§7ter.1): ocupada la celda que carga, no la franja; con la franja
              // en carga ya lo dice la sección. `updating` no: silenciaría su aria-live.
              aria-busy={!loading || undefined}
              className={cellClassName}
            >
              <SkeletonBlock className="h-3 w-28 rounded-lg" />
              <SkeletonBlock className="h-9 w-20 rounded-lg" />
              <SkeletonBlock className="h-4 w-32 rounded-lg" />
              <SkeletonBlock className="mt-auto h-8 w-full rounded-lg" />
            </article>
          );
        }

        const isError = cell.state === 'error';
        const valueText =
          cell.value === null ? labels.noData : (cell.formatValue ?? formatInteger)(cell.value);
        // El aria-label tapa el contenido: la cifra entra en el nombre; señal y frase, en la descripción.
        const accessibleName = [`${cell.label}: ${valueText}`, cell.actionLabel]
          .filter(Boolean)
          .join('. ');
        const deltaId = `${idPrefix}-${cell.id}-delta`;
        const hintId = `${idPrefix}-${cell.id}-hint`;
        const describedBy =
          [
            cell.delta ? deltaId : null,
            // Si la frase repite la acción, ya está en el nombre: no se lee dos veces.
            cell.hint && cell.hint !== cell.actionLabel ? hintId : null,
          ]
            .filter(Boolean)
            .join(' ') || undefined;
        const body = (
          <>
            {/* Dos líneas reservadas: un rótulo largo no desalinea las cifras. */}
            <span className="portal-eyebrow-muted flex min-h-8 items-start">{cell.label}</span>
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
            <span
              className="flex h-5 items-center"
              {...(!isError && cell.delta ? {} : { 'aria-hidden': true })}
            >
              {!isError && cell.delta ? (
                <span id={deltaId}>
                  <DeltaBadge delta={cell.delta} />
                </span>
              ) : null}
            </span>
            {!isError && cell.hint ? (
              <span
                id={hintId}
                className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400"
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
            <span className="mt-auto flex h-8 w-full items-end pt-1">
              {!isError ? cell.visual : null}
            </span>
          </>
        );

        if (isError) {
          return (
            <article key={cell.id} className={cellClassName}>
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
              className={cn(cellClassName, interactiveCellClassName)}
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
              onClick={cell.onClick}
              className={cn(cellClassName, interactiveCellClassName)}
            >
              {body}
            </button>
          );
        }

        return (
          <article key={cell.id} className={cellClassName}>
            {body}
          </article>
        );
      })}
    </section>
  );
}
