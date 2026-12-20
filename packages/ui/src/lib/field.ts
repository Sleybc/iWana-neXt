import { fieldFocusClassName } from '../focus';

/**
 * Caja común de los campos (Input, Select, Textarea, DatePicker y MultiSelect): contrato DS
 * 2026-12-08 §3.2. Borde `line-field` y hover `line-field-hover` (v2.53, §2.2): un solo par de
 * clases sirve a los dos temas. El alto va aparte (`fieldSizeClassName`) porque Textarea y MultiSelect crecen.
 */
export const fieldBoxClassName = [
  'w-full rounded-xl border border-line-field bg-white px-3 text-sm text-iwana-primary transition-colors',
  'placeholder:text-iwana-neutral-700 hover:border-line-field-hover',
  'dark:bg-dark-surface-3 dark:text-white/90 dark:placeholder:text-iwana-neutral-400',
  fieldFocusClassName,
  'disabled:cursor-not-allowed disabled:bg-iwana-neutral-50 disabled:opacity-50 dark:disabled:bg-dark-surface-3',
].join(' ');

/** Solo campos editables (`input`, `textarea`): en un `<button>` `:read-only` siempre coincide. */
export const fieldReadOnlyClassName =
  'read-only:bg-iwana-neutral-50 read-only:hover:border-line-field dark:read-only:bg-dark-surface-2';

/** Estado de error: borde y anillo `error`; el hover no lo pisa. Va con `aria-invalid`. */
export const fieldErrorClassName =
  'border-error-600 hover:border-error-600 focus-visible:border-error-600 focus-visible:ring-error-600 dark:border-error-400 dark:hover:border-error-400 dark:focus-visible:ring-error-400';

export type FieldSize = 'sm' | 'md' | 'lg';

/**
 * Alto y texto del campo por `size` (§2.5): 40 px por defecto, 32 px en tablas y filtros, 44 px
 * táctil; `lg` (v2.39) = 44 px con cualquier puntero, solo donde un CA lo exige.
 */
export const fieldSizeClassName: Record<FieldSize, string> = {
  md: 'h-10 pointer-coarse:h-11 pointer-coarse:text-base',
  sm: 'h-8 pointer-coarse:h-11 pointer-coarse:text-base',
  lg: 'h-11 pointer-coarse:text-base',
};
