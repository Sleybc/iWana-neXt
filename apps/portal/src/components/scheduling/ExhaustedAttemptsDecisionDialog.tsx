'use client';

import { useEffect, useState } from 'react';
import { CircleAlert } from 'lucide-react';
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
  RadioCardGroup,
  Textarea,
} from '@iwana/ui';
import type { VisitAttemptDecision, WfmVisitRequest } from '@/lib/api-client';
import { getVisitRequestReferenceLabel, getVisitRequestTitle } from './pending-visits-ui';

export type ExhaustedAttemptChoice = VisitAttemptDecision;

interface ExhaustedAttemptsDecisionDialogProps {
  open: boolean;
  visitRequest: WfmVisitRequest | null;
  error?: string | null;
  isSubmitting?: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: (decision: ExhaustedAttemptChoice, closeReason?: string) => Promise<void> | void;
}

/**
 * E5 — aviso al agotar los tres intentos imputables al cliente.
 * Ninguna opción preseleccionada; cerrar exige motivo.
 */
export function ExhaustedAttemptsDecisionDialog({
  open,
  visitRequest,
  error = null,
  isSubmitting = false,
  onOpenChange,
  onConfirm,
}: ExhaustedAttemptsDecisionDialogProps) {
  const [choice, setChoice] = useState<ExhaustedAttemptChoice | null>(null);
  const [closeReason, setCloseReason] = useState('');

  useEffect(() => {
    if (!open) {
      setChoice(null);
      setCloseReason('');
    }
  }, [open, visitRequest?.id]);

  const customerLabel =
    visitRequest?.customerDisplayName?.trim() ||
    (visitRequest ? getVisitRequestTitle(visitRequest) : 'esta solicitud');

  const canSubmit =
    choice === 'FORCE_RESCHEDULE' || (choice === 'CLOSE_CASE' && closeReason.trim().length > 0);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md" busy={isSubmitting}>
        <DialogHeader>
          <DialogTitle>Se agotaron los tres intentos</DialogTitle>
          <DialogDescription>
            No se pudo hacer la visita de {customerLabel} en tres oportunidades. Decide si se
            reagenda una vez más o si el caso se cierra.
          </DialogDescription>
        </DialogHeader>

        {visitRequest ? (
          <>
            <DialogBody className="space-y-4">
              <div className="rounded-2xl border border-line bg-iwana-surface-soft p-4 dark:border-dark-border dark:bg-dark-surface-3">
                <p className="text-sm font-semibold text-iwana-primary dark:text-white">
                  {getVisitRequestTitle(visitRequest)}
                </p>
                <p className="mt-1 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                  {getVisitRequestReferenceLabel(visitRequest)}
                </p>
              </div>

              <RadioCardGroup
                legend="Decisión"
                name="exhausted-attempt-decision"
                value={choice}
                onChange={(value) => setChoice(value as ExhaustedAttemptChoice)}
                options={[
                  {
                    value: 'FORCE_RESCHEDULE',
                    title: 'Reagendar de todas formas',
                    description: 'Abre el despacho para elegir técnico y franja otra vez.',
                  },
                  {
                    value: 'CLOSE_CASE',
                    title: 'Cerrar el caso',
                    description:
                      'Cierra la solicitud. Debes indicar el motivo. Si tiene orden de trabajo, también se cancela.',
                  },
                ]}
              />

              {choice === 'CLOSE_CASE' ? (
                <Textarea
                  id="exhausted-close-reason"
                  label="Motivo del cierre"
                  value={closeReason}
                  onChange={(event) => setCloseReason(event.target.value)}
                  rows={3}
                  maxLength={500}
                  placeholder="Indica por qué se cierra el caso"
                />
              ) : null}

              {error ? (
                <Alert variant="error" icon={<CircleAlert />} live="polite">
                  <AlertTitle>No fue posible aplicar la decisión</AlertTitle>
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              ) : null}
            </DialogBody>

            <DialogFooter>
              <Button
                type="button"
                variant="secondary"
                disabled={isSubmitting}
                onClick={() => onOpenChange(false)}
              >
                Cancelar
              </Button>
              <Button
                type="button"
                disabled={!canSubmit || isSubmitting}
                onClick={() => {
                  if (!choice) {
                    return;
                  }
                  void onConfirm(choice, choice === 'CLOSE_CASE' ? closeReason.trim() : undefined);
                }}
              >
                {isSubmitting ? 'Aplicando…' : 'Confirmar decisión'}
              </Button>
            </DialogFooter>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
