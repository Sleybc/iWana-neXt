'use client';

import { useEffect, useState } from 'react';
import { CalendarClock, CircleAlert } from 'lucide-react';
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
import type { WfmScheduleEvent } from '@/lib/api-client';
import { formatWfmDateRange } from './scheduling-ui';
import { useAgendaTimeZone } from './agenda-zone';

interface MoveEventToPendingDialogProps {
  open: boolean;
  event: WfmScheduleEvent | null;
  error: string | null;
  isSubmitting: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: (reason: string | null) => Promise<void>;
}

export function MoveEventToPendingDialog({
  open,
  event,
  error,
  isSubmitting,
  onOpenChange,
  onConfirm,
}: MoveEventToPendingDialogProps) {
  const timeZone = useAgendaTimeZone();
  const [reason, setReason] = useState('');

  useEffect(() => {
    if (!open) {
      setReason('');
    }
  }, [open, event?.id]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="sm" busy={isSubmitting}>
        <DialogHeader closeLabel="Cerrar movimiento a pendientes">
          <DialogTitle>Mover a pendientes</DialogTitle>
          <DialogDescription>
            Saca el evento de la agenda visible para que el equipo lo reprograme desde pendientes.
          </DialogDescription>
        </DialogHeader>

        {event ? (
          <>
            <DialogBody className="space-y-4">
              <div className="rounded-2xl border border-line bg-iwana-surface-soft p-4 dark:border-dark-border dark:bg-dark-surface-3">
                <p className="text-sm font-semibold text-iwana-primary dark:text-white">
                  {event.title}
                </p>
                <p className="mt-2 flex items-start gap-2 text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                  <CalendarClock
                    className="mt-0.5 h-4 w-4 text-iwana-neutral-700 dark:text-iwana-neutral-400"
                    aria-hidden="true"
                  />
                  <span>
                    {formatWfmDateRange(event.scheduledStartAt, event.scheduledEndAt, timeZone)}
                  </span>
                </p>
                <p className="mt-3 flex items-start gap-2 text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                  <CircleAlert
                    className="mt-0.5 h-4 w-4 text-iwana-neutral-700 dark:text-iwana-neutral-400"
                    aria-hidden="true"
                  />
                  <span>
                    La visita volverá al flujo de pendientes. Úsalo cuando la franja actual ya no
                    sirva o falte confirmar una nueva ventana con el cliente.
                  </span>
                </p>
              </div>

              <Textarea
                id="move-to-pending-reason"
                label="Motivo opcional"
                value={reason}
                onChange={(eventChange) => setReason(eventChange.target.value)}
                rows={4}
                maxLength={200}
                placeholder="Ejemplo: cliente pidió nueva ventana, falta validar acceso o el técnico no podrá cubrir la franja."
                helperText="Este texto se enviará como contexto de retorno a pendientes."
              />

              {error ? (
                <Alert variant="error" icon={<CircleAlert />} live="polite">
                  <AlertTitle>No fue posible mover el evento</AlertTitle>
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
                loading={isSubmitting}
                onClick={() => onConfirm(reason.trim() || null)}
              >
                Confirmar movimiento
              </Button>
            </DialogFooter>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
