'use client';

import { createContext, useCallback, useContext, useEffect, useRef } from 'react';

/**
 * «Campo tocado» (§3.16, requisito 5): tras editar un campo, el velo de la capa deja de cerrarla.
 * Compartido por `Dialog` y `OperationalSidePeek`. Se limpia al abrir y al cerrar.
 *
 * Los controles nativos marcan por los eventos DOM `input`/`change`. Los que no los despachan
 * (`Select`, `DatePicker`, `Switch`, `SegmentedControl`, `MultiSelect`) llaman `useMarkTouched()`
 * al cambiar de valor; el contexto no cambia la API pública y fuera de una capa no hace nada.
 */
export const TouchedFieldsContext = createContext<() => void>(() => undefined);

/** Devuelve la función que marca «tocado» la capa contenedora (no-op fuera de una capa). */
export const useMarkTouched = () => useContext(TouchedFieldsContext);

export function useTouchedFields(open: boolean) {
  const touchedRef = useRef(false);

  useEffect(() => {
    touchedRef.current = false;
    return () => {
      touchedRef.current = false;
    };
  }, [open]);

  const markTouched = useCallback(() => {
    touchedRef.current = true;
  }, []);

  return {
    touchedRef,
    markTouched,
    /** Props de captura para el contenedor de la capa. */
    touchedProps: { onInputCapture: markTouched, onChangeCapture: markTouched },
  };
}
