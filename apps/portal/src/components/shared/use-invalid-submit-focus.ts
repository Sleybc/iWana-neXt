// R4 (CA-TR-05): tras un envío inválido el foco va al resumen de errores (2 o más) o al campo (1).
//
// react-hook-form publica `errors` y `submitCount` JUNTOS, al terminar `handleSubmit` y DESPUÉS de
// `await onInvalid(...)`. En el navegador una actualización de estado hecha dentro de `onInvalid`
// cae en un envío discreto (prioridad síncrona) y React la pinta y corre sus efectos antes de esa
// publicación: un efecto atado a un contador propio ve aún los errores anteriores (ninguno) y no
// enfoca nada. Por eso el foco se pide aquí y se concede cuando `submitCount` cambia, ya con los
// errores publicados; sirve igual al reenviar con los mismos errores o con uno puesto por `setError`.
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';

export interface InvalidSubmitFocusItem {
  fieldId: string;
}

export function useInvalidSubmitFocus({
  items,
  summaryRef,
  submitCount,
}: {
  /** Errores visibles, en el orden de lectura. */
  items: readonly InvalidSubmitFocusItem[];
  summaryRef: RefObject<HTMLElement | null>;
  /** `formState.submitCount` de react-hook-form (leerlo suscribe el componente). */
  submitCount: number;
}) {
  const pendingRef = useRef(false);
  const [tick, setTick] = useState(0);
  const itemsRef = useRef(items);
  itemsRef.current = items;

  useEffect(() => {
    if (!pendingRef.current) return;
    pendingRef.current = false;
    const list = itemsRef.current;
    if (list.length >= 2) summaryRef.current?.focus();
    else if (list.length === 1) document.getElementById(list[0]!.fieldId)?.focus();
  }, [submitCount, tick, summaryRef]);

  return {
    /** Para `onInvalid` y para un `setError` dentro de `onValid`: el foco llega con `submitCount`. */
    request: useCallback(() => {
      pendingRef.current = true;
    }, []),
    /** Para errores ya publicados fuera de `handleSubmit` (p. ej. tras `trigger()`). */
    requestNow: useCallback(() => {
      pendingRef.current = true;
      setTick((count) => count + 1);
    }, []),
  };
}
