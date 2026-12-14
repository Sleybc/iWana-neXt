// apps/portal/src/components/users/DeleteUserDialog.tsx
'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  FormStatus,
  Input,
} from '@iwana/ui';
import { formatFullName } from '@iwana/shared';
import type { InternalUser } from '@/lib/api-client';
import { UserIdentityCard } from './UserIdentityCard';

interface DeleteUserDialogProps {
  isOpen: boolean;
  user: InternalUser;
  onClose: () => void;
  onConfirm: () => Promise<void>;
  isSubmitting: boolean;
  error: string | null;
  isSelfDelete: boolean;
  /** Destino del foco al cerrar si el control que abrió el diálogo ya no existe (§3.16). */
  returnFocusFallbackRef?: RefObject<HTMLElement | null>;
}

export function DeleteUserDialog({
  isOpen,
  user,
  onClose,
  onConfirm,
  isSubmitting,
  error,
  isSelfDelete,
  returnFocusFallbackRef,
}: DeleteUserDialogProps) {
  const [serverError, setServerError] = useState<string | null>(null);
  const [confirmText, setConfirmText] = useState('');
  const confirmFieldRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isOpen) {
      setConfirmText('');
      setServerError(null);
    }
  }, [isOpen]);

  useEffect(() => {
    if (error) setServerError(error);
  }, [error]);

  if (!isOpen) return null;

  const isConfirmed = confirmText.toLowerCase() === user.email.toLowerCase();

  const handleConfirm = async () => {
    if (!isConfirmed) return;
    await onConfirm();
  };

  // atajo: `ConfirmDialog` tipada compara exacto tras `trim` y esta confirmación ignora mayúsculas;
  // se compone con Dialog `sm` + `alertdialog` para no cambiar la regla. Pasar a `ConfirmDialog`
  // cuando producto acepte la coincidencia exacta (§3.25 «Confirmación según el riesgo»).
  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
    >
      <DialogContent
        size="sm"
        role="alertdialog"
        busy={isSubmitting}
        initialFocusRef={confirmFieldRef}
        {...(returnFocusFallbackRef ? { returnFocusFallbackRef } : {})}
      >
        <DialogBody>
          <DialogTitle>Eliminar usuario</DialogTitle>
          <DialogDescription className="mt-1">Esta acción no se puede deshacer.</DialogDescription>

          <div className="mt-4 space-y-4">
            <UserIdentityCard
              fullName={formatFullName(user.firstName, user.lastName)}
              email={user.email}
            />

            {isSelfDelete && (
              <Alert variant="warning">
                <AlertTitle>Advertencia</AlertTitle>
                <AlertDescription>
                  Estás a punto de eliminar tu propia cuenta. Perderás el acceso al portal y
                  necesitarás que otro administrador restaure tu cuenta.
                </AlertDescription>
              </Alert>
            )}

            <Input
              ref={confirmFieldRef}
              id="confirm-email"
              type="text"
              label={
                <>
                  Escribe <strong className="font-semibold">{user.email}</strong> para confirmar:
                </>
              }
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              disabled={isSubmitting}
              placeholder={user.email}
              aria-invalid={confirmText.length > 0 && !isConfirmed ? 'true' : undefined}
              autoComplete="off"
              spellCheck={false}
            />

            <FormStatus
              status={serverError ? 'error' : 'idle'}
              message={
                serverError ? (
                  <>
                    <span>No fue posible eliminar.</span> <span>{serverError}</span>
                  </>
                ) : undefined
              }
            />
          </div>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onClose} disabled={isSubmitting}>
            Cancelar
          </Button>
          <Button
            type="button"
            variant="destructive"
            onClick={() => void handleConfirm()}
            disabled={!isConfirmed}
            loading={isSubmitting}
          >
            Eliminar usuario
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
