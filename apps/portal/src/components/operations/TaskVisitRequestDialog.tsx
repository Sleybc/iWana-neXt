'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { AccessPermissionKey } from '@iwana/shared';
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
  DialogTitle,
  useToast,
} from '@iwana/ui';
import { usePermissions } from '@/components/access-control/permissions-context';
import { mapSchedulingError } from '@/components/scheduling/scheduling-errors';
import {
  createTaskVisitRequestAndRoute,
  type VisitRequestNextAction,
} from '@/components/scheduling/visit-request-origin-orchestration';
import { ApiError, type OperationalTaskRecord } from '@/lib/api-client';

/** Se monta al abrirlo. Reutiliza la solicitud si ya hay trabajo activo para la tarea. */
export function TaskVisitRequestDialog({
  task,
  onClose,
}: {
  task: OperationalTaskRecord;
  onClose: () => void;
}) {
  const router = useRouter();
  const { toast } = useToast();
  // Agendar la solicitud pide otro permiso que crearla.
  const canSchedule = usePermissions().hasPermission(AccessPermissionKey.WFM_VISIT_REQUESTS_MANAGE);
  const [pending, setPending] = useState<VisitRequestNextAction | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function request(nextAction: VisitRequestNextAction) {
    if (pending) return;
    setPending(nextAction);
    setError(null);
    try {
      const result = await createTaskVisitRequestAndRoute({
        taskId: task.id,
        taskType: task.type,
        title: task.title,
        ticketId: task.ticketId,
        municipality: null,
        address: null,
        nextAction,
      });
      toast({ title: 'Visita solicitada.' });
      router.push(result.href);
    } catch (requestError) {
      setError(
        requestError instanceof ApiError && requestError.status === 400
          ? 'No se pudo pedir la visita para esta tarea. Revisa sus datos e inténtalo de nuevo.'
          : mapSchedulingError(requestError),
      );
      setPending(null);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="sm" busy={pending !== null}>
        <DialogBody>
          <DialogTitle>Pedir visita</DialogTitle>
          <DialogDescription className="mt-1">
            Elige cómo seguir con la visita de {task.taskNumber}.
          </DialogDescription>
          <div role="alert" className="mt-4">
            {error ? (
              <Alert variant="error" live="off">
                <AlertTitle as="p">No pudimos pedir la visita</AlertTitle>
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            ) : null}
          </div>
        </DialogBody>
        <DialogFooter>
          <Button
            type="button"
            variant={canSchedule ? 'secondary' : 'primary'}
            size="lg"
            loading={pending === 'send-to-pending'}
            onClick={() => void request('send-to-pending')}
          >
            Enviar a pendientes
          </Button>
          {canSchedule ? (
            <Button
              type="button"
              variant="primary"
              size="lg"
              loading={pending === 'schedule-now'}
              onClick={() => void request('schedule-now')}
            >
              Agendar ahora
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
