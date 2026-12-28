import * as React from 'react';
import { Slot, Slottable } from '@radix-ui/react-slot';
import { cva } from 'class-variance-authority';
import { ArrowRight, Check } from 'lucide-react';
import { formatInt } from '../lib/format-int';
import { cn } from '../lib/utils';
import { DeltaBadge, type DeltaData } from '../lib/delta';
import { interactiveFocusClassName } from '../focus';
import { SkeletonBlock } from '../skeleton';
import { Button, type ButtonProps } from './Button';
import type { Tone } from './Tone';

/**
 * Tarjeta de cifra única de todo el sistema (contrato DS 2026-12-08 §3.5, v2.17).
 * Anatomía en orden: etiqueta, cifra, fila de variación, descripción y hueco `visual`.
 * El fondo es siempre el de la superficie: el tono vive solo en el `Badge` de variación, nunca
 * en el fondo de la tarjeta. La fila de variación (`h-5`) y el hueco `visual` (`h-8`) se reservan
 * para que la cifra no salte entre tarjetas de una misma rejilla.
 *
 * `size="kpi"` (v2.61, §3.33 «Tarjeta de indicador») es la de todo indicador: rótulo, cifra, una
 * línea y, si hay `visual`, una franja baja sin leyenda (96 o 122 px; no usa `total`, `eyebrow` ni
 * `delta`). En un tablero enlaza (`asChild`, con flecha); en un listado filtra (`onActivate` +
 * `isActive`, con fondo, borde y visto). Las demás tallas enlazan también con flecha.
 */
const metricCardBaseVariants = cva(
  'flex h-full w-full flex-col rounded-2xl border border-line bg-white text-left shadow-iwana-soft dark:bg-dark-surface-2',
  {
    variants: {
      size: {
        // `default` no fija alto: lo da el contenido (v2.17).
        default: 'p-4',
        compact: 'min-h-22 p-4',
        // El alto de `kpi` depende de si lleva franja: ver `kpiHeightClassName`.
        kpi: 'px-3.5 py-3',
      },
    },
    defaultVariants: { size: 'default' },
  },
);

export interface MetricCardVariantOptions {
  /** Deprecado: el tono ya no tiñe el fondo (contrato §3.5, v2.17). Se acepta y se ignora. */
  tone?: Tone | undefined;
  size?: 'default' | 'compact' | 'kpi' | undefined;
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
   * Hueco de 32 px: minigráfica, `ProgressMeter compact` o `StackedBar size="sm"`. Con `size="kpi"`
   * mide 22 px y admite `StackedBar size="kpi"` o `DailyBars`. `undefined` = sin hueco; `null` =
   * hueco vacío reservado, para alinear una rejilla.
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
  /** El hijo es el enlace (`<Link>`); sin dato, en carga o en error la tarjeta no enlaza. */
  asChild?: boolean | undefined;
  /** `kpi`: en un `MetricGrid`; no admite `delta`. */
  size?: 'default' | 'compact' | 'kpi' | undefined;
  /** `kpi` con valor de texto: largo del más largo de su rejilla, para que todas usen su talla. */
  longestValueLength?: number | undefined;
}

const mutedClassName = 'text-iwana-neutral-700 dark:text-iwana-neutral-400';
// Texto de `kpi`: el atenuado vigente da 4,10:1 en claro sobre el fondo seleccionado.
const strongMutedClassName = 'text-iwana-neutral-800 dark:text-iwana-neutral-300';
// Seleccionada en `kpi`: la mezcla opaca del oscuro es la de `PulseStrip` (§3.5bis).
const selectedKpiClassName =
  'bg-iwana-primary-100 inset-ring-1 inset-ring-iwana-primary dark:bg-[color-mix(in_srgb,var(--color-iwana-primary-800)_50%,var(--color-dark-surface-2))] dark:inset-ring-iwana-primary-300';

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
  longestValueLength,
  className,
  children,
  // Deprecados: no llegan al DOM.
  tone: _tone,
  emphasized: _emphasized,
  ...rest
}: MetricCardProps) {
  const cardRef = React.useRef<HTMLElement | null>(null);
  // Tras «Volver a cargar» la carga cambia el nodo (esqueleto, `article` o enlace): el foco se
  // repone cuando termina, salvo que la persona ya lo haya llevado a otro sitio.
  const restoreFocusRef = React.useRef(false);
  const [retried, setRetried] = React.useState(false);
  React.useEffect(() => {
    if (state === 'loading' || !restoreFocusRef.current) return;
    restoreFocusRef.current = false;
    const active = document.activeElement;
    if (!active || active === document.body || active === cardRef.current) cardRef.current?.focus();
  }, [state]);

  const isKpi = size === 'kpi';
  const kpiHeightClassName = isKpi && (visual !== undefined ? 'min-h-30.5' : 'min-h-24');
  // `-1` solo si hay (o hubo) reintento: el foco vuelve a la tarjeta sin entrar en la tabulación.
  const focusable = retried || (state === 'error' && Boolean(onRetry));
  const focusProps = focusable ? { tabIndex: -1 } : {};
  const focusRingClassName = focusable ? interactiveFocusClassName : 'focus-visible:outline-none';

  if (state === 'loading') {
    return (
      <article
        ref={cardRef}
        {...focusProps}
        aria-busy="true"
        aria-label="Cargando"
        className={cn(
          metricCardBaseVariants({ size }),
          kpiHeightClassName,
          isKpi ? undefined : 'gap-2',
          focusRingClassName,
          className,
        )}
      >
        <SkeletonBlock className="h-5 w-24 max-w-full rounded-md" />
        {isKpi ? (
          <>
            <SkeletonBlock className="h-8.5 w-16 rounded-lg" />
            <SkeletonBlock className="h-4 w-28 max-w-full rounded-md" />
          </>
        ) : (
          <>
            <SkeletonBlock className="h-9 w-20 rounded-lg" />
            <SkeletonBlock className="h-5 w-12 rounded-full" />
            <SkeletonBlock className="h-5 w-32 rounded-md" />
          </>
        )}
        {visual !== undefined ? (
          <SkeletonBlock
            className={cn('w-full rounded-lg', isKpi ? 'mt-1 h-5.5' : 'mt-auto h-8')}
          />
        ) : null}
      </article>
    );
  }

  const isError = state === 'error';
  const isEmpty = !isError && (value === null || value === undefined);
  const missing = isError || isEmpty;
  const retryLabel = typeof label === 'string' ? `Volver a cargar ${label}` : 'Volver a cargar';
  const isInteractive = interactive && !isError && (asChild ? !isEmpty : Boolean(onActivate));
  const isLink = isInteractive && asChild;
  const isSelected = isKpi && Boolean(isActive) && !isError;

  const labelNode = (
    <span className="block text-sm font-medium text-iwana-neutral-800 dark:text-iwana-neutral-300">
      {label}
    </span>
  );

  const retryButton = (buttonProps: Partial<ButtonProps>) => (
    <Button
      type="button"
      {...buttonProps}
      aria-label={retryLabel}
      onClick={() => {
        restoreFocusRef.current = true;
        setRetried(true);
        onRetry?.();
        cardRef.current?.focus();
      }}
    >
      Volver a cargar
    </Button>
  );

  // Un número es un conteo; un importe o una cantidad con unidad llega ya como texto.
  const figure = typeof value === 'number' ? formatInt(value) : value;

  const arrow = <ArrowRight aria-hidden="true" className={cn('size-4 shrink-0', mutedClassName)} />;

  // Un texto (importe o cantidad con unidad) no cabe entero en una tarjeta estrecha: baja de talla
  // según el ancho del contenido y su largo, siempre con 34 px de línea. Con menos de 180 px va en
  // `text-xl`; desde 15 caracteres (importe de ocho cifras con centavos), ya con menos de 230; desde
  // 12, `text-base` con menos de 150. Uno corto y suelto (sin `longestValueLength`, hasta 9
  // caracteres: «$ 3.483 M») cabe entero y solo baja con menos de 130.
  const isShortLoneText =
    longestValueLength === undefined && typeof value === 'string' && value.length <= 9;
  const isTextFigure = typeof value === 'string';
  const textLength = typeof value === 'string' ? (longestValueLength ?? value.length) : 0;
  const kpiFigure = (
    <span
      className={cn(
        'block whitespace-nowrap text-kpi font-bold tabular-nums text-iwana-primary dark:text-white',
        isTextFigure && (isShortLoneText ? '@max-[130px]:text-xl/8.5' : '@max-[180px]:text-xl/8.5'),
        textLength >= 15 && '@max-[230px]:text-xl/8.5',
        textLength >= 12 && '@max-[150px]:text-base/8.5',
      )}
    >
      {figure}
    </span>
  );

  const defaultBody = () => (
    <>
      {eyebrow ? (
        <span className={cn('portal-eyebrow-muted block', mutedClassName)}>{eyebrow}</span>
      ) : null}
      {isLink ? (
        <span className="flex items-center justify-between gap-2">
          {labelNode}
          {arrow}
        </span>
      ) : (
        labelNode
      )}
      {missing ? (
        <span className={cn('mt-1 block text-sm font-medium', mutedClassName)}>Sin dato</span>
      ) : (
        <span className="mt-1 block font-sans text-3xl font-bold tabular-nums text-iwana-primary dark:text-white">
          {figure}
          {total !== undefined && total !== null ? (
            <span className={cn('ml-1 text-sm font-normal', mutedClassName)}>
              / {typeof total === 'number' ? formatInt(total) : total}
            </span>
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
          {isError && onRetry
            ? retryButton({ variant: 'secondary', size: 'sm' })
            : missing
              ? null
              : visual}
        </span>
      ) : null}
      {isActive ? <span className="sr-only"> (seleccionada)</span> : null}
    </>
  );

  // Sin márgenes entre filas salvo la franja: 20 + 34 + 16 (+ 4 + 22) da los 96 o 122 px.
  const kpiBody = () => (
    <>
      <span className="flex h-5 w-full items-center justify-between gap-2">
        <span
          // `tracking-tight`: «Productos y servicios» cabe a 375 y 1024 px sin cambiar el texto.
          className={cn(
            'min-w-0 truncate text-sm leading-5 font-medium tracking-tight',
            strongMutedClassName,
          )}
          title={typeof label === 'string' ? label : undefined}
        >
          {label}
        </span>
        {isLink ? arrow : null}
        {isSelected ? (
          <Check
            aria-hidden="true"
            className="size-4 shrink-0 text-iwana-primary dark:text-iwana-primary-300"
          />
        ) : null}
      </span>
      {missing ? (
        <span className={cn('block text-sm leading-8.5 font-medium', strongMutedClassName)}>
          Sin dato
        </span>
      ) : isTextFigure ? (
        <span className="@container block w-full">{kpiFigure}</span>
      ) : (
        kpiFigure
      )}
      {isError && onRetry ? (
        retryButton({
          variant: 'link',
          // `inline` quita la caja de 44 px, que alargaba la tarjeta; con puntero grueso la zona
          // táctil se repone alrededor (24 + 10 por lado) sin ocupar alto.
          inline: true,
          className:
            'relative -my-1 min-h-6 self-start text-xs leading-4 pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-inset-y-2.5',
        })
      ) : isError || description ? (
        <span
          className={cn('block w-full truncate text-xs leading-4', strongMutedClassName)}
          title={!isError && typeof description === 'string' ? description : undefined}
        >
          {isError ? 'No se pudo cargar' : description}
        </span>
      ) : null}
      {visual !== undefined ? (
        <span className="mt-1 flex h-5.5 w-full items-end">{missing ? null : visual}</span>
      ) : null}
    </>
  );
  const body = isKpi ? kpiBody() : defaultBody();

  const shellClassName = cn(
    metricCardBaseVariants({ size }),
    kpiHeightClassName,
    isActive && 'border-iwana-primary shadow-iwana-active dark:border-iwana-primary-300',
    isSelected && selectedKpiClassName,
    isInteractive &&
      !isActive &&
      'transition-colors hover:border-iwana-neutral-400 dark:hover:border-iwana-neutral-500',
    isInteractive && interactiveFocusClassName,
    className,
  );

  if (isLink) {
    return (
      <Slot ref={cardRef} className={shellClassName} {...rest}>
        <Slottable>{children}</Slottable>
        {body}
      </Slot>
    );
  }

  if (isInteractive && onActivate) {
    return (
      <button
        {...(rest as React.ButtonHTMLAttributes<HTMLButtonElement>)}
        ref={cardRef as React.Ref<HTMLButtonElement>}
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
      {...focusProps}
      className={cn(shellClassName, focusRingClassName)}
    >
      {body}
    </article>
  );
}

export interface MetricGridProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Tarjetas por fila desde 640 px de contenedor (v2.68); por debajo son siempre dos. */
  columns?: 3 | 4 | undefined;
}

/**
 * Rejilla de indicadores (v2.61): grupo nombrado, dos tarjetas en fila y cuatro (o tres) desde
 * 640 px de contenedor. El nombre (`aria-label`) es de la pantalla.
 */
export const MetricGrid = React.forwardRef<HTMLDivElement, MetricGridProps>(
  ({ className, columns = 4, ...props }, ref) => (
    <div className="@container">
      <div
        ref={ref}
        role="group"
        className={cn(
          'grid grid-cols-2 gap-2 @min-[40rem]:gap-3',
          columns === 3 ? '@min-[40rem]:grid-cols-3' : '@min-[40rem]:grid-cols-4',
          className,
        )}
        {...props}
      />
    </div>
  ),
);
MetricGrid.displayName = 'MetricGrid';
