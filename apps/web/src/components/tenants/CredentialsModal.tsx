'use client';

import { useState, type RefObject } from 'react';
import {
  Alert,
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@iwana/ui';
import type { AdminCredentials } from '@/lib/api-client';

interface CredentialsModalProps {
  credentials: AdminCredentials | null;
  onClose: () => void;
  /** Destino del foco al cerrar: el diálogo que lo emitió ya no existe. */
  returnFocusFallbackRef?: RefObject<HTMLElement | null>;
}

export function CredentialsModal({
  credentials,
  onClose,
  returnFocusFallbackRef,
}: CredentialsModalProps) {
  const [copied, setCopied] = useState(false);

  if (!credentials) {
    return null;
  }

  const copyPassword = async () => {
    try {
      await navigator.clipboard.writeText(credentials.temporaryPassword);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };

  return (
    <Dialog open={Boolean(credentials)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="md" {...(returnFocusFallbackRef ? { returnFocusFallbackRef } : {})}>
        <DialogHeader>
          <DialogTitle>Acceso del administrador inicial</DialogTitle>
        </DialogHeader>
        <DialogBody>
          <div className="space-y-4">
            <Alert variant="neutral">{credentials.message}</Alert>
            <Alert variant="warning">
              Usa este acceso solo para el primer ingreso. Apenas el usuario entre, deberá cambiar
              la contraseña.
            </Alert>
            <Alert variant="info">
              El correo de acceso inicial es independiente del email de contacto empresarial y puede
              cambiarse luego desde la sección de perfil del usuario principal.
            </Alert>

            <div className="space-y-2 text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
              <p>
                <strong>Usuario inicial:</strong> {credentials.adminEmail}
              </p>
              <p>
                <strong>Contraseña temporal:</strong> {credentials.temporaryPassword}
              </p>
              <p>
                <strong>Expira:</strong> {new Date(credentials.expiresAt).toLocaleString('es-CO')}
              </p>
            </div>
          </div>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={copyPassword}>
            {copied ? 'Copiado' : 'Copiar contraseña'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
