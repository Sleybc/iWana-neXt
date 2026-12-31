'use client';

import { useState } from 'react';
import {
  Alert,
  AlertDescription,
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Select,
  Textarea,
} from '@iwana/ui';
import {
  MOBILE_UNIT_NOTE_MAX_LENGTH,
  MOBILE_UNIT_NOTE_NOTICE,
  type MyUnitConfirmation,
} from '@iwana/shared';
import { ApiError, inventoryApi } from '@/lib/api-client';
import { entryText, mobileUnitErrorMessage } from './mobile-unit-utils';

const OTHER = 'Otra cosa';
const PROBLEMS = ['Falta o llegó menos', 'Llegó dañado', 'No es lo que se anotó'];
const DETAIL_MAX_LENGTH = 300;

interface Props {
  confirmation: MyUnitConfirmation;
  onClose: () => void;
  onSent: () => void;
  /** La lista cambió desde que se vio. */
  onStale: (message: string) => void;
}

export function MyUnitReportDialog({ confirmation, onClose, onSent, onStale }: Props) {
  const [subject, setSubject] = useState('');
  const [problem, setProblem] = useState('');
  const [detail, setDetail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send() {
    setBusy(true);
    setError(null);
    const extra = detail.trim() ? `. ${detail.trim()}` : '';
    try {
      await inventoryApi.myUnit.reportDifference(confirmation.id, {
        note: `${subject}: ${problem}${extra}`.slice(0, MOBILE_UNIT_NOTE_MAX_LENGTH),
        ...(confirmation.version ? { version: confirmation.version } : {}),
      });
      onSent();
    } catch (sendError) {
      const message = mobileUnitErrorMessage(sendError, 'No fue posible enviar el reporte.');
      if (sendError instanceof ApiError && sendError.status === 409) onStale(message);
      else setError(message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent size="md" busy={busy}>
        <DialogHeader>
          <DialogTitle>Reportar una diferencia</DialogTitle>
          <DialogDescription>
            Compras y almacén lo revisa. Reportar no mueve el inventario.
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <Select
            label="¿Qué no coincide?"
            requiredIndicator
            placeholder="Elige una opción"
            value={subject}
            options={[...new Set([...confirmation.lines.map(entryText), OTHER])].map((value) => ({
              value,
              label: value,
            }))}
            onChange={(event) => setSubject(event.target.value)}
          />
          <Select
            label="¿Qué pasó?"
            requiredIndicator
            placeholder="Elige una opción"
            value={problem}
            options={PROBLEMS.map((value) => ({ value, label: value }))}
            onChange={(event) => setProblem(event.target.value)}
          />
          <Textarea
            label="Detalle (opcional)"
            rows={3}
            maxLength={DETAIL_MAX_LENGTH}
            helperText={MOBILE_UNIT_NOTE_NOTICE}
            value={detail}
            onChange={(event) => setDetail(event.target.value)}
          />
          {error ? (
            <Alert variant="error">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>
            Cancelar
          </Button>
          <Button
            type="button"
            loading={busy}
            disabled={!subject || !problem}
            onClick={() => void send()}
          >
            Enviar reporte
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
