'use client';

import { useEffect, useId, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Textarea,
} from '@iwana/ui';
import {
  ADMIN_RECOVERY_REASON_MAX,
  ADMIN_RECOVERY_REASON_MIN,
  ApiError,
  tenantApi,
  type AdminCredentials,
} from '@/lib/api-client';

interface AdminRecoveryDialogProps {
  open: boolean;
  tenantId: string;
  tenantName: string;
  onClose: () => void;
  /** Entrega la credencial una sola vez: quien la recibe no debe conservarla más allá de mostrarla. */
  onRecovered: (credentials: AdminCredentials) => void;
}

const TOTP_PATTERN = /^\d{6}$/;
const MISSING_EMAIL_CODE = 'TENANT_ADMIN_RECOVERY_EMAIL_REQUIRED';
const REPLAY_CODE = 'TENANT_ADMIN_RECOVERY_REPLAY';

/** Mensaje en español por estado del API; el motivo y el código nunca se incluyen. */
function recoveryErrorMessage(error: unknown): string {
  if (!(error instanceof ApiError)) {
    return 'No fue posible completar la recuperación. Inténtalo de nuevo.';
  }
  switch (error.status) {
    case 400:
      return error.code === MISSING_EMAIL_CODE
        ? 'La empresa no tiene ningún administrador activo. Indica el correo del administrador nuevo.'
        : `Revisa los datos: el motivo debe tener entre ${ADMIN_RECOVERY_REASON_MIN} y ${ADMIN_RECOVERY_REASON_MAX} caracteres y el correo, un formato válido.`;
    case 403:
      return 'El código de verificación no es válido o ya se usó. Espera el siguiente código de tu aplicación e inténtalo de nuevo.';
    case 409:
      return error.code === REPLAY_CODE
        ? 'La recuperación anterior sí se aplicó, pero la contraseña no se conserva. Repite la recuperación para emitir una nueva.'
        : error.message;
    case 429:
      return 'Hiciste demasiados intentos para esta empresa. Espera unos minutos e inténtalo de nuevo.';
    default:
      return 'No fue posible completar la recuperación. Inténtalo de nuevo.';
  }
}

/**
 * Recuperación del administrador de una empresa (ADR-120 D-7.4, P-5 opción A): pide motivo y código
 * de verificación del operador y emite una contraseña temporal. El motivo y el código viven solo en
 * el estado de este diálogo: no van a almacenamiento del navegador, a la URL ni a ningún registro, y
 * se borran al cerrar o al terminar. El código se vacía tras cada intento porque no se reutiliza.
 */
export function AdminRecoveryDialog({
  open,
  tenantId,
  tenantName,
  onClose,
  onRecovered,
}: AdminRecoveryDialogProps) {
  const [reason, setReason] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [needsEmail, setNeedsEmail] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  // Una clave por intención: se conserva solo si no se sabe si la petición llegó a aplicarse.
  const idempotencyKeyRef = useRef<string | null>(null);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const reasonId = useId();
  const formId = useId();

  useEffect(() => {
    if (!open) {
      setReason('');
      setTotpCode('');
      setAdminEmail('');
      setNeedsEmail(false);
      setError(null);
      idempotencyKeyRef.current = null;
    }
  }, [open]);

  const trimmedReason = reason.trim();
  const reasonValid =
    trimmedReason.length >= ADMIN_RECOVERY_REASON_MIN &&
    trimmedReason.length <= ADMIN_RECOVERY_REASON_MAX;
  const canSubmit =
    reasonValid && TOTP_PATTERN.test(totpCode) && (!needsEmail || adminEmail.trim().length > 0);

  const submit = async () => {
    if (!canSubmit || isSubmitting) return;
    setIsSubmitting(true);
    setError(null);
    idempotencyKeyRef.current ??= crypto.randomUUID();
    try {
      const credentials = await tenantApi.recoverAdmin(
        tenantId,
        {
          reason: trimmedReason,
          totpCode,
          ...(needsEmail && adminEmail.trim() ? { adminEmail: adminEmail.trim() } : {}),
        },
        idempotencyKeyRef.current,
      );
      idempotencyKeyRef.current = null;
      onRecovered(credentials);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.code === MISSING_EMAIL_CODE) setNeedsEmail(true);
        // Un 409 de repetición ya aplicó la recuperación: la siguiente lleva una clave nueva.
        if (err.status === 409) idempotencyKeyRef.current = null;
      }
      setError(recoveryErrorMessage(err));
    } finally {
      // El código de un solo uso no se reintenta: se pide uno nuevo.
      setTotpCode('');
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !isSubmitting) onClose();
      }}
    >
      <DialogContent size="md" busy={isSubmitting} initialFocusRef={reasonRef}>
        <DialogHeader>
          <DialogTitle>Recuperar acceso del administrador</DialogTitle>
          <DialogDescription>
            Se emitirá una contraseña temporal para el administrador principal de{' '}
            <strong>{tenantName}</strong>, vigente 24 horas. La contraseña actual dejará de servir,
            se reiniciará su verificación en dos pasos y sus sesiones se cerrarán. La contraseña se
            muestra una sola vez.
          </DialogDescription>
        </DialogHeader>

        <DialogBody>
          <form
            id={formId}
            noValidate
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            {error && <Alert variant="error">{error}</Alert>}

            <Textarea
              ref={reasonRef}
              id={reasonId}
              label="Motivo de la recuperación"
              rows={4}
              value={reason}
              maxLength={ADMIN_RECOVERY_REASON_MAX}
              onChange={(event) => setReason(event.target.value)}
              disabled={isSubmitting}
              autoComplete="off"
              helperText={
                <span aria-live="polite">
                  Entre {ADMIN_RECOVERY_REASON_MIN} y {ADMIN_RECOVERY_REASON_MAX} caracteres. Queda
                  en la auditoría de la plataforma y de la empresa. Ahora: {trimmedReason.length}.
                </span>
              }
            />

            <Input
              label="Código de verificación en dos pasos"
              helperText="El código vigente de tu aplicación de autenticación."
              value={totpCode}
              onChange={(event) => setTotpCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              spellCheck={false}
              disabled={isSubmitting}
            />

            {needsEmail && (
              <Input
                label="Correo del administrador nuevo"
                helperText="La empresa no tiene ningún administrador activo: se creará uno con este correo."
                type="email"
                value={adminEmail}
                onChange={(event) => setAdminEmail(event.target.value)}
                autoComplete="off"
                disabled={isSubmitting}
              />
            )}
          </form>
        </DialogBody>

        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onClose} disabled={isSubmitting}>
            Cancelar
          </Button>
          <Button type="submit" form={formId} disabled={!canSubmit} loading={isSubmitting}>
            Recuperar acceso
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
