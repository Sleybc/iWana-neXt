'use client';

import { useRef } from 'react';
import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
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
      <DialogContent initialFocusRef={cancelRef} size="sm">
        <DialogBody>
          <p className="portal-eyebrow">Confirmación</p>
          <DialogTitle className="mt-1">{title}</DialogTitle>
          <DialogDescription className="break-words">{description}</DialogDescription>
        </DialogBody>
        <DialogFooter>
          <Button ref={cancelRef} type="button" variant="secondary" onClick={onCancel}>
            {cancelLabel}
          </Button>
          <Button type="button" variant={confirmVariant} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
