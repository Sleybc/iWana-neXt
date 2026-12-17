'use client';

import { Badge, Button, FormStatus, OperationalSidePeek } from '@iwana/ui';
import { TaskStatus } from '@iwana/shared';
import type {
  OperationalTaskAssignmentHistoryRecord,
  OperationalTaskRecord,
  OperationalTaskTimelineEvent,
} from '@/lib/api-client';
import { useOptionalCompanyTimeZone } from '@/components/shared/company-zone';
import {
  formatTaskDateTime,
  getTaskPriorityLabel,
  getTaskStatusLabel,
  getTaskTypeLabel,
  TASK_STATUS_VARIANTS,
} from './operations-labels';
import { TaskAssignmentHistory } from './TaskAssignmentHistory';
import { TaskTimeline } from './TaskTimeline';
import { getTaskRecipientLabel } from './task-recipient-label';

export interface TaskDetailDrawerProps {
  open: boolean;
  task: OperationalTaskRecord | null;
  timeline: OperationalTaskTimelineEvent[];
  assignmentHistory: OperationalTaskAssignmentHistoryRecord[];
  onClose: () => void;
  onTransition?: (status: TaskStatus) => Promise<void>;
  isTransitioning?: boolean;
  isLoadingDetails?: boolean;
  error?: string | null;
  resolveResponsibleLabel?: (value: string | null | undefined) => string;
}

export function TaskDetailDrawer({
  open,
  task,
  timeline,
  assignmentHistory,
  onClose,
  onTransition,
  isTransitioning = false,
  isLoadingDetails = false,
  error,
  resolveResponsibleLabel,
}: TaskDetailDrawerProps) {
  const timeZone = useOptionalCompanyTimeZone();
  if (!task) return null;

  return (
    // §3.28: el detalle de la tarea es un side peek. El título es texto libre del usuario y suele
    // empezar con un verbo («Resolver…», «Cancelar…»): el × lleva un nombre fijo que dice que
    // cierra el detalle y no ejecuta nada.
    <OperationalSidePeek
      open={open}
      onOpenChange={(next) => !next && onClose()}
      title={task.title}
      size="wide"
      closeLabel="Cerrar detalle de la tarea"
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="neutral">{task.taskNumber}</Badge>
          <Badge variant={TASK_STATUS_VARIANTS[task.status]}>
            {getTaskStatusLabel(task.status)}
          </Badge>
          <span className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
            {getTaskTypeLabel(task.type)}
          </span>
          <span className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
            Prioridad: {getTaskPriorityLabel(task.priority)}
          </span>
        </div>

        <dl className="grid gap-3 text-sm md:grid-cols-2">
          <div>
            <dt className="text-iwana-neutral-700 dark:text-iwana-neutral-400">Responsable</dt>
            <dd className="font-medium text-iwana-primary dark:text-white/90">
              {resolveResponsibleLabel?.(task.responsibleRefId) ?? task.responsibleRefId}
            </dd>
          </div>
          <div>
            <dt className="text-iwana-neutral-700 dark:text-iwana-neutral-400">Destinatario</dt>
            <dd className="font-medium text-iwana-primary dark:text-white/90">
              {getTaskRecipientLabel(task)}
            </dd>
          </div>
          <div>
            <dt className="text-iwana-neutral-700 dark:text-iwana-neutral-400">Creada</dt>
            <dd>{formatTaskDateTime(task.createdAt, timeZone)}</dd>
          </div>
          {task.ticketId && (
            <div>
              <dt className="text-iwana-neutral-700 dark:text-iwana-neutral-400">
                Ticket vinculado
              </dt>
              <dd>{task.ticketId}</dd>
            </div>
          )}
        </dl>

        <FormStatus status={error ? 'error' : 'idle'} message={error ?? undefined} />

        {isLoadingDetails && (
          <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
            Cargando trazabilidad de la tarea...
          </p>
        )}

        {onTransition &&
          task.status !== TaskStatus.RESOLVED &&
          task.status !== TaskStatus.CANCELLED && (
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                disabled={isTransitioning}
                onClick={() => void onTransition(TaskStatus.IN_PROGRESS)}
              >
                Marcar en progreso
              </Button>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={isTransitioning}
                onClick={() => void onTransition(TaskStatus.RESOLVED)}
              >
                Resolver
              </Button>
            </div>
          )}

        <TaskTimeline events={timeline} />
        <TaskAssignmentHistory
          records={assignmentHistory}
          resolveResponsibleLabel={resolveResponsibleLabel}
        />
      </div>
    </OperationalSidePeek>
  );
}
