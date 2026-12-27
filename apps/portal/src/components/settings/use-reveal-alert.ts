import { useEffect, useRef } from 'react';

/**
 * Tras un error que se pinta lejos del botón, lleva el foco al aviso y lo deja a la vista
 * (spec §3). El aviso necesita `tabIndex={-1}`.
 */
export function useRevealAlert(problem: unknown) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!problem) return;
    ref.current?.focus({ preventScroll: true });
    // Centrado: la cabecera fija no lo tapa. jsdom no lo implementa.
    ref.current?.scrollIntoView?.({ block: 'center' });
  }, [problem]);

  return ref;
}
