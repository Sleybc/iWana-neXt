// Spec 2027-01-01 §5.2: una sola etiqueta por orden, fila por fila.
import { ExecutionOrderResult as Result, ExecutionOrderStatus as Status } from '@iwana/shared';
import { getExecutionOrderStateLabel } from './execution-order-state-label';

describe('getExecutionOrderStateLabel', () => {
  it.each([
    [Status.CREATED, null, false, 'Creada', 'neutral'],
    [Status.ASSIGNED, null, false, 'Asignada', 'primary'],
    [Status.EN_ROUTE, null, false, 'En ruta', 'primary'],
    [Status.IN_PROGRESS, null, false, 'En progreso', 'warning'],
    [Status.BLOCKED, null, false, 'Bloqueada', 'warning'],
    [Status.COMPLETED, Result.EXECUTED, false, 'Ejecutada', 'success'],
    [Status.COMPLETED, null, false, 'Ejecutada', 'success'],
    [
      Status.COMPLETED_WITH_OBSERVATIONS,
      Result.EXECUTED_WITH_OBSERVATIONS,
      false,
      'Ejecutada con observaciones',
      'warning',
    ],
    [Status.COMPLETED_WITH_OBSERVATIONS, null, false, 'Ejecutada con observaciones', 'warning'],
    [
      Status.COMPLETED_WITH_OBSERVATIONS,
      Result.REQUIRES_FOLLOW_UP,
      false,
      'Requiere seguimiento',
      'warning',
    ],
    [Status.NOT_EXECUTED, Result.NOT_EXECUTED, false, 'No ejecutada', 'error'],
    [Status.NOT_EXECUTED, null, false, 'No ejecutada', 'error'],
    [Status.CANCELLED, null, false, 'Cancelada', 'error'],
    [Status.CANCELLED, null, true, 'Anulada', 'neutral'],
    [Status.CANCELLED, Result.EXECUTED, true, 'Anulada', 'neutral'],
    // Combinación no listada: la del estado, una sola.
    [Status.COMPLETED, Result.NOT_EXECUTED, false, 'Ejecutada', 'success'],
  ])('%s / %s / anulada %s → %s', (status, result, annulled, label, variant) => {
    expect(getExecutionOrderStateLabel({ status, result, annulled })).toEqual({ label, variant });
  });
});
