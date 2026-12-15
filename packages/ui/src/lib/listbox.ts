import { overlayEdgeClassName } from '../components/ModalLayer';
import { cn } from './utils';

/**
 * Receta de la lista flotante y de su opción (contrato DS 2026-12-08 §3.10 «listbox de Select»).
 * La comparten `Select` y `Combobox`; el ancho y la posición los pone quien la monta.
 */
export const listboxSurfaceClassName = cn(
  overlayEdgeClassName,
  'max-h-[38vh] overflow-y-auto overscroll-contain rounded-2xl border bg-white p-1 shadow-iwana-overlay outline-none sm:max-h-72 dark:bg-dark-surface-3',
);

export function listboxOptionClassName({
  highlighted = false,
  selected = false,
  disabled = false,
}: {
  highlighted?: boolean;
  selected?: boolean;
  disabled?: boolean;
}): string {
  return cn(
    'flex min-h-8 w-full items-center justify-between gap-2 rounded-xl px-3 py-1.5 text-left text-sm font-medium transition-colors pointer-coarse:min-h-11',
    'text-iwana-neutral-800 dark:text-iwana-neutral-300',
    disabled && 'cursor-not-allowed opacity-50',
    !disabled &&
      highlighted &&
      'bg-iwana-neutral-100 text-iwana-primary dark:bg-dark-surface-4 dark:text-white',
    selected && 'font-semibold text-iwana-primary dark:text-white',
  );
}
