// apps/portal/src/components/users/ResetPasswordDialog.tsx
'use client';

import { useEffect, useState, type RefObject } from 'react';
import { ConfirmDialog, FormStatus } from '@iwana/ui';
import { formatFullName } from '@iwana/shared';
import type { InternalUser } from '@/lib/api-client';
import { UserIdentityCard } from './UserIdentityCard';

interface ResetPasswordDialogProps {
  isOpen: boolean;
  user: InternalUser;
  onClose: () => void;
  onConfirm: () => Promise<void>;
  isSubmitting: boolean;
  error: string | null;
  /** Destino del foco al cerrar si el control que abrió el diálogo ya no existe (§3.16). */
  returnFocusFallbackRef?: RefObject<HTMLElement | null>;
}

/**
 * Diálogo de confirmación antes de reiniciar la contraseña de un usuario.
 * No genera la contraseña en este componente — eso lo hace el handler del padre.
 * Al confirmar, el padre llama al backend y muestra el resultado en un modal separado.
 */
export function ResetPasswordDialog({
  isOpen,
  user,
  onClose,
  onConfirm,
  isSubmitting,
  error,
  returnFocusFallbackRef,
}: ResetPasswordDialogProps) {
  const [serverError, setServerError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setServerError(null);
    }
  }, [isOpen]);

  useEffect(() => {
    if (error) setServerError(error);
  }, [error]);

  if (!isOpen) return null;

  return (
    <ConfirmDialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
      title="Reiniciar contraseña"
      description="Se generará una contraseña temporal para este usuario."
      confirmLabel="Reiniciar contraseña"
      loading={isSubmitting}
      onConfirm={() => void onConfirm()}
      {...(returnFocusFallbackRef ? { returnFocusFallbackRef } : {})}
    >
      <div className="space-y-4">
        <UserIdentityCard
          fullName={formatFullName(user.firstName, user.lastName)}
          email={user.email}
        />

        <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
          El usuario deberá cambiar la contraseña en su próximo inicio de sesión. La contraseña
          actual quedará invalidada inmediatamente.
        </p>

        <FormStatus
          status={serverError ? 'error' : 'idle'}
          message={
            serverError ? (
              <>
                <span>No fue posible reiniciar.</span> <span>{serverError}</span>
              </>
            ) : undefined
          }
        />
      </div>
    </ConfirmDialog>
  );
}
