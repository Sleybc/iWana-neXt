import { useCallback, useState } from 'react';
import { useLatestRequest } from './use-latest-request';

/**
 * Totales agregados por el servidor. `data` en `null` sin `failed` = cargando; un fallo descarta
 * la cifra anterior para no mostrar una desactualizada. `fetcher` debe ser estable.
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
      if (load.end()) setState({ data: null, failed: true });
    }
  }, [fetcher, request]);

  return { ...state, reload };
}
