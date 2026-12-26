'use client';

import { useRef } from 'react';
import Link from 'next/link';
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
} from '@iwana/ui';
import { ApiError, type WfmScheduleEvent } from '@/lib/api-client';
import { formatWfmDateRange } from './scheduling-ui';
import { useAgendaTimeZone } from './agenda-zone';

export interface CancelVisitError {
  message: string;
  /** La agenda quedó desactualizada: solo se puede volver y al cerrar se recarga. */
  stale: boolean;
  /** La visita venció: se decide en «Visitas sin realizar». */
  expired?: boolean;
}

/** Textos de la spec MOD05 §5-bis.6; el mensaje técnico de la API nunca se muestra. */
export function mapCancelVisitError(error: unknown): CancelVisitError {
  const status = error instanceof ApiError ? error.status : null;
  const code = error instanceof ApiError ? error.code : null;
  const stale = status === 400 || status === 404 || status === 409;
  let message = 'No fue posible cancelar la visita. Vuelve a intentarlo.';
  if (status === 409 && code === 'SCHEDULE_EVENT_EXPIRED') {
    return {
      message:
        'La visita está vencida y no se puede cancelar aquí. Decide qué hacer con ella en «Visitas sin realizar».',
      stale,
      expired: true,
    };
  }
  if (status === 409 && code === 'TERMINAL_EXECUTION_ORDER') {
    message = 'La orden de trabajo ya está cerrada. Actualiza la agenda para ver su estado.';
  } else if (status === 409 && code === 'EXECUTION_ORDER_IN_EXECUTION') {
    message = 'La visita ya está en progreso y no se puede cancelar.';
  } else if (status === 409 && code === 'EXECUTION_ORDER_EVENT_MISMATCH') {
    message =
      'La orden de trabajo cambió mientras tanto. Actualiza la agenda y vuelve a intentarlo.';
  } else if (status === 400) {
    message = 'La visita ya está cerrada. Actualiza la agenda para ver su estado.';
  } else if (status === 404) {
    message = 'La visita ya no está disponible.';
  } else if (status === 403) {
    message = 'Tu perfil no permite cancelar visitas.';
  }
  return { message, stale };
}

interface CancelVisitDialogProps {
  event: WfmScheduleEvent | null;
  error: CancelVisitError | null;
  isSubmitting: boolean;
  onClose: () => void;
  onConfirm: () => void;
}

export function CancelVisitDialog({
  event,
  error,
  isSubmitting,
  onClose,
  onConfirm,
}: CancelVisitDialogProps) {
  const timeZone = useAgendaTimeZone();
  const backRef = useRef<HTMLButtonElement | null>(null);

  return (
    <Dialog
      open={event !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent size="sm" busy={isSubmitting} initialFocusRef={backRef}>
        <DialogHeader>
          <DialogTitle>Cancelar visita</DialogTitle>
          <DialogDescription>
            La visita se quita de la agenda y esta acción no se puede deshacer.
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
              </div>

              <ul className="list-disc space-y-1 pl-5 text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                <li>Si tiene orden de trabajo, también se cancela.</li>
                <li>
                  Si nació de una solicitud, la solicitud vuelve a pendientes para agendarla de
                  nuevo.
                </li>
                <li>
                  Si es la instalación de una oportunidad, esta vuelve a «Listo para instalación».
                </li>
              </ul>
              <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
                Si solo cambia la fecha o la hora, usa «Reagendar». Si aún no hay nueva fecha y
                quieres conservar la orden de trabajo, usa «Mover a pendientes».
              </p>

              {error ? (
                <Alert variant="error" icon={<CircleAlert />} live="polite">
                  <AlertTitle>No fue posible cancelar la visita</AlertTitle>
                  <AlertDescription>
                    {error.message}
                    {error.expired ? (
                      <Button asChild variant="link" size="sm">
                        <Link href="/dashboard/scheduling/unrealized-visits">
                          Visitas sin realizar
                        </Link>
                      </Button>
                    ) : null}
                  </AlertDescription>
                </Alert>
              ) : null}
            </DialogBody>

            <DialogFooter>
              <Button
                ref={backRef}
                type="button"
                variant="secondary"
                disabled={isSubmitting}
                onClick={onClose}
              >
                Volver
              </Button>
              {error?.stale ? null : (
                <Button
                  type="button"
                  variant="destructive"
                  loading={isSubmitting}
                  onClick={onConfirm}
                >
                  Cancelar visita
                </Button>
              )}
            </DialogFooter>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
