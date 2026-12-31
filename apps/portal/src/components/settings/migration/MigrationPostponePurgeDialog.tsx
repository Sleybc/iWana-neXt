'use client';

import { useEffect, useId, useState, type FormEvent, type RefObject } from 'react';
import {
  Alert,
  AlertTitle,
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Select,
} from '@iwana/ui';
import {
  MIGRATION_PURGE_POSTPONE_REASONS,
  MigrationPurgePostponeSchema,
  type MigrationBatchSummary,
} from '@iwana/shared';
import { ApiError, migrationApi } from '@/lib/api-client';
import {
  ERASURE_POSTPONE_MESSAGE,
  MIGRATION_PURGE_REASON_LABELS,
  availablePostponeDays,
  formatPurgeDay,
  migrationErrorMessage,
  purgeDeadlineSentence,
  purgeLatestDate,
} from './migration-labels';

interface MigrationPostponePurgeDialogProps {
  open: boolean;
  /** Con la fecha de borrado vigente y la de creación, de la que sale el tope. */
  batch: Pick<MigrationBatchSummary, 'id' | 'createdAt' | 'purgeAfter'>;
  onClose: () => void;
  onPostponed: (batch: MigrationBatchSummary) => void;
  /** El API rechazó la acción por el estado del lote: la pantalla debe releerlo. */
  onConflict: () => void;
  returnFocusFallbackRef?: RefObject<HTMLElement | null>;
}

/** «Aplazar borrado»: días que caben bajo el tope y motivo de una lista cerrada (spec §3.4). */
export function MigrationPostponePurgeDialog({
  open,
  batch,
  onClose,
  onPostponed,
  onConflict,
  returnFocusFallbackRef,
}: MigrationPostponePurgeDialogProps) {
  const baseId = useId();
  const formId = `${baseId}-form`;
  const daysId = `${baseId}-dias`;
  const reasonId = `${baseId}-motivo`;
  const [days, setDays] = useState('');
  const [reason, setReason] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const options = availablePostponeDays(batch);
  // Si el lote se releyó y lo elegido ya no cabe, hay que volver a elegir.
  const chosenDays = options.some((value) => String(value) === days) ? days : '';

  useEffect(() => {
    if (!open) return;
    setDays('');
    setReason('');
    setSubmitted(false);
    setError(null);
  }, [open]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setSubmitted(true);
    const payload = MigrationPurgePostponeSchema.safeParse({ days: Number(chosenDays), reason });
    if (!payload.success) {
      document.getElementById(chosenDays ? reasonId : daysId)?.focus();
      return;
    }
    setSaving(true);
    setError(null);
    try {
      onPostponed(await migrationApi.postponePurge(batch.id, payload.data));
    } catch (postponeError) {
      setError(
        postponeError instanceof ApiError &&
          postponeError.code === 'MIGRATION_BATCH_ERASURE_PENDING'
          ? ERASURE_POSTPONE_MESSAGE
          : migrationErrorMessage(
              postponeError,
              'No pudimos aplazar el borrado. Intenta de nuevo.',
            ),
      );
      if (postponeError instanceof ApiError && postponeError.status === 409) onConflict();
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !saving && onClose()}>
      <DialogContent
        size="md"
        busy={saving}
        {...(returnFocusFallbackRef ? { returnFocusFallbackRef } : {})}
      >
        <DialogHeader>
          <DialogTitle>Aplazar borrado</DialogTitle>
          <DialogDescription>
            {purgeDeadlineSentence(batch.purgeAfter)} Los días que elijas se suman a esa fecha; si
            ya venció, se cuentan desde hoy. El borrado se puede aplazar como máximo hasta el{' '}
            {formatPurgeDay(purgeLatestDate(batch.createdAt))}.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <form id={formId} noValidate className="space-y-4" onSubmit={(e) => void submit(e)}>
            <Select
              id={daysId}
              label="Días que se aplaza"
              placeholder="Elige cuántos días"
              required
              requiredIndicator
              value={chosenDays}
              {...(submitted && !chosenDays ? { error: 'Elige cuántos días.' } : {})}
              onChange={(event) => setDays(event.target.value)}
              options={options.map((value) => ({
                value: String(value),
                label: `${value} días`,
              }))}
            />
            <Select
              id={reasonId}
              label="Motivo"
              placeholder="Elige el motivo"
              required
              requiredIndicator
              value={reason}
              {...(submitted && !reason ? { error: 'Elige el motivo.' } : {})}
              onChange={(event) => setReason(event.target.value)}
              options={MIGRATION_PURGE_POSTPONE_REASONS.map((value) => ({
                value,
                label: MIGRATION_PURGE_REASON_LABELS[value],
              }))}
            />
          </form>
          {error ? (
            <Alert variant="error" live="assertive" className="mt-4">
              <AlertTitle>{error}</AlertTitle>
            </Alert>
          ) : null}
        </DialogBody>
        <DialogFooter>
          <Button size="lg" type="button" variant="secondary" disabled={saving} onClick={onClose}>
            Cancelar
          </Button>
          <Button
            size="lg"
            type="submit"
            form={formId}
            loading={saving}
            disabled={options.length === 0}
          >
            Aplazar borrado
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
