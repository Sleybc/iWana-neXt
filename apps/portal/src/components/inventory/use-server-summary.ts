import { useCallback, useState } from 'react';
import { useLatestRequest } from './use-latest-request';

/**
 * Totales agregados por el servidor. `data` en `null` sin `failed` = cargando; `failed` con `data`
 * = la última relectura falló y la cifra es la anterior, que hay que avisar. `fetcher` estable.
 */
export function useServerSummary<T>(fetcher: () => Promise<T>) {
  const request = useLatestRequest();
  const [state, setState] = useState<{ data: T | null; failed: boolean }>({
    data: null,
    failed: false,
  });

  const reload = useCallback(async () => {
    const load = request.begin();
    try {
      const data = await fetcher();
      if (load.end()) setState({ data, failed: false });
    } catch {
      if (load.end()) setState((current) => ({ data: current.data, failed: true }));
    }
  }, [fetcher, request]);

  return { ...state, reload };
}
