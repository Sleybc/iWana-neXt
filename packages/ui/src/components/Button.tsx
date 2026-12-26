// packages/ui/src/components/Button.tsx
'use client';

import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '../lib/utils';
import { interactiveFocusClassName } from '../focus';

/**
 * Componente Button del sistema de diseño iWana neXt (contrato DS 2026-12-08 §3.1 y §2.5).
 * Variantes: primary (CTA de página y acción de sección/modal), secondary (absorbe `outline`),
 * ghost, destructive, softDestructive, lime (marca/auth/avance explícito; no es CTA operativo), link
 * y bare (v2.35: solo el foco; medio o fila multilínea donde el contenido pone la presentación).
 * Tamaños: sm 32 px, md 40 px (defecto), icon, icon-sm; 44 px con puntero grueso (`pointer-coarse`);
 * icon-lg (v2.37): 44×44 con cualquier puntero, para el disparador que debe medir 44 siempre;
 * lg (v2.38): `h-11 px-4`, 44 px con cualquier puntero, para el botón de texto cuyo CA exige 44 px
 * (no es el `lg` de 48 px retirado en la ola 0); v2.39 (A): `link` suelto y `bare` admiten `lg`
 * (`min-h-11 min-w-11`) y no se combina con `inline`.
 * Estilo «Suave» (v2.53): `rounded-full` y `font-semibold` en toda variante con rótulo o icono
 * (`link` y `bare` conservan su forma y su peso); solo `primary` lleva sombra (`shadow-iwana-rest`,
 * nula en oscuro). Los botones bajo `AuthPremiumShell` fijan su forma en `auth-form-styles.ts`. Foco único `--color-focus` con desfase (§2.4).
 * ADR-026: shadcn/ui + CVA.
 */
// El borde de `secondary` es `iwana-primary` al 25 % (v0.1.1; decisión P1 del plan estilo suave, que
// precede al `primary-300` que el contrato v2.53 dejó pendiente); el hover sube a `iwana-primary` pleno
// (§3.1, errata de v2.53). El oscuro no cambia.
const secondaryClassName =
  'border border-iwana-primary/25 bg-white text-iwana-primary hover:border-iwana-primary hover:bg-iwana-primary-50 active:bg-iwana-primary-100 dark:border-iwana-primary-300/40 dark:bg-dark-surface-2 dark:text-iwana-primary-300 dark:hover:border-iwana-primary-300 dark:hover:bg-dark-surface-3 dark:active:bg-dark-surface-4';

const buttonVariants = cva(
  cn(
    'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-full text-sm font-semibold transition-colors duration-150 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 aria-busy:cursor-progress [&_svg]:size-4 [&_svg]:shrink-0',
    interactiveFocusClassName,
  ),
  {
    variants: {
      variant: {
        // Marca / auth / avance explícito — no es el CTA default de página (enmienda CTO 2026-07-23).
        lime: 'bg-iwana-secondary-700 text-white hover:bg-iwana-secondary-800 active:bg-iwana-secondary-900 dark:bg-iwana-secondary dark:text-iwana-primary dark:hover:bg-iwana-secondary-400 dark:active:bg-iwana-secondary-300',
        // CTA de página y acciones de sección/modal. El oscuro sube a primary-500 para 6,97:1.
        primary:
          'bg-iwana-primary text-white shadow-iwana-rest hover:bg-iwana-primary-600 active:bg-iwana-primary-800 dark:bg-iwana-primary-500 dark:hover:bg-iwana-primary-600 dark:active:bg-iwana-primary-800',
        secondary: secondaryClassName,
        // Alias de `secondary` durante un ciclo (§3.1); se retira con la ola 6.
        outline: secondaryClassName,
        ghost:
          'text-iwana-neutral-800 hover:bg-iwana-neutral-100 hover:text-iwana-primary active:bg-iwana-neutral-200 dark:text-iwana-neutral-300 dark:hover:bg-dark-surface-3 dark:hover:text-white dark:active:bg-dark-surface-4',
        // `error-*` no tiene escalón 800: active = hover.
        destructive: 'bg-error-600 text-white hover:bg-error-700 active:bg-error-700',
        softDestructive:
          'border border-error-600/40 bg-white text-error-700 hover:bg-error-50 active:bg-error-50 dark:border-error-400/40 dark:bg-dark-surface-2 dark:text-error-400 dark:hover:bg-[color-mix(in_oklab,var(--color-error-500)_10%,var(--color-dark-surface-2))] dark:active:bg-[color-mix(in_oklab,var(--color-error-500)_20%,var(--color-dark-surface-2))]',
        // Dentro de una fila seleccionada (v2.38, d.1): secondary-800 en claro (6,29:1 sobre primary-50);
        // el par oscuro es obligatorio, o la clase clara pisaría el color oscuro.
        link: 'rounded-sm font-medium text-iwana-secondary-700 underline-offset-4 hover:underline group-aria-selected/row:text-iwana-secondary-800 group-data-[selected=true]/row:text-iwana-secondary-800 dark:text-iwana-secondary-400 dark:group-aria-selected/row:text-iwana-secondary-400 dark:group-data-[selected=true]/row:text-iwana-secondary-400 group-data-[tinted=true]/alert:text-iwana-secondary-800 dark:group-data-[tinted=true]/alert:text-iwana-secondary-400',
        // v2.35 (E4a): sin fondo, borde, relleno, alto ni hover; el contenido pone la presentación.
        // Es la base de `ListRow`; `size` no se aplica salvo `lg` (v2.39, A: `min-h-11 min-w-11`).
        bare: 'h-auto justify-start rounded-xl p-0 text-left font-normal whitespace-normal text-inherit pointer-coarse:min-h-11',
      },
      size: {
        sm: 'h-8 px-3 pointer-coarse:h-11 pointer-coarse:min-w-11',
        md: 'h-10 px-4 pointer-coarse:h-11',
        lg: 'h-11 px-4',
        icon: 'size-10 p-0 pointer-coarse:size-11',
        'icon-sm': 'size-8 p-0 pointer-coarse:size-11',
        'icon-lg': 'size-11 p-0',
      },
      // Solo `link`: en línea dentro de una frase (sin objetivo táctil) o suelto (§3.1, «Enlace»).
      inline: { true: '', false: '' },
    },
    compoundVariants: [
      {
        variant: 'link',
        inline: false,
        className: 'h-auto p-0 pointer-coarse:min-h-11 pointer-coarse:min-w-11',
      },
      // v2.39 (A): `lg` suelto = caja de toque de 44 px; el texto no cambia de tamaño.
      {
        variant: 'link',
        inline: false,
        size: 'lg',
        className: 'min-h-11 min-w-11',
      },
      {
        variant: 'bare',
        size: 'lg',
        className: 'h-auto p-0 min-h-11 min-w-11',
      },
      {
        variant: 'link',
        inline: true,
        className: 'h-auto min-w-0 p-0 pointer-coarse:h-auto pointer-coarse:min-w-0',
      },
    ],
    defaultVariants: {
      variant: 'primary',
      size: 'md',
      inline: false,
    },
  },
);

export interface ButtonProps
  extends
    Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'children'>,
    Omit<VariantProps<typeof buttonVariants>, 'inline'> {
  asChild?: boolean;
  /**
   * Envío en curso (§3.1): `aria-disabled` + `aria-busy`, spinner antes del rótulo y clic bloqueado.
   * No es `disabled`: el botón conserva el foco y el lector sigue anunciándolo como «ocupado».
   */
  loading?: boolean;
  /** Solo `variant="link"`: enlace dentro de una frase (sin objetivo táctil de 44 px). */
  inline?: boolean;
  children?: React.ReactNode;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      className,
      variant,
      size,
      inline = false,
      asChild = false,
      loading = false,
      children,
      disabled,
      onClick,
      ...props
    },
    ref,
  ) => {
    const Comp = asChild ? Slot : 'button';
    return (
      <Comp
        className={cn(
          // `bare` no tiene tamaño (`null` anula el defecto `md`) salvo `lg` (v2.39, A).
          buttonVariants({
            variant,
            size: variant === 'bare' && size !== 'lg' ? null : size,
            inline,
          }),
          className,
        )}
        ref={ref}
        disabled={disabled}
        aria-busy={loading || undefined}
        aria-disabled={loading || undefined}
        onClick={(event: React.MouseEvent<HTMLButtonElement>) => {
          // Bloquea clic y envío del `<form>`: `aria-disabled` no los impide por sí solo.
          if (loading) {
            event.preventDefault();
            return;
          }
          onClick?.(event);
        }}
        {...props}
      >
        {loading ? (
          <>
            <svg
              className="size-4 animate-spin motion-reduce:animate-none"
              xmlns="http://www.w3.org/2000/svg"
              fill="none"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <circle
                className="opacity-25"
                cx="12"
                cy="12"
                r="10"
                stroke="currentColor"
                strokeWidth="4"
              />
              <path
                className="opacity-75"
                fill="currentColor"
                d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
              />
            </svg>
            <span>{children}</span>
          </>
        ) : (
          children
        )}
      </Comp>
    );
  },
);
Button.displayName = 'Button';

export { Button, buttonVariants };
