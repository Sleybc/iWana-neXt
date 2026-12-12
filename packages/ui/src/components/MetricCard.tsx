import * as React from 'react';
import { Slot, Slottable } from '@radix-ui/react-slot';
import { cva } from 'class-variance-authority';
import { cn } from '../lib/utils';
import { DeltaBadge, type DeltaData } from '../lib/delta';
import { interactiveFocusClassName } from '../focus';
import { SkeletonBlock } from '../skeleton';
import { Button } from './Button';
import type { Tone } from './Tone';

/**
 * Tarjeta de cifra única de todo el sistema (contrato DS 2026-12-08 §3.5, v2.17).
 * Anatomía en orden: etiqueta, cifra, fila de variación, descripción y hueco `visual`.
 * El fondo es siempre el de la superficie: el tono vive solo en el `Badge` de variación, nunca
 * en el fondo de la tarjeta. La fila de variación (`h-5`) y el hueco `visual` (`h-8`) se reservan
 * para que la cifra no salte entre tarjetas de una misma rejilla.
 */
const metricCardBaseVariants = cva(
  'flex h-full w-full flex-col rounded-2xl border border-line bg-white p-4 text-left shadow-iwana-rest dark:bg-dark-surface-2',
  {
    variants: {
      size: {
        // `default` no fija alto: lo da el contenido (v2.17).
        default: '',
        compact: 'min-h-22',
      },
    },
    defaultVariants: { size: 'default' },
  },
);

export interface MetricCardVariantOptions {
  /** Deprecado: el tono ya no tiñe el fondo (contrato §3.5, v2.17). Se acepta y se ignora. */
  tone?: Tone | undefined;
  size?: 'default' | 'compact' | undefined;
}

/** Clases de la carcasa, para franjas que componen su propio control (como `badgeVariants`). */
export function metricCardVariants({ size = 'default' }: MetricCardVariantOptions = {}) {
  return metricCardBaseVariants({ size });
}

export interface MetricCardProps extends Omit<React.HTMLAttributes<HTMLElement>, 'title'> {
  /** Deprecado: ver `MetricCardVariantOptions.tone`. */
  tone?: Tone | undefined;
  label: React.ReactNode;
  /** `null` = sin dato: se dice «Sin dato», nunca una cifra `0`. */
  value: React.ReactNode;
  total?: React.ReactNode | undefined;
  eyebrow?: React.ReactNode | undefined;
  /** Una línea, neutra. El detalle va en la pantalla, no en la tarjeta. */
  description?: React.ReactNode | undefined;
  /** Variación respecto del periodo previo; sin ella la fila queda reservada y vacía. */
  delta?: DeltaData | undefined;
  /**
   * Hueco de 32 px: minigráfica, `ProgressMeter compact` o `StackedBar size="sm"`.
   * `undefined` = sin hueco; `null` = hueco vacío reservado, para alinear una rejilla.
   */
  visual?: React.ReactNode;
  /** `loading` = esqueleto del tamaño final; `error` = «Sin dato» + «Volver a cargar» por tarjeta. */
  state?: 'idle' | 'loading' | 'error' | undefined;
  /** Con `state="error"`: vuelve a pedir solo este indicador y devuelve el foco a la tarjeta. */
  onRetry?: (() => void) | undefined;
  isActive?: boolean | undefined;
  /** Deprecado: el anillo `ring-2` de énfasis desapareció (contrato §3.5). Se acepta y se ignora. */
  emphasized?: boolean | undefined;
  interactive?: boolean | undefined;
  onActivate?: (() => void) | undefined;
  asChild?: boolean | undefined;
  size?: 'default' | 'compact' | undefined;
}

const mutedClassName = 'text-iwana-neutral-700 dark:text-iwana-neutral-400';

export function MetricCard({
  label,
  value,
  total,
  eyebrow,
  description,
  delta,
  visual,
  state = 'idle',
  onRetry,
  isActive,
  interactive = true,
  onActivate,
  asChild = false,
  size = 'default',
  className,
  children,
  // Deprecados: no llegan al DOM.
  tone: _tone,
  emphasized: _emphasized,
  ...rest
}: MetricCardProps) {
  const cardRef = React.useRef<HTMLElement | null>(null);

  if (state === 'loading') {
    return (
      <article
        aria-busy="true"
        aria-label="Cargando"
        className={cn(metricCardBaseVariants({ size }), 'gap-2', className)}
      >
        <SkeletonBlock className="h-5 w-24 rounded-md" />
        <SkeletonBlock className="h-9 w-20 rounded-lg" />
        <SkeletonBlock className="h-5 w-12 rounded-full" />
        <SkeletonBlock className="h-5 w-32 rounded-md" />
        {visual !== undefined ? <SkeletonBlock className="mt-auto h-8 w-full rounded-lg" /> : null}
      </article>
    );
  }

  const isError = state === 'error';
  const isEmpty = !isError && (value === null || value === undefined);
  const missing = isError || isEmpty;
  const retryLabel = typeof label === 'string' ? `Volver a cargar ${label}` : 'Volver a cargar';

  const body = (
    <>
      {eyebrow ? (
        <span className={cn('portal-eyebrow-muted block', mutedClassName)}>{eyebrow}</span>
      ) : null}
      <span className="block text-sm font-medium text-iwana-neutral-800 dark:text-iwana-neutral-300">
        {label}
      </span>
      {missing ? (
        <span className={cn('mt-1 block text-sm font-medium', mutedClassName)}>Sin dato</span>
      ) : (
        <span className="mt-1 block font-sans text-3xl font-bold tabular-nums text-iwana-primary dark:text-white">
          {value}
          {total !== undefined && total !== null ? (
            <span className={cn('ml-1 text-sm font-normal', mutedClassName)}>/ {total}</span>
          ) : null}
        </span>
      )}
      <span
        className="mt-1 flex h-5 items-center"
        aria-hidden={delta && !missing ? undefined : true}
      >
        {delta && !missing ? <DeltaBadge delta={delta} /> : null}
      </span>
      {isError || description ? (
        <span className={cn('mt-1 block text-sm', mutedClassName)}>
          {isError ? 'No se pudo cargar' : description}
        </span>
      ) : null}
      {visual !== undefined || isError ? (
        <span className="mt-auto flex h-8 w-full items-end pt-1">
          {isError && onRetry ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              aria-label={retryLabel}
              onClick={() => {
                onRetry();
                cardRef.current?.focus();
              }}
            >
              Volver a cargar
            </Button>
          ) : missing ? null : (
            visual
          )}
        </span>
      ) : null}
      {isActive ? <span className="sr-only"> (seleccionada)</span> : null}
    </>
  );

  const isInteractive = interactive && !isError && (Boolean(onActivate) || asChild);
  const shellClassName = cn(
    metricCardBaseVariants({ size }),
    isActive && 'border-iwana-primary shadow-iwana-active dark:border-iwana-primary-300',
    isInteractive &&
      !isActive &&
      'transition-colors hover:border-iwana-neutral-400 dark:hover:border-iwana-neutral-500',
    isInteractive && interactiveFocusClassName,
    className,
  );

  if (isInteractive && asChild) {
    return (
      <Slot className={shellClassName} {...rest}>
        <Slottable>{children}</Slottable>
        {body}
      </Slot>
    );
  }

  if (isInteractive && onActivate) {
    return (
      <button
        {...(rest as React.ButtonHTMLAttributes<HTMLButtonElement>)}
        type="button"
        aria-pressed={isActive}
        onClick={onActivate}
        className={shellClassName}
      >
        {body}
      </button>
    );
  }

  return (
    <article
      {...rest}
      ref={cardRef}
      // `-1` solo si hay reintento: el foco vuelve a la tarjeta sin entrar en el orden de tabulación.
      {...(isError && onRetry ? { tabIndex: -1 } : {})}
      className={cn(shellClassName, 'focus-visible:outline-none')}
    >
      {body}
    </article>
  );
}
