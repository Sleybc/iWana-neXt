// Etiqueta única de una orden de trabajo (spec 2027-01-01 §5.2): la misma en
// tabla, tarjeta y consola. Estado, resultado y anulación se resuelven aquí.
import { ExecutionOrderResult, ExecutionOrderStatus } from '@iwana/shared';
import type { BadgeProps } from '@iwana/ui';
import { EXECUTION_ORDER_STATUS_LABELS } from './operations-labels';

export interface ExecutionOrderStateLabel {
  label: string;
  variant: NonNullable<BadgeProps['variant']>;
}

export interface ExecutionOrderStateSource {
  status: ExecutionOrderStatus;
  result?: ExecutionOrderResult | null | undefined;
  annulled?: boolean | undefined;
}

export function getExecutionOrderStateLabel({
  status,
  result,
  annulled,
}: ExecutionOrderStateSource): ExecutionOrderStateLabel {
  switch (status) {
    case ExecutionOrderStatus.CREATED:
      return { label: 'Creada', variant: 'neutral' };
    // En progreso es ámbar, como la tarea en curso.
    case ExecutionOrderStatus.IN_PROGRESS:
      return { label: EXECUTION_ORDER_STATUS_LABELS[status], variant: 'warning' };
    case ExecutionOrderStatus.BLOCKED:
      return { label: 'Bloqueada', variant: 'warning' };
    case ExecutionOrderStatus.COMPLETED:
      return { label: 'Ejecutada', variant: 'success' };
    case ExecutionOrderStatus.COMPLETED_WITH_OBSERVATIONS:
      return {
        label:
          result === ExecutionOrderResult.REQUIRES_FOLLOW_UP
            ? 'Requiere seguimiento'
            : 'Ejecutada con observaciones',
        variant: 'warning',
      };
    case ExecutionOrderStatus.NOT_EXECUTED:
      return { label: 'No ejecutada', variant: 'error' };
    case ExecutionOrderStatus.CANCELLED:
      return annulled
        ? { label: 'Anulada', variant: 'neutral' }
        : { label: 'Cancelada', variant: 'error' };
    default:
      return {
        label: EXECUTION_ORDER_STATUS_LABELS[status] ?? 'Estado operativo',
        variant: 'primary',
      };
  }
}
