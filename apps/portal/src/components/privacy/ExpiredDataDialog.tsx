'use client';

import { useEffect, useId, useRef, useState, type RefObject } from 'react';
import {
  Alert,
  AlertDescription,
  Button,
  Checkbox,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  RadioCardGroup,
} from '@iwana/ui';
import {
  RETENTION_DECISION_REASONS,
  type RetentionCase,
  type RetentionCaseResult,
  type RetentionCaseType,
  type RetentionDecisionReason,
} from '@iwana/shared';
import { ApiError, privacyApi } from '@/lib/api-client';
import { getRetentionErrorMessage, RETENTION_DECISION_REASON_LABELS } from './privacy-labels';

const COPY: Record<
  RetentionCaseType,
  { title: string; consequence: string; confirm: string; busy: string }
> = {
  TITULAR: {
    title: '¿Anonimizar este titular?',
    consequence:
      'Se eliminarán los datos que identifican a esta persona en su ficha y en los registros relacionados.',
    confirm: 'Anonimizar titular',
    busy: 'Anonimizando…',
  },
  PROSPECT: {
    title: '¿Anonimizar esta oportunidad?',
    consequence:
      'Se eliminarán los datos personales de esta oportunidad y de sus registros. No cambia otras fichas.',
    confirm: 'Anonimizar oportunidad',
    busy: 'Anonimizando…',
  },
  REQUEST: {
    title: '¿Eliminar los datos personales de esta solicitud?',
    consequence:
      'Se quitarán los datos de quien solicitó, la respuesta y los textos libres. Se conservan las fechas, el estado y el recorrido. No cambia la ficha de la persona.',
    confirm: 'Eliminar datos',
    busy: 'Eliminando…',
  },
};

const TERMINAL_EXCEPTIONS = ['RETENTION_CASE_IN_USE', 'RETENTION_REVIEW_RUNNING'];

const mutedClass = 'text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300';
const fieldErrorClass = 'text-sm text-error-700 dark:text-error-400';

interface ExpiredDataDialogProps {
  item: RetentionCase;
  onClose: () => void;
  onSuccess: (item: RetentionCase, result: RetentionCaseResult) => void;
  /** El caso cambió en el servidor: la lista se relee sin cerrar el diálogo. */
  onStale: () => void;
  returnFocusFallbackRef: RefObject<HTMLElement | null>;
}

/**
 * Se monta solo mientras está abierto: cada apertura nace sin motivo, casilla ni mensajes, también
 * sobre la misma fila. La acción no se puede deshacer y nada diligenciado antes puede quedar puesto.
 */
export function ExpiredDataDialog({
  item,
  onClose,
  onSuccess,
  onStale,
  returnFocusFallbackRef,
}: ExpiredDataDialogProps) {
  const [reason, setReason] = useState<RetentionDecisionReason | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [terminal, setTerminal] = useState<string | null>(null);
  const sending = useRef(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const doneRef = useRef<HTMLButtonElement>(null);
  const reasonsRef = useRef<HTMLDivElement>(null);
  const confirmRef = useRef<HTMLInputElement>(null);
  const id = useId();

  useEffect(() => {
    if (terminal) doneRef.current?.focus();
  }, [terminal]);

  const copy = COPY[item.type];
  const reasonError = submitted && !reason;
  const confirmError = submitted && !confirmed;

  const submit = async () => {
    if (sending.current) return;
    setSubmitted(true);
    if (!reason) {
      reasonsRef.current?.querySelector<HTMLInputElement>('input')?.focus();
      return;
    }
    if (!confirmed) {
      confirmRef.current?.focus();
      return;
    }
    sending.current = true;
    setBusy(true);
    setError(null);
    try {
      const result = await privacyApi.anonymizeRetentionCase(item.id, { reason, confirm: true });
      onSuccess(item, result);
    } catch (failure) {
      const apiError = failure instanceof ApiError ? failure : null;
      const details = apiError?.details as { reviewReason?: string } | undefined;
      const message = getRetentionErrorMessage(
        apiError?.status,
        apiError?.code,
        details?.reviewReason,
      );
      const stale =
        (apiError?.status === 404 || apiError?.status === 409) &&
        !TERMINAL_EXCEPTIONS.includes(apiError.code);
      if (stale) setTerminal(message);
      else setError(message);
      // Un intento fallido queda anotado: la fila cambia de sección.
      if (stale || apiError?.code === 'RETENTION_ATTEMPT_FAILED') onStale();
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !sending.current) onClose();
      }}
    >
      <DialogContent
        size="md"
        role="alertdialog"
        busy={busy}
        initialFocusRef={cancelRef}
        returnFocusFallbackRef={returnFocusFallbackRef}
      >
        <DialogBody>
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription className="mt-1">{copy.consequence}</DialogDescription>
          {terminal ? (
            <Alert variant="warning" live="assertive" className="mt-4">
              <AlertDescription>{terminal}</AlertDescription>
            </Alert>
          ) : (
            <div className="mt-4 space-y-4">
              {item.transferUnclassified ? (
                <p className={mutedClass}>
                  El destino del traslado no está clasificado: se conservará y se creará una tarea
                  para clasificarlo.
                </p>
              ) : null}
              <p className={`${mutedClass} font-semibold`}>No se puede deshacer.</p>
              <div ref={reasonsRef} className="space-y-1">
                <RadioCardGroup
                  legend="Motivo"
                  name={`${id}-reason`}
                  value={reason}
                  onChange={(value) => setReason(value as RetentionDecisionReason)}
                  options={RETENTION_DECISION_REASONS.filter(
                    (value) => value !== 'DEFERRED_ERASURE' || item.type === 'TITULAR',
                  ).map((value) => ({ value, title: RETENTION_DECISION_REASON_LABELS[value] }))}
                  {...(reasonError
                    ? { 'aria-describedby': `${id}-reason-error`, 'aria-invalid': true }
                    : {})}
                />
                {reasonError ? (
                  <p id={`${id}-reason-error`} className={fieldErrorClass}>
                    Elige un motivo.
                  </p>
                ) : null}
              </div>
              <div>
                <Checkbox
                  ref={confirmRef}
                  size="lg"
                  label="Entiendo que no se puede deshacer"
                  checked={confirmed}
                  onChange={(event) => setConfirmed(event.target.checked)}
                  {...(confirmError
                    ? { 'aria-describedby': `${id}-confirm-error`, 'aria-invalid': true }
                    : {})}
                />
                {confirmError ? (
                  <p id={`${id}-confirm-error`} className={fieldErrorClass}>
                    Confirma que entiendes que no se puede deshacer.
                  </p>
                ) : null}
              </div>
              {error ? (
                <Alert variant="error" live="assertive">
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              ) : null}
            </div>
          )}
        </DialogBody>
        <DialogFooter>
          {terminal ? (
            <Button ref={doneRef} size="lg" onClick={onClose}>
              Entendido
            </Button>
          ) : (
            <>
              <Button
                ref={cancelRef}
                size="lg"
                variant="secondary"
                disabled={busy}
                onClick={onClose}
              >
                Cancelar
              </Button>
              <Button size="lg" variant="destructive" loading={busy} onClick={() => void submit()}>
                {busy ? copy.busy : copy.confirm}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
