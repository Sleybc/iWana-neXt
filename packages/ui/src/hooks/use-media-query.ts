'use client';

import * as React from 'react';

/**
 * `true` si el viewport cumple la consulta (p. ej. `(min-width: 1024px)`); reactivo a los cambios.
 * `serverSnapshot` es el valor del render de servidor, de la hidratación y de un entorno sin
 * `matchMedia` (contrato DS §3.41.13, fila 20): quien lo pasa decide qué asume en esos casos.
 */
export function useMediaQuery(query: string, serverSnapshot: boolean): boolean {
  const subscribe = React.useCallback(
    (onChange: () => void) => {
      if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
        return () => undefined;
      }
      const list = window.matchMedia(query);
      list.addEventListener('change', onChange);
      return () => list.removeEventListener('change', onChange);
    },
    [query],
  );
  return React.useSyncExternalStore(
    subscribe,
    () =>
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia(query).matches
        : serverSnapshot,
    () => serverSnapshot,
  );
}
