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
  RadioCardGroup,
  Select,
  Textarea,
  type RadioCardOption,
} from '@iwana/ui';
import {
  ADMIN_RECOVERY_REASON_MAX,
  ADMIN_RECOVERY_REASON_MIN,
  ApiError,
  tenantApi,
  usersApi,
  type AdminContainmentResult,
  type UserListItem,
} from '@/lib/api-client';
import { WEB_USER_ROLE_DEMOTION_OPTIONS, getWebUserRoleLabel } from '@/lib/user-labels';

interface AdminContainmentDialogProps {
  open: boolean;
  tenantId: string;
  tenantSlug: string;
  tenantName: string;
  onClose: () => void;
  onContained: (result: AdminContainmentResult) => void;
}

type ContainmentAction = 'SUSPEND' | 'DEMOTE';
type LoadState = 'loading' | 'ready' | 'error';

const TOTP_PATTERN = /^\d{6}$/;
const ADMINS_LIMIT = 20;
const SESSION_NOTE =
  'Se cierran sus sesiones, pero la sesión en curso puede seguir activa hasta 15 minutos.';
const GENERIC_ERROR = 'No fue posible completar la acción. Inténtalo de nuevo.';

const ACTION_OPTIONS: readonly RadioCardOption[] = [
  {
    value: 'SUSPEND',
    title: 'Suspender',
    description: 'Desactiva la cuenta. Úsala si la credencial está comprometida.',
  },
  {
    value: 'DEMOTE',
    title: 'Degradar',
    description: 'Quita la categoría Administrador. Úsala si tiene más privilegios de los debidos.',
  },
];

/** Mensaje en español por estado y código del API; el motivo y los datos del usuario nunca se incluyen. */
function containmentErrorMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return GENERIC_ERROR;
  switch (error.status) {
    case 400:
      return `Revisa los datos: el motivo debe tener entre ${ADMIN_RECOVERY_REASON_MIN} y ${ADMIN_RECOVERY_REASON_MAX} caracteres y, al degradar, la categoría debe ser interna y distinta de Administrador.`;
    case 403:
      return 'El código de verificación no es válido o ya se usó. Espera el siguiente código de tu aplicación e inténtalo de nuevo.';
    case 404:
      return 'El usuario ya no pertenece a esta empresa. Cierra este diálogo y vuelve a abrirlo para actualizar la lista.';
    case 409:
      switch (error.code) {
        case 'TENANT_ADMIN_CONTAINMENT_TARGET_IS_PRINCIPAL':
          return 'No se puede actuar sobre el administrador principal. Primero la empresa debe designar a otro como principal.';
        case 'TENANT_ADMIN_CONTAINMENT_TARGET_NOT_ADMIN':
          return 'Esa persona ya no es administradora de la empresa. Vuelve a abrir el diálogo para actualizar la lista.';
        case 'TENANT_ADMIN_CONTAINMENT_TARGET_NOT_ACTIVE':
          return 'Esa cuenta ya está inactiva. Vuelve a abrir el diálogo para actualizar la lista.';
        case 'LAST_ADMIN_ACCESS_LOCKOUT':
          return 'Es el último administrador activo de la empresa. Antes debe haber otro administrador activo.';
        case 'TENANT_ADMIN_RECOVERY_REPLAY':
          return 'Esta acción ya se había aplicado. Vuelve a abrir el diálogo para actualizar la lista.';
        default:
          return 'La acción no se puede aplicar al estado actual del administrador. Vuelve a abrir el diálogo para actualizar la lista.';
      }
    case 429:
      return 'Hiciste demasiados intentos para esta empresa. Espera unos minutos e inténtalo de nuevo.';
    default:
      return GENERIC_ERROR;
  }
}

/**
 * Contención de un administrador comprometido (ADR-120 D-7.4bis, opción A1): suspender o degradar a
 * un ADMIN que no es el principal. Pide motivo y código del operador y una confirmación explícita.
 * Todo vive solo en el estado de este diálogo: no va a almacenamiento del navegador, a la URL ni a
 * registros, y se borra al cerrar. El código se vacía tras cada intento porque no se reutiliza.
 */
export function AdminContainmentDialog({
  open,
  tenantId,
  tenantSlug,
  tenantName,
  onClose,
  onContained,
}: AdminContainmentDialogProps) {
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [admins, setAdmins] = useState<UserListItem[]>([]);
  const [totalAdmins, setTotalAdmins] = useState(0);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState(false);
  const [targetUserId, setTargetUserId] = useState<string | null>(null);
  const [action, setAction] = useState<ContainmentAction | null>(null);
  const [category, setCategory] = useState('');
  const [reason, setReason] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [step, setStep] = useState<'form' | 'confirm'>('form');
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  // Una clave por intención: se conserva solo si no se sabe si la petición llegó a aplicarse.
  const idempotencyKeyRef = useRef<string | null>(null);
  const initialFocusRef = useRef<HTMLButtonElement>(null);
  const reasonId = useId();
  const errorId = useId();
  const formId = useId();

  useEffect(() => {
    if (!open) {
      setTargetUserId(null);
      setAction(null);
      setCategory('');
      setReason('');
      setTotpCode('');
      setStep('form');
      setError(null);
      idempotencyKeyRef.current = null;
      return;
    }
    let cancelled = false;
    setLoadState('loading');
    usersApi
      .list(tenantSlug, { role: 'ADMIN', limit: ADMINS_LIMIT })
      .then((response) => {
        if (cancelled) return;
        setAdmins(response.data);
        setTotalAdmins(response.meta.total);
        setNextCursor(response.meta.nextCursor);
        setMoreError(false);
        setLoadState('ready');
      })
      .catch(() => {
        if (!cancelled) setLoadState('error');
      });
    return () => {
      cancelled = true;
    };
  }, [open, tenantSlug]);

  const loadMoreAdmins = async () => {
    if (!nextCursor || isLoadingMore) return;
    setIsLoadingMore(true);
    setMoreError(false);
    try {
      const response = await usersApi.list(tenantSlug, {
        role: 'ADMIN',
        limit: ADMINS_LIMIT,
        cursor: nextCursor,
      });
      // Un administrador que ya estaba en la lista no se duplica si la página se solapa.
      setAdmins((current) => {
        const known = new Set(current.map((admin) => admin.id));
        return [...current, ...response.data.filter((admin) => !known.has(admin.id))];
      });
      setTotalAdmins(response.meta.total);
      setNextCursor(response.meta.nextCursor);
    } catch {
      setMoreError(true);
    } finally {
      setIsLoadingMore(false);
    }
  };

  const target = admins.find((admin) => admin.id === targetUserId) ?? null;
  const trimmedReason = reason.trim();
  const reasonValid =
    trimmedReason.length >= ADMIN_RECOVERY_REASON_MIN &&
    trimmedReason.length <= ADMIN_RECOVERY_REASON_MAX;
  const canContinue =
    target !== null &&
    action !== null &&
    (action === 'SUSPEND' || category !== '') &&
    reasonValid &&
    TOTP_PATTERN.test(totpCode);

  const adminOptions: RadioCardOption[] = admins.map((admin) => {
    const base = { value: admin.id, title: admin.email };
    if (admin.isPrincipalAdmin) {
      return {
        ...base,
        meta: 'Principal',
        disabled: true,
        disabledReason:
          'Es el administrador principal: la empresa debe designar a otro antes de actuar sobre él.',
      };
    }
    if (admin.status !== 'ACTIVE' && admin.status !== 'PENDING_VERIFICATION') {
      return {
        ...base,
        meta: 'Inactivo',
        disabled: true,
        disabledReason: 'La cuenta ya está inactiva.',
      };
    }
    return base;
  });

  const resetKeyAndEdit = (apply: () => void) => {
    idempotencyKeyRef.current = null;
    apply();
  };

  const submit = async () => {
    if (!canContinue || isSubmitting || !target || !action) return;
    setIsSubmitting(true);
    setError(null);
    idempotencyKeyRef.current ??= crypto.randomUUID();
    const common = { targetUserId: target.id, reason: trimmedReason, totpCode };
    try {
      const result = await tenantApi.containAdmin(
        tenantId,
        action === 'SUSPEND'
          ? { ...common, action }
          : { ...common, action, targetCategory: category },
        idempotencyKeyRef.current,
      );
      idempotencyKeyRef.current = null;
      onContained(result);
    } catch (err) {
      // Un 409 ya resolvió el estado del objetivo: el siguiente intento lleva una clave nueva.
      if (err instanceof ApiError && err.status === 409) idempotencyKeyRef.current = null;
      setError(containmentErrorMessage(err));
      setStep('form');
    } finally {
      // El código de un solo uso no se reintenta: se pide uno nuevo.
      setTotpCode('');
      setIsSubmitting(false);
    }
  };

  const confirmLabel = action === 'SUSPEND' ? 'Confirmar suspensión' : 'Confirmar degradación';

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !isSubmitting) onClose();
      }}
    >
      <DialogContent size="md" busy={isSubmitting} initialFocusRef={initialFocusRef}>
        <DialogHeader>
          <DialogTitle>Contener a un administrador</DialogTitle>
          <DialogDescription>
            Actúa sobre un administrador de <strong>{tenantName}</strong> que no sea el principal.
            Si el comprometido es el principal, primero recupera su acceso y la empresa debe
            designar a otro principal.
          </DialogDescription>
        </DialogHeader>

        {step === 'confirm' && target && action ? (
          <>
            <DialogBody>
              <Alert variant="warning">
                {action === 'SUSPEND' ? (
                  <>
                    Vas a suspender a <strong>{target.email}</strong>: su cuenta quedará inactiva.{' '}
                    {SESSION_NOTE}
                  </>
                ) : (
                  <>
                    Vas a degradar a <strong>{target.email}</strong> a la categoría{' '}
                    <strong>{getWebUserRoleLabel(category)}</strong>: perderá sus permisos de
                    administrador y conservará solo los de esa categoría. {SESSION_NOTE} La
                    degradación no cambia su contraseña ni su verificación en dos pasos.
                  </>
                )}
              </Alert>
            </DialogBody>
            <DialogFooter>
              <Button
                type="button"
                variant="secondary"
                ref={initialFocusRef}
                onClick={() => resetKeyAndEdit(() => setStep('form'))}
                disabled={isSubmitting}
              >
                Volver
              </Button>
              <Button
                type="button"
                variant="destructive"
                loading={isSubmitting}
                onClick={() => void submit()}
              >
                {confirmLabel}
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogBody>
              <form
                id={formId}
                noValidate
                className="space-y-4"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (canContinue) setStep('confirm');
                }}
              >
                {error && (
                  <Alert variant="error" id={errorId}>
                    {error}
                  </Alert>
                )}

                {loadState === 'loading' && (
                  <p
                    role="status"
                    className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300"
                  >
                    Cargando administradores...
                  </p>
                )}
                {loadState === 'error' && (
                  <Alert variant="error">
                    No fue posible cargar los administradores de la empresa. Cierra este diálogo e
                    inténtalo de nuevo.
                  </Alert>
                )}
                {loadState === 'ready' && admins.length === 0 && (
                  <Alert variant="info">La empresa no tiene administradores para mostrar.</Alert>
                )}
                {loadState === 'ready' && admins.length > 0 && (
                  <>
                    <RadioCardGroup
                      legend="Administrador"
                      name="containment-target"
                      density="compact"
                      value={targetUserId}
                      onChange={(value) => resetKeyAndEdit(() => setTargetUserId(value))}
                      options={adminOptions}
                      disabled={isSubmitting}
                    />
                    {totalAdmins > admins.length && (
                      <p className="text-xs text-iwana-neutral-800 dark:text-iwana-neutral-300">
                        Se muestran {admins.length} de {totalAdmins} administradores.
                      </p>
                    )}
                    {moreError && (
                      <Alert variant="error">
                        No fue posible cargar más administradores. Inténtalo de nuevo.
                      </Alert>
                    )}
                    {nextCursor && (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        loading={isLoadingMore}
                        disabled={isSubmitting}
                        onClick={() => void loadMoreAdmins()}
                      >
                        Cargar más administradores
                      </Button>
                    )}
                    <RadioCardGroup
                      legend="Acción"
                      name="containment-action"
                      density="compact"
                      value={action}
                      onChange={(value) =>
                        resetKeyAndEdit(() => setAction(value === 'DEMOTE' ? 'DEMOTE' : 'SUSPEND'))
                      }
                      options={ACTION_OPTIONS}
                      disabled={isSubmitting}
                    />
                    {action === 'DEMOTE' && (
                      <Select
                        label="Categoría nueva"
                        placeholder="Selecciona una categoría"
                        options={WEB_USER_ROLE_DEMOTION_OPTIONS}
                        value={category}
                        onChange={(event) => resetKeyAndEdit(() => setCategory(event.target.value))}
                        disabled={isSubmitting}
                      />
                    )}
                  </>
                )}

                <Textarea
                  id={reasonId}
                  label="Motivo de la acción"
                  rows={3}
                  value={reason}
                  maxLength={ADMIN_RECOVERY_REASON_MAX}
                  onChange={(event) => resetKeyAndEdit(() => setReason(event.target.value))}
                  disabled={isSubmitting}
                  autoComplete="off"
                  aria-describedby={error ? errorId : undefined}
                  helperText={
                    <span aria-live="polite">
                      Entre {ADMIN_RECOVERY_REASON_MIN} y {ADMIN_RECOVERY_REASON_MAX} caracteres.
                      Queda en la auditoría de la plataforma y de la empresa. Ahora:{' '}
                      {trimmedReason.length}.
                    </span>
                  }
                />

                <Input
                  label="Código de verificación en dos pasos"
                  helperText="El código vigente de tu aplicación de autenticación."
                  value={totpCode}
                  onChange={(event) =>
                    setTotpCode(event.target.value.replace(/\D/g, '').slice(0, 6))
                  }
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  spellCheck={false}
                  disabled={isSubmitting}
                />
              </form>
            </DialogBody>
            <DialogFooter>
              <Button
                type="button"
                variant="secondary"
                ref={initialFocusRef}
                onClick={onClose}
                disabled={isSubmitting}
              >
                Cancelar
              </Button>
              <Button type="submit" form={formId} disabled={!canContinue}>
                Continuar
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
