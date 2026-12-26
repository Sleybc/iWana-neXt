'use client';

import { useId, useState, type FormEvent } from 'react';
import {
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
import { BillingNotice, useBillingMutation } from './billing-ui';
import { useClearEmailToast } from './BillingEmailLog';

export function BillingConfirmation({
  title,
  description,
  confirm,
  onClose,
  onConfirm,
  reasons,
  reasonLabel = 'Motivo de anulación',
  withNote = true,
}: {
  title: string;
  description: string;
  confirm: string;
  onClose: () => void;
  onConfirm: (key: string, reason: string, note: string) => Promise<unknown>;
  reasons?: Record<string, string>;
  /** Etiqueta del selector de motivo (p. ej. «Motivo» al desasociar un pago). */
  reasonLabel?: string;
  /** Sin nota libre cuando el contrato solo admite un código cerrado (desasociar, P2). */
  withNote?: boolean;
}) {
  useClearEmailToast();
  const mutation = useBillingMutation();
  const id = useId();
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  function submit(event: FormEvent) {
    event.preventDefault();
    void mutation.run({ reason, note }, (key) => onConfirm(key, reason, note), onClose);
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !mutation.busy) onClose();
      }}
    >
      <DialogContent size="md" busy={mutation.busy}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <form id={id} className="space-y-4" onSubmit={submit}>
            {reasons ? (
              <>
                <Select
                  label={reasonLabel}
                  required
                  disabled={mutation.busy}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                >
                  <option value="">Selecciona un motivo</option>
                  {Object.entries(reasons).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </Select>
                {withNote ? (
                  <Textarea
                    label="Observación o nota adicional"
                    maxLength={500}
                    disabled={mutation.busy}
                    value={note}
                    onChange={(event) => setNote(event.target.value)}
                  />
                ) : null}
              </>
            ) : null}
            {mutation.error ? <BillingNotice variant="error" title={mutation.error} /> : null}
          </form>
        </DialogBody>
        <DialogFooter>
          <Button
            size="lg"
            type="button"
            variant="secondary"
            disabled={mutation.busy}
            onClick={onClose}
          >
            Cancelar
          </Button>
          <Button
            size="lg"
            type="submit"
            form={id}
            variant={reasons ? 'destructive' : 'primary'}
            loading={mutation.busy}
            disabled={mutation.busy || (!!reasons && !reason)}
          >
            {confirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
