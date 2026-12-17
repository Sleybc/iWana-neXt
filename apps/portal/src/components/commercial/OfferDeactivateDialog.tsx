'use client';

import type { RefObject } from 'react';
import { CircleAlert } from 'lucide-react';
import { Alert, AlertDescription, ConfirmDialog } from '@iwana/ui';

interface OfferDeactivateDialogProps {
  target: { id: string; name: string } | null;
  /** «combo» o «promoción». */
  noun: string;
  feminine: boolean;
  loading: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: () => void;
  fallbackFocusRef: RefObject<HTMLElement | null>;
}

/** Confirmación de «Desactivar» (§3.40): `primary`, porque no destruye; el foco inicial va a «Cancelar». */
export function OfferDeactivateDialog({
  target,
  noun,
  feminine,
  loading,
  error,
  onCancel,
  onConfirm,
  fallbackFocusRef,
}: OfferDeactivateDialogProps) {
  return (
    <ConfirmDialog
      open={target !== null}
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
      title={`¿Desactivar ${feminine ? 'la' : 'el'} ${noun} «${target?.name ?? ''}»?`}
      description={`Dejará de aplicarse mientras esté ${feminine ? 'inactiva' : 'inactivo'}. Puedes volver a activarlo cuando quieras.`}
      confirmLabel={`Desactivar ${noun}`}
      tone="primary"
      loading={loading}
      onConfirm={onConfirm}
      returnFocusFallbackRef={fallbackFocusRef}
    >
      {error ? (
        <Alert variant="error" icon={<CircleAlert />}>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
    </ConfirmDialog>
  );
}
