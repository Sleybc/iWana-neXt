import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '../lib/utils';

/**
 * Componente Badge del sistema de diseño iWana neXt (contrato DS 2026-12-08 §3.11).
 * Usado en tablas, fichas y listas para estados. Un `error` no se posa sobre `dark-surface-4`
 * (4,02:1, falla). Los pares de color no cambian con el tamaño.
 */
const badgeVariants = cva(
  // Icono de 12 px por defecto, con especificidad cero (`:where`): cualquier clase del icono gana.
  'inline-flex items-center gap-1 rounded-full text-xs font-medium whitespace-nowrap [:where(&_svg)]:size-3 [:where(&_svg)]:shrink-0',
  {
    variants: {
      variant: {
        success: 'bg-success-50 text-success-700 dark:bg-success-500/15 dark:text-success-400',
        warning: 'bg-warning-50 text-warning-700 dark:bg-warning-500/15 dark:text-warning-400',
        error: 'bg-error-50 text-error-700 dark:bg-error-500/15 dark:text-error-400',
        // `info` es alias de `primary` (idénticas hoy); se retira con la ola 6.
        info: 'bg-iwana-primary-100 text-iwana-primary dark:bg-iwana-primary-800/50 dark:text-iwana-primary-200',
        neutral:
          'bg-iwana-neutral-100 text-iwana-neutral-800 dark:bg-dark-surface-4 dark:text-iwana-neutral-300',
        primary:
          'bg-iwana-primary-100 text-iwana-primary dark:bg-iwana-primary-800/50 dark:text-iwana-primary-200',
        lime: 'bg-iwana-secondary-100 text-iwana-secondary-900 dark:bg-iwana-secondary-700/20 dark:text-iwana-secondary-400',
      },
      // `md` es el chip de etiqueta de `EntityHeader` (§3.14).
      size: {
        sm: 'h-5 px-2',
        md: 'h-6 px-3',
      },
    },
    defaultVariants: {
      variant: 'neutral',
      size: 'sm',
    },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>, VariantProps<typeof badgeVariants> {
  /**
   * Color que es dato del usuario (etiquetas del suscriptor), no marca (§3.11, v2.35 E4b): `#RRGGBB`.
   * El texto es negro o blanco, el de mayor razón de contraste (peor caso 4,585:1). Si no cumple el
   * formato, cae a `neutral`. Sustituye al `variant` cuando es válido.
   */
  dataColor?: `#${string}` | undefined;
  /** Valor técnico que se compara carácter a carácter (código de promoción): suma `font-mono` (v2.38, d.3). */
  mono?: boolean | undefined;
}

const DATA_COLOR = /^#([0-9a-fA-F]{2})([0-9a-fA-F]{2})([0-9a-fA-F]{2})$/;

/** Luminancia relativa WCAG de un color `#RRGGBB` ya validado. */
function luminance(match: RegExpExecArray): number {
  const [r, g, b] = [match[1], match[2], match[3]].map((hex) => {
    const channel = parseInt(hex as string, 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function Badge({ className, variant, size, dataColor, mono, style, ...props }: BadgeProps) {
  const match = dataColor ? DATA_COLOR.exec(dataColor) : null;
  if (!match) {
    return (
      <span
        className={cn(
          badgeVariants({ variant: dataColor ? 'neutral' : variant, size }),
          mono && 'font-mono',
          className,
        )}
        style={style}
        {...props}
      />
    );
  }
  // El cruce entre texto negro y blanco está en L = 0,179: ahí ambos dan 4,585:1.
  const textClassName = luminance(match) > 0.179 ? 'text-black' : 'text-white';
  return (
    <span
      className={cn(
        badgeVariants({ variant: null, size }),
        textClassName,
        mono && 'font-mono',
        className,
      )}
      style={{ backgroundColor: dataColor as string, ...style }}
      {...props}
    />
  );
}

export { Badge, badgeVariants };
