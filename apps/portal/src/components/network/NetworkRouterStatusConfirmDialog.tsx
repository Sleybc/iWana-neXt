'use client';

import { useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { Alert, AlertDescription, AlertTitle, ConfirmDialog } from '@iwana/ui';
import { networkApi } from '@/lib/api-client';
import { getNetworkApiErrorMessage } from './network-catalog-labels';

/** Lo mínimo del router que la confirmación necesita: sirve a la fila y al detalle. */
export interface RouterStatusTarget {
  id: string;
  name: string;
  status: 'ACTIVE' | 'INACTIVE';
  version: number;
}

interface NetworkRouterStatusConfirmDialogProps {
  /** `null` cierra. */
  router: RouterStatusTarget | null;
  onClose: () => void;
  /** Tras el cambio, antes de cerrar: la pantalla recarga y avisa en su región `status`. */
  onChanged: (router: RouterStatusTarget, nextStatus: 'ACTIVE' | 'INACTIVE') => Promise<void>;
  returnFocusFallbackRef?: RefObject<HTMLElement | null>;
}

/**
 * Activar o desactivar un router pide confirmación, igual en la fila y en el detalle (D1-3,
 * decisión 4 del 2026-12-10). Solo cambia el registro del sistema; no escribe en el router.
 */
export function NetworkRouterStatusConfirmDialog({
  router,
  onClose,
  onChanged,
  returnFocusFallbackRef,
}: NetworkRouterStatusConfirmDialogProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busyRef = useRef(false);
  // Conserva el router durante la salida para que el título no parpadee vacío.
  const lastRouter = useRef<RouterStatusTarget | null>(router);
  if (router) lastRouter.current = router;
  const shown = router ?? lastRouter.current;

  useEffect(() => {
    if (router) setError(null);
  }, [router]);

  if (!shown) return null;
  const deactivating = shown.status === 'ACTIVE';
  const nextStatus = deactivating ? 'INACTIVE' : 'ACTIVE';

  const confirm = async () => {
    if (busyRef.current || !router) return;
    busyRef.current = true;
    setLoading(true);
    setError(null);
    try {
      await networkApi.setRouterStatus(router.id, router.version, nextStatus);
      await onChanged(router, nextStatus);
      onClose();
    } catch (cause) {
      setError(
        getNetworkApiErrorMessage(
          cause,
          'No pudimos actualizar el estado del router. Intenta nuevamente.',
        ),
      );
    } finally {
      busyRef.current = false;
      setLoading(false);
    }
  };

  return (
    <ConfirmDialog
      open={router !== null}
      onOpenChange={(open) => {
        if (!open && !loading) onClose();
      }}
      title={deactivating ? `¿Desactivar ${shown.name}?` : `¿Activar ${shown.name}?`}
      description={
        deactivating
          ? 'No acepta nuevas reservas; los servicios activos se conservan.'
          : 'Vuelve a aceptar nuevas reservas.'
      }
      note="Solo cambia el registro del sistema. No escribe en el router."
      confirmLabel={deactivating ? 'Desactivar router' : 'Activar router'}
      loading={loading}
      onConfirm={() => void confirm()}
      {...(returnFocusFallbackRef ? { returnFocusFallbackRef } : {})}
    >
      {error ? (
        <Alert variant="error">
          <AlertTitle>No se actualizó el router</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
    </ConfirmDialog>
  );
}
