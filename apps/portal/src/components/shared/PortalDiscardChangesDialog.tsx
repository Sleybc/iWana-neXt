'use client';

import { PortalConfirmationDialog } from './PortalConfirmationDialog';

interface PortalDiscardChangesDialogProps {
  open: boolean;
  title?: string;
  description?: string;
  onConfirm: () => void;
  onCancel: () => void;
}

export function PortalDiscardChangesDialog({
  title = 'Descartar cambios',
  description = 'Tienes cambios sin guardar. Si cierras ahora, se perderán.',
  ...props
}: PortalDiscardChangesDialogProps) {
  return (
    <PortalConfirmationDialog
      {...props}
      title={title}
      description={description}
      cancelLabel="Seguir editando"
      confirmLabel="Descartar cambios"
    />
  );
}
