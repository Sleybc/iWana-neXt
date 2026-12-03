'use client';

import { useRef } from 'react';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@iwana/ui';

interface PortalConfirmationDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel?: string;
  confirmVariant?: 'primary' | 'destructive';
  onConfirm: () => void;
  onCancel: () => void;
}

export function PortalConfirmationDialog({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel = 'Volver',
  confirmVariant = 'destructive',
  onConfirm,
  onCancel,
}: PortalConfirmationDialogProps) {
  const cancelRef = useRef<HTMLButtonElement>(null);

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          onCancel();
        }
      }}
    >
      <DialogContent initialFocusRef={cancelRef} className="sm:max-w-md">
        <DialogHeader>
          <p className="portal-eyebrow">Confirmación</p>
          <DialogTitle className="mt-1">{title}</DialogTitle>
          <DialogDescription className="break-words">{description}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-2 pt-2 sm:flex-row sm:justify-end">
          <Button ref={cancelRef} type="button" size="lg" variant="secondary" onClick={onCancel}>
            {cancelLabel}
          </Button>
          <Button type="button" size="lg" variant={confirmVariant} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
