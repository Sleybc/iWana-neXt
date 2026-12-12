import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '../lib/utils';

/**
 * Componente Badge del sistema de diseño iWana neXt (contrato DS 2026-12-08 §3.11).
 * Usado en tablas, fichas y listas para estados. Un `error` no se posa sobre `dark-surface-4`
 * (4,02:1, falla). Los pares de color no cambian con el tamaño.
 */
const badgeVariants = cva(
  'inline-flex items-center gap-1 rounded-full text-xs font-medium whitespace-nowrap',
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
  extends React.HTMLAttributes<HTMLSpanElement>, VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, size, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant, size }), className)} {...props} />;
}

export { Badge, badgeVariants };
