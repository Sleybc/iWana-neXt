'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';
import Link from 'next/link';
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
  DialogHeader,
  DialogTitle,
  Textarea,
} from '@iwana/ui';
import type { SubscriberFiscalMissingField } from '@iwana/shared';
import { ApiError } from '@/lib/api-client';
import { formatMissingFieldsMessage, readMissingFields } from './crm-error-message';
import { readFiscalDataIncompleteError } from '@/components/crm/subscribers/subscriber-fiscal';
import {
  buildSubscriberPendingRows,
  REQUEST_COMPLETION_LINE,
  SubscriberPendingList,
} from './SubscriberPendingList';

const REASON_REQUIRED_MESSAGE = 'Escribe el motivo del cierre.';
// Mismo tope que `reason` de la transición en la API.
const REASON_MAX_LENGTH = 255;

type CloseError =
  | { kind: 'fiscal'; missing: SubscriberFiscalMissingField[] }
  | { kind: 'contact' }
  | { kind: 'incomplete'; message: string }
  | { kind: 'forbidden' }
  | { kind: 'unexpected' };

function classifyError(error: unknown): CloseError | 'reason' {
  if (error instanceof ApiError) {
    if (error.status === 403) return { kind: 'forbidden' };
    if (error.status === 422 && error.code === 'EXPEDIENTE_CLOSE_EXCEPTION_REASON_REQUIRED') {
      return 'reason';
    }
    if (error.status === 422 && error.code === 'EXPEDIENTE_SUBSCRIBER_CONTACT_REQUIRED') {
      return { kind: 'contact' };
    }
  }
  const fiscalMissing = readFiscalDataIncompleteError(error);
  if (fiscalMissing) return { kind: 'fiscal', missing: fiscalMissing };
  // Las secciones sin completar siguen frenando el cierre; es el mensaje vigente de la pantalla.
  const missing = readMissingFields(error);
  return missing.length > 0
    ? { kind: 'incomplete', message: formatMissingFieldsMessage(missing) }
    : { kind: 'unexpected' };
}

/**
 * Cierre excepcional a «Cliente activo» (spec MOD05 §5-bis.2): pide el motivo y deja abierto el
 * diálogo con el aviso de la API, conservando lo escrito. `onConfirm` rechaza con el error de la API.
 */
export function CloseAsActiveClientDialog({
  open,
  onOpenChange,
  onConfirm,
  onForbidden,
  subscriberId,
  returnFocusFallbackRef,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: (reason: string) => Promise<void>;
  /** Se llama al cerrar tras un 403, para recargar el detalle con los permisos vigentes. */
  onForbidden: () => void;
  /** `null` sin acceso a Suscriptores: los pendientes van como texto, sin enlaces. */
  subscriberId: string | null;
  returnFocusFallbackRef?: RefObject<HTMLElement | null>;
}) {
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const [reason, setReason] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [error, setError] = useState<CloseError | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) {
      setReason('');
      setFieldError(null);
      setError(null);
    }
  }, [open]);

  const handleOpenChange = (next: boolean) => {
    if (!next && error?.kind === 'forbidden') {
      onForbidden();
    }
    onOpenChange(next);
  };

  const handleSubmit = async () => {
    if (submitting) return;
    const trimmed = reason.trim();
    if (!trimmed) {
      setFieldError(REASON_REQUIRED_MESSAGE);
      reasonRef.current?.focus();
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onConfirm(trimmed);
    } catch (err) {
      const failure = classifyError(err);
      if (failure === 'reason') {
        setFieldError(REASON_REQUIRED_MESSAGE);
        reasonRef.current?.focus();
      } else {
        setError(failure);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const fiscalRows =
    error?.kind === 'fiscal' ? buildSubscriberPendingRows({ fiscalMissing: error.missing }) : [];
  const openRecord = (tab: 'tributario' | 'datos') =>
    subscriberId ? (
      <Button asChild size="sm" variant="secondary" className="mt-3">
        <Link
          href={`/dashboard/crm/subscribers/${subscriberId}?tab=${tab}`}
          onClick={() => onOpenChange(false)}
        >
          Abrir ficha del suscriptor
        </Link>
      </Button>
    ) : null;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        size="sm"
        busy={submitting}
        initialFocusRef={reasonRef}
        {...(returnFocusFallbackRef ? { returnFocusFallbackRef } : {})}
      >
        <DialogHeader>
          <DialogTitle>Cerrar como cliente activo</DialogTitle>
          <DialogDescription>
            Lo normal es que la oportunidad pase a Cliente activo sola, cuando termina la
            instalación. Usa este cierre solo si no hay instalación, por ejemplo un servicio sin
            visita, o para regularizar un caso. Queda registrado en el historial.
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          {error?.kind === 'fiscal' ? (
            <Alert variant="error">
              <AlertTitle as="p">Faltan datos fiscales del suscriptor</AlertTitle>
              <AlertDescription>
                No se puede cerrar la oportunidad hasta completarlos:
              </AlertDescription>
              {fiscalRows.length > 0 ? (
                <SubscriberPendingList
                  rows={fiscalRows}
                  subscriberId={subscriberId}
                  onNavigate={() => onOpenChange(false)}
                />
              ) : (
                openRecord('tributario')
              )}
              {!subscriberId ? (
                <AlertDescription>{REQUEST_COMPLETION_LINE}</AlertDescription>
              ) : null}
            </Alert>
          ) : null}
          {error?.kind === 'contact' ? (
            <Alert variant="error" action={openRecord('datos')}>
              <AlertTitle as="p">Falta un medio de contacto</AlertTitle>
              <AlertDescription>
                El suscriptor no tiene teléfono ni correo registrados. Agrégalo en su ficha y vuelve
                a intentarlo.
              </AlertDescription>
              {!subscriberId ? (
                <AlertDescription>{REQUEST_COMPLETION_LINE}</AlertDescription>
              ) : null}
            </Alert>
          ) : null}
          {error?.kind === 'incomplete' ? (
            <Alert variant="error">
              <AlertDescription>{error.message}</AlertDescription>
            </Alert>
          ) : null}
          {error?.kind === 'forbidden' ? (
            <Alert variant="error">
              <AlertDescription>
                Tu perfil ya no permite cerrar oportunidades como cliente activo.
              </AlertDescription>
            </Alert>
          ) : null}
          {error?.kind === 'unexpected' ? (
            <Alert variant="error">
              <AlertDescription>
                No se pudo cerrar la oportunidad. Vuelve a intentarlo; si el problema continúa,
                contacta a soporte.
              </AlertDescription>
            </Alert>
          ) : null}
          <Textarea
            ref={reasonRef}
            label="Motivo del cierre"
            requiredIndicator
            helperText="Explica por qué se cierra sin esperar la instalación."
            value={reason}
            maxLength={REASON_MAX_LENGTH}
            error={fieldError ?? undefined}
            errorOrigin="submit"
            onChange={(event) => {
              setReason(event.target.value);
              if (fieldError) setFieldError(null);
            }}
          />
        </DialogBody>
        <DialogFooter>
          <Button
            type="button"
            variant="secondary"
            disabled={submitting}
            onClick={() => handleOpenChange(false)}
          >
            Cancelar
          </Button>
          {error?.kind === 'forbidden' ? null : (
            <Button type="button" loading={submitting} onClick={() => void handleSubmit()}>
              Cerrar como cliente activo
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
