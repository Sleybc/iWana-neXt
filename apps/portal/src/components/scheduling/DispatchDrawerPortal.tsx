'use client';

import type { ReactNode } from 'react';
import { OperationalSidePeek } from '@iwana/ui';

interface DispatchDrawerPortalProps {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  title: string;
  description?: string;
}

/** Panel lateral del despacho: `OperationalSidePeek` (§3.16), con su título, su × y su capa. */
export function DispatchDrawerPortal({
  open,
  onClose,
  children,
  title,
  description,
}: DispatchDrawerPortalProps) {
  return (
    <OperationalSidePeek
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
      title={title}
      description={description}
    >
      {children}
    </OperationalSidePeek>
  );
}
