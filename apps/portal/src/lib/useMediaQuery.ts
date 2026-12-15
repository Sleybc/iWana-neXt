'use client';

import { useSyncExternalStore } from 'react';

/**
 * `true` si el viewport cumple la consulta (p. ej. `(min-width: 1024px)`); reactivo a cambios de
 * tamaño. `serverSnapshot` es el valor del render de servidor y de la hidratación. Sin `matchMedia`
 * (jsdom sin mock) es `false`, a diferencia de `useMinWidth`, que asume escritorio.
 */
export function useMediaQuery(query: string, serverSnapshot = true): boolean {
  return useSyncExternalStore(
    (onChange) => {
      if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
        return () => undefined;
      }
      const mq = window.matchMedia(query);
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    },
    () =>
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia(query).matches,
    () => serverSnapshot,
  );
}
