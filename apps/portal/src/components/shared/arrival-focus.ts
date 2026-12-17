'use client';

import { useEffect } from 'react';
import type { RefObject } from 'react';

/**
 * R6: al terminar una página de formulario que navega, el foco llega al `h1` del destino. El
 * destino no puede saberlo por la URL, así que quien navega lo marca aquí y el destino lo consume
 * al montarse. Vive en memoria: una recarga completa lo pierde, como debe.
 */
let pending = false;

export function requestArrivalFocus(): void {
  pending = true;
}

/**
 * `ready` retrasa el foco hasta que el `h1` exista (una pantalla que carga datos antes de pintarlo
 * lo recrea al terminar); mientras tanto la marca sigue pendiente.
 */
export function useArrivalFocus(headingRef: RefObject<HTMLElement | null>, ready = true): void {
  useEffect(() => {
    if (!ready || !pending) return;
    pending = false;
    headingRef.current?.focus();
  }, [headingRef, ready]);
}
