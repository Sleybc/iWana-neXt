'use client';

import { useEffect, useState, type RefObject } from 'react';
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
  Textarea,
} from '@iwana/ui';
import { ApiError, privacyApi } from '@/lib/api-client';

export function CertifyTitularReviewDialog({
  requestId,
  open,
  onClose,
  onCertified,
  returnFocusFallbackRef,
}: {
  requestId: string;
  open: boolean;
  onClose: () => void;
  onCertified: () => void;
  returnFocusFallbackRef: RefObject<HTMLElement | null>;
}) {
  const [note, setNote] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) return;
    setNote('');
    setConfirmed(false);
    setError(null);
  }, [open]);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await privacyApi.certifyTitularReview(requestId, note.trim());
      onCertified();
    } catch (submitError) {
      setError(
        submitError instanceof ApiError
          ? submitError.message
          : 'No fue posible certificar la revisión. Inténtalo de nuevo.',
      );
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
          <DialogTitle>Certificar revisión de fichas</DialogTitle>
          <DialogDescription>
            Úsalo cuando la ficha con el mismo número de documento es de otra persona o está
            borrada. Tu nombre, la fecha y la nota quedan en la solicitud.
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <Alert variant="warning">
            <AlertTitle>Las fichas revisadas no cambian</AlertTitle>
            <AlertDescription>
              Al cerrar la solicitud no se anonimiza ninguna de ellas. Si una ficha borrada es del
              titular, sus datos siguen guardados: pide su anonimización aparte.
            </AlertDescription>
          </Alert>
          <Textarea
            label="Nota de la revisión"
            maxLength={1000}
            rows={3}
            value={note}
            helperText="Indica qué revisaste y por qué se puede cerrar. No escribas datos personales."
            onChange={(event) => setNote(event.target.value)}
          />
          <Checkbox
            size="lg"
            required
            label="Certifico que revisé las fichas halladas con este número de documento."
            checked={confirmed}
            onChange={(event) => setConfirmed(event.target.checked)}
          />
          {error ? (
            <Alert variant="error">
              <AlertTitle>No se certificó la revisión</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>
            Cancelar
          </Button>
          <Button
            type="button"
            disabled={busy || !confirmed || !note.trim()}
            onClick={() => void submit()}
          >
            {busy ? 'Certificando…' : 'Certificar revisión'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
