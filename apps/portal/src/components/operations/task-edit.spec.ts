import { TaskExecutionMode, TaskPriority, TaskRecipientType, TaskType } from '@iwana/shared';
import { buildTaskEditSchema, buildTaskUpdate, toTaskEditValues } from './task-edit';

const ZONE = 'America/Bogota';
const task = {
  title: 'Revisar caja',
  description: null,
  type: TaskType.INTERNAL_OPERATION,
  priority: TaskPriority.NORMAL,
  executionMode: TaskExecutionMode.DUE_DATE,
  dueAt: '2026-12-30T22:00:00.000Z',
  responsibleRefId: 'u1',
  recipientType: TaskRecipientType.INTERNAL_AREA,
  recipientRefId: 'noc-area',
  recipientLabel: 'NOC',
} as never;

describe('edición de la tarea', () => {
  const initial = toTaskEditValues(task, ZONE);

  it('precarga el vencimiento en la hora de la empresa', () => {
    expect(initial.dueAt).toBe('2026-12-30T17:00');
  });

  it('sin cambios no envía nada', () => {
    expect(buildTaskUpdate(initial, initial, ZONE)).toEqual({ dto: {}, invalidDueAt: false });
  });

  it('envía solo lo cambiado', () => {
    expect(
      buildTaskUpdate(
        { ...initial, description: ' Nota ', dueAt: '2026-12-31T08:00' },
        initial,
        ZONE,
      ).dto,
    ).toEqual({ description: 'Nota', dueAt: '2026-12-31T13:00:00.000Z' });
  });

  it('avisa la hora que el cambio de horario salta', () => {
    expect(
      buildTaskUpdate({ ...initial, dueAt: '2027-03-28T02:30' }, initial, 'Europe/Madrid')
        .invalidDueAt,
    ).toBe(true);
  });

  it('no exige arreglar un destinatario que no se tocó', () => {
    const legacy = { ...initial, recipientType: TaskRecipientType.SUBSCRIBER, recipientRefId: '' };
    expect(buildTaskEditSchema(legacy).safeParse(legacy).success).toBe(true);
    expect(buildTaskEditSchema(initial).safeParse(legacy).success).toBe(false);
  });
});
