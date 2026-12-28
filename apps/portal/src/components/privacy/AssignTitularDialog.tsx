'use client';

import { useEffect, useState, type RefObject } from 'react';
import { assignRequestTitularSchema, DocumentTypeParty } from '@iwana/shared';
import type { RequesterKind } from '@iwana/shared';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Checkbox,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Select,
} from '@iwana/ui';
import { ApiError, privacyApi } from '@/lib/api-client';
import { DOCUMENT_TYPE_OPTIONS } from './privacy-labels';

/** La solicitud cambió por otro lado: el detalle en pantalla ya no es cierto. */
const STALE_DETAIL_CODES = [
  'PRIVACY_REQUEST_TITULAR_ALREADY_ASSIGNED',
  'PRIVACY_REQUEST_INVALID_TRANSITION',
];

export function AssignTitularDialog({
  requestId,
  requesterKind,
  open,
  onClose,
  onAssigned,
  onStale,
  returnFocusFallbackRef,
}: {
  requestId: string;
  requesterKind: RequesterKind;
  open: boolean;
  onClose: () => void;
  onAssigned: () => void;
  onStale: () => void;
  returnFocusFallbackRef: RefObject<HTMLElement | null>;
}) {
  const [documentType, setDocumentType] = useState<DocumentTypeParty>(DocumentTypeParty.CC);
  const [documentNumber, setDocumentNumber] = useState('');
  const [repeatedNumber, setRepeatedNumber] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = assignRequestTitularSchema.safeParse({ documentType, documentNumber });

  // La asignación es definitiva: a un tercero se le pide digitar dos veces el número ajeno.
  const thirdParty = requesterKind !== 'TITULAR';
  const numbersMatch = !thirdParty || repeatedNumber.trim() === documentNumber.trim();
  const canSubmit = !busy && confirmed && input.success && numbersMatch;

  // El documento no se conserva una vez cerrado el diálogo.
  useEffect(() => {
    if (open) return;
    setDocumentType(DocumentTypeParty.CC);
    setDocumentNumber('');
    setRepeatedNumber('');
    setConfirmed(false);
    setError(null);
  }, [open]);

  const submit = async () => {
    if (!canSubmit || !input.success) return;
    setBusy(true);
    setError(null);
    try {
      await privacyApi.assignTitular(requestId, input.data);
      onAssigned();
    } catch (submitError) {
      setError(
        submitError instanceof ApiError
          ? submitError.message
          : 'No fue posible asignar el titular. Inténtalo de nuevo.',
      );
      if (submitError instanceof ApiError && STALE_DETAIL_CODES.includes(submitError.code)) {
        onStale();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent size="md" busy={busy} returnFocusFallbackRef={returnFocusFallbackRef}>
        <DialogHeader>
          <DialogTitle>Asignar titular</DialogTitle>
          <DialogDescription>
            Busca la ficha de la persona titular por su documento.
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <Select
            size="lg"
            label="Tipo de documento"
            value={documentType}
            options={DOCUMENT_TYPE_OPTIONS}
            onChange={(event) => setDocumentType(event.target.value as DocumentTypeParty)}
          />
          <Input
            size="lg"
            label="Número de documento"
            autoComplete="off"
            value={documentNumber}
            maxLength={100}
            helperText={
              thirdParty
                ? 'Escribe el documento de la persona titular, no el de quien presenta la solicitud.'
                : 'Debe ser el mismo documento de la solicitud.'
            }
            onChange={(event) => setDocumentNumber(event.target.value)}
          />
          {thirdParty ? (
            <Input
              size="lg"
              label="Repite el número de documento"
              autoComplete="off"
              value={repeatedNumber}
              maxLength={100}
              error={repeatedNumber && !numbersMatch ? 'Los números no coinciden.' : undefined}
              onChange={(event) => setRepeatedNumber(event.target.value)}
            />
          ) : null}
          <Checkbox
            size="lg"
            required
            label={
              thirdParty
                ? 'Confirmo que esta es la persona titular que figura en los documentos presentados. No se podrá cambiar después.'
                : 'Confirmo que esta es la persona titular. No se podrá cambiar después.'
            }
            checked={confirmed}
            onChange={(event) => setConfirmed(event.target.checked)}
          />
          {error ? (
            <Alert variant="error">
              <AlertTitle>No se asignó el titular</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>
            Cancelar
          </Button>
          <Button type="button" disabled={!canSubmit} onClick={() => void submit()}>
            {busy ? 'Asignando…' : 'Asignar titular'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
