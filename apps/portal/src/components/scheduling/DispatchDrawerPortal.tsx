'use client';

import type { ReactNode } from 'react';
import { Dialog, DialogContent } from '@iwana/ui';

interface DispatchDrawerPortalProps {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  title: string;
}

export function DispatchDrawerPortal({
  open,
  onClose,
  children,
  title,
}: DispatchDrawerPortalProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      {/* atajo: drawer como `Dialog` `placement="end"` (ancho fijo del panel; `sm` no pinta asa); pasa a `OperationalSidePeek` en 6b. */}
      <DialogContent placement="end" size="sm" aria-label={title}>
        {children}
      </DialogContent>
    </Dialog>
  );
}
