'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useLatestRequest } from './use-latest-request';

/**
 * Lectura de existencias: se repite cuando cambia `key` y solo la última respuesta escribe. Mientras
 * recarga conserva lo anterior; si falla, lo descarta para no mostrar una cifra desactualizada.
 */
export function useStockQuery<T>(fetcher: () => Promise<T>, key: string) {
  const request = useLatestRequest();
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;
  const [state, setState] = useState<{ data: T | null; loading: boolean; failed: boolean }>({
    data: null,
    loading: true,
    failed: false,
  });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const load = request.begin();
    setState((current) => ({ ...current, loading: true, failed: false }));
    fetcherRef.current().then(
      (data) => {
        if (load.end()) setState({ data, loading: false, failed: false });
      },
      () => {
        if (load.end()) setState({ data: null, loading: false, failed: true });
      },
    );
  }, [attempt, key, request]);

  const reload = useCallback(() => setAttempt((value) => value + 1), []);
  return { ...state, reload };
}
