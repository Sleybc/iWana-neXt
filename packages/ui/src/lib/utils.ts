// packages/ui/src/lib/utils.ts
import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

/**
 * `tailwind-merge` no conoce las sombras de marca: sin declararlas, `shadow-iwana-rest` cae en el
 * grupo de color de sombra y `shadow-none` o `shadow-md` no lo reemplazan. Se declaran como escala
 * de sombra (contrato DS 2026-12-08 §2.3; las cuatro deprecadas siguen mientras tengan consumidores).
 * Lo mismo con el tamaño `text-kpi` (v2.61): sin declararlo lo toma por un color y el color de la
 * cifra lo descarta.
 */
const twMerge = extendTailwindMerge({
  extend: {
    classGroups: { 'font-size': [{ text: ['kpi'] }] },
    theme: {
      shadow: [
        'iwana-rest',
        'iwana-active',
        'iwana-overlay',
        'iwana-stuck',
        'iwana',
        'iwana-lg',
        'iwana-soft',
        'iwana-card',
      ],
    },
  },
});

/**
 * Combina clases Tailwind resolviendo conflictos.
 * Uso: cn('px-4 py-2', condition && 'bg-blue-500', 'px-6') → 'py-2 bg-blue-500 px-6'
 */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
