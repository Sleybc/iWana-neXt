// Presentación compartida de estado y prioridad de la tarea (contrato DS 2026-12-08 §3.28):
// el color nunca va solo, siempre con texto e icono.
'use client';

import {
  AlertTriangle,
  Archive,
  ArrowRight,
  ArrowUp,
  Building2,
  CheckCircle2,
  Clock,
  Play,
  Users,
  X,
  type LucideIcon,
} from 'lucide-react';
import { Badge, cn, type BadgeProps } from '@iwana/ui';
import { TaskPriority, TaskStatus } from '@iwana/shared';
import {
  getTaskPriorityLabel,
  getTaskStatusLabel,
  type OperationsBadgeVariant,
} from './operations-labels';

const TASK_STATUS_STYLE: Record<TaskStatus, [OperationsBadgeVariant, LucideIcon]> = {
  [TaskStatus.OPEN]: ['neutral', Archive],
  [TaskStatus.READY]: ['primary', ArrowRight],
  [TaskStatus.SCHEDULED]: ['primary', Clock],
  [TaskStatus.IN_PROGRESS]: ['warning', Play],
  [TaskStatus.PENDING_INTERNAL]: ['neutral', Users],
  [TaskStatus.PENDING_EXTERNAL]: ['neutral', Building2],
  [TaskStatus.BLOCKED]: ['warning', AlertTriangle],
  [TaskStatus.RESOLVED]: ['success', CheckCircle2],
  [TaskStatus.CANCELLED]: ['error', X],
};

export function TaskStatusBadge({
  status,
  size,
}: {
  status: TaskStatus;
  size?: BadgeProps['size'];
}) {
  const [variant, Icon] = TASK_STATUS_STYLE[status];
  return (
    <Badge variant={variant} size={size}>
      <Icon aria-hidden="true" />
      {getTaskStatusLabel(status)}
    </Badge>
  );
}

export function TaskPriorityText({ priority }: { priority: TaskPriority }) {
  const Icon =
    priority === TaskPriority.URGENT
      ? AlertTriangle
      : priority === TaskPriority.HIGH
        ? ArrowUp
        : null;
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 whitespace-nowrap',
        priority === TaskPriority.URGENT
          ? 'font-semibold text-error-700 dark:text-error-400'
          : priority === TaskPriority.HIGH
            ? 'font-medium'
            : 'text-iwana-neutral-700 dark:text-iwana-neutral-400',
      )}
    >
      {Icon ? <Icon className="size-3.5 shrink-0" aria-hidden="true" /> : null}
      {getTaskPriorityLabel(priority)}
    </span>
  );
}
