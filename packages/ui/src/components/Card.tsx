// packages/ui/src/components/Card.tsx
import * as React from 'react';
import { interactiveFocusClassName } from '../focus';
import { cn } from '../lib/utils';

/**
 * Card / Panel del sistema de diseño iWana neXt (contrato DS 2026-12-08 §3.3): una sola pieza.
 * Contenedor en reposo = borde 1 px `line` + sombra suave `soft` (v2.53, §2.3; nula en oscuro); la
 * sombra marcada es solo de `active`. Sin `'use client'`: cada `Card` declara su densidad y relleno en
 * variables CSS propias, que las partes (`CardHeader`, `CardContent`…) heredan de la tarjeta más
 * cercana (una anidada no toma las de fuera), así que sigue siendo renderizable desde Server Components.
 */
const cardSpacingClassName = {
  default:
    '[--card-px:calc(var(--spacing)*5)] [--card-py:calc(var(--spacing)*4)] [--card-pad:calc(var(--spacing)*5)]',
  compact:
    '[--card-px:calc(var(--spacing)*4)] [--card-py:calc(var(--spacing)*3)] [--card-pad:calc(var(--spacing)*4)]',
};

type CardVariant = 'default' | 'soft' | 'interactive' | 'active' | 'danger' | 'glass' | 'outline';

const cardVariantClassName: Record<CardVariant, string> = {
  default: '',
  // Pozo interior: nunca una card con sombra dentro de otra card.
  soft: 'border-line-subtle bg-iwana-surface-soft shadow-none dark:bg-dark-surface-3',
  // Clicable: sin sombra marcada al pasar el cursor.
  interactive: cn(
    'hover:border-iwana-neutral-400 dark:hover:border-iwana-neutral-500',
    interactiveFocusClassName,
  ),
  // En edición o seleccionada (igual que el KPI seleccionado, §3.5).
  active: 'border-iwana-primary shadow-iwana-active dark:border-iwana-primary-300',
  // Bloque de acciones destructivas de una página (§3.18); el título lo tiñe `CardTitle`.
  danger: 'border-error-600/40 dark:border-error-400/40',
  // Deprecado: `glass` sale de `Card` y vive en `AuthPremiumShell` (contrato §3.3); se retira con él.
  glass: 'border-white/20 bg-white/10 shadow-none backdrop-blur-md dark:bg-white/10',
  // Deprecado: `outline` es el `default` actual; alias hasta migrar sus llamadores (contrato §5).
  outline: '',
};

export interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  variant?: CardVariant;
  /** `compact`: cabecera `px-4 py-3` y cuerpo `p-4`. Absorbe `dense`. */
  density?: 'default' | 'compact';
  /** `none`: cuerpo sin relleno (tabla dentro del panel). */
  padding?: 'default' | 'none';
  /** `aria-busy`; el contenido se sustituye por skeleton, nunca por `opacity`. */
  busy?: boolean;
}

const Card = React.forwardRef<HTMLDivElement, CardProps>(
  (
    { className, variant = 'default', density = 'default', padding = 'default', busy, ...props },
    ref,
  ) => (
    <div
      ref={ref}
      data-variant={variant}
      data-density={density}
      data-padding={padding}
      aria-busy={busy || undefined}
      className={cn(
        'group/card rounded-2xl border border-line bg-white shadow-iwana-soft dark:bg-dark-surface-2',
        cardSpacingClassName[density],
        padding === 'none' && '[--card-pad:0px]',
        cardVariantClassName[variant],
        className,
      )}
      {...props}
    />
  ),
);
Card.displayName = 'Card';

const CardHeader = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      className={cn(
        'flex items-start justify-between gap-4 border-b border-line-subtle px-(--card-px,1.25rem) py-(--card-py,1rem)',
        className,
      )}
      {...props}
    />
  ),
);
CardHeader.displayName = 'CardHeader';

export interface CardTitleProps extends React.HTMLAttributes<HTMLHeadingElement> {
  /** Nivel del encabezado según el lugar de la página; por defecto `h3`. */
  as?: 'h2' | 'h3' | 'h4';
}

const CardTitle = React.forwardRef<HTMLHeadingElement, CardTitleProps>(
  ({ className, as: Heading = 'h3', ...props }, ref) => (
    <Heading
      ref={ref}
      className={cn(
        'text-base font-semibold text-iwana-primary group-data-[variant=danger]/card:text-error-700 dark:text-white/90 dark:group-data-[variant=danger]/card:text-error-400',
        className,
      )}
      {...props}
    />
  ),
);
CardTitle.displayName = 'CardTitle';

const CardDescription = React.forwardRef<
  HTMLParagraphElement,
  React.HTMLAttributes<HTMLParagraphElement>
>(({ className, ...props }, ref) => (
  <p
    ref={ref}
    className={cn('mt-1 text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400', className)}
    {...props}
  />
));
CardDescription.displayName = 'CardDescription';

const CardContent = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div ref={ref} className={cn('p-(--card-pad,1.25rem)', className)} {...props} />
  ),
);
CardContent.displayName = 'CardContent';

const CardFooter = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      className={cn(
        'flex items-center justify-end gap-2 border-t border-line-subtle px-(--card-px,1.25rem) py-3',
        className,
      )}
      {...props}
    />
  ),
);
CardFooter.displayName = 'CardFooter';

export { Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter };
