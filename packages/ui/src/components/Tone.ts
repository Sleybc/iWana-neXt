import { cva } from 'class-variance-authority';
import { cn } from '../lib/utils';

/**
 * Patrón tonal compartido (U-4, contrato DS 2026-11-21 §2; escala warning por U-5 §6).
 * Superficie: tinte -50 en claro y -500 al 15 % en oscuro. `progress` (lima) no es un tono.
 */
export type Tone = 'neutral' | 'primary' | 'success' | 'warning' | 'error';

export const toneSurfaceVariants = cva('', {
  variants: {
    tone: {
      neutral: 'border-line bg-iwana-surface-soft dark:bg-dark-surface-3',
      primary:
        'border-iwana-primary/20 bg-iwana-primary-50 dark:border-iwana-primary-400/30 dark:bg-iwana-primary-800/50',
      success:
        'border-success-500/20 bg-success-50 dark:border-success-500/30 dark:bg-success-500/15',
      warning:
        'border-warning-500/20 bg-warning-50 dark:border-warning-500/30 dark:bg-warning-500/15',
      error: 'border-error-500/20 bg-error-50 dark:border-error-500/30 dark:bg-error-500/15',
    },
  },
  defaultVariants: { tone: 'neutral' },
});

export const toneTextVariants = cva('', {
  variants: {
    tone: {
      neutral: 'text-iwana-neutral-800 dark:text-iwana-neutral-300',
      primary: 'text-iwana-primary dark:text-iwana-primary-200',
      success: 'text-success-700 dark:text-success-400',
      warning: 'text-warning-700 dark:text-warning-400',
      error: 'text-error-700 dark:text-error-400',
    },
  },
  defaultVariants: { tone: 'neutral' },
});

/** Color del icono de un aviso: tono-600 en claro y tono-500 en oscuro (3:1 sobre el tinte, §3.4). */
export const toneIconClassName: Record<Tone, string> = {
  neutral: 'text-iwana-neutral-800 dark:text-iwana-neutral-300',
  primary: 'text-iwana-primary dark:text-iwana-primary-300',
  success: 'text-success-600 dark:text-success-500',
  warning: 'text-warning-600 dark:text-warning-500',
  error: 'text-error-600 dark:text-error-500',
};

/**
 * Intensidad de relleno para escalas ordinales (contrato DS v1.1 §5.5). `graphic` (contrato
 * 2026-12-08 §3.5bis) es el relleno de un objeto gráfico: tono-600 en claro y tono-500 en oscuro.
 */
export type FillEmphasis = 'soft' | 'default' | 'strong' | 'graphic';

const toneFillBaseVariants = cva('', {
  variants: {
    tone: {
      neutral: 'bg-iwana-neutral-400 dark:bg-iwana-neutral-500',
      primary: 'bg-iwana-primary',
      success: 'bg-success-500',
      warning: 'bg-warning-500',
      error: 'bg-error-500',
    },
    emphasis: {
      soft: '',
      default: '',
      strong: '',
      graphic: '',
    },
  },
  // Solo donde la tabla §5.5 da un valor distinto de `default`.
  compoundVariants: [
    { tone: 'primary', emphasis: 'soft', className: 'bg-iwana-primary-400' },
    // En oscuro `iwana-primary` no se ve sobre la superficie (≈1,1:1): contrato 2026-12-08 §3.5bis,
    // «Corrección que arrastra». `soft` ya es `primary-400`, visible en ambos temas.
    { tone: 'primary', emphasis: 'default', className: 'dark:bg-iwana-primary-300' },
    { tone: 'primary', emphasis: 'strong', className: 'dark:bg-iwana-primary-300' },
    { tone: 'warning', emphasis: 'soft', className: 'bg-warning-400' },
    { tone: 'warning', emphasis: 'strong', className: 'bg-warning-600' },
    { tone: 'error', emphasis: 'soft', className: 'bg-error-400' },
    { tone: 'error', emphasis: 'strong', className: 'bg-error-600' },
    {
      tone: 'neutral',
      emphasis: 'graphic',
      className: 'bg-iwana-neutral-600 dark:bg-iwana-neutral-600',
    },
    {
      tone: 'primary',
      emphasis: 'graphic',
      className: 'bg-iwana-primary dark:bg-iwana-primary-300',
    },
    { tone: 'success', emphasis: 'graphic', className: 'bg-success-600 dark:bg-success-500' },
    { tone: 'warning', emphasis: 'graphic', className: 'bg-warning-600 dark:bg-warning-500' },
    { tone: 'error', emphasis: 'graphic', className: 'bg-error-600 dark:bg-error-500' },
  ],
  defaultVariants: { tone: 'neutral', emphasis: 'default' },
});

/** Relleno de punto o tramo; `cn` resuelve el cruce entre el valor base y el de `emphasis`. */
export function toneFillVariants(
  opts: { tone?: Tone | null | undefined; emphasis?: FillEmphasis | null | undefined } = {},
): string {
  return cn(toneFillBaseVariants(opts));
}

/** Texto atenuado sobre una superficie tonal (contrato DS v1.1 §2.1). */
export const toneMutedTextVariants = cva('', {
  variants: {
    tone: {
      neutral: 'text-iwana-neutral-700 dark:text-iwana-neutral-400',
      primary: 'text-iwana-neutral-700 dark:text-iwana-neutral-400',
      success: 'text-iwana-neutral-800 dark:text-iwana-neutral-200',
      warning: 'text-iwana-neutral-800 dark:text-iwana-neutral-200',
      error: 'text-iwana-neutral-800 dark:text-iwana-neutral-200',
    },
  },
  defaultVariants: { tone: 'neutral' },
});
