import {
  TaskExecutionMode,
  TaskRecipientType,
  WfmWorkType,
  WorkOrderSourceContext,
} from '@iwana/shared';
import { buildVisitDefaultValues, visitCreateSchema } from './visit-create-schema';

const valid = () => ({
  ...buildVisitDefaultValues(),
  title: 'Instalación de servicio',
  responsibleRefId: 'user-123',
  recipientType: TaskRecipientType.INTERNAL_AREA,
  recipientRefId: 'operations-area',
  scheduledDateLocal: '2026-12-17',
  scheduledStartTimeLocal: '09:00',
});

const issues = (values: object) => {
  const result = visitCreateSchema.safeParse(values);
  return result.success
    ? []
    : result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
};

describe('visitCreateSchema', () => {
  it('acepta una visita completa', () => {
    expect(issues(valid())).toEqual([]);
  });

  it('reusa las reglas de la tarea sin copiarlas', () => {
    expect(issues({ ...valid(), executionMode: TaskExecutionMode.DUE_DATE, dueAt: '' })).toContain(
      'dueAt: Elige cuándo vence la tarea.',
    );
    expect(issues({ ...valid(), recipientType: TaskRecipientType.CONTRACTOR })).toContain(
      'recipientLabel: Identifica el destinatario cliente o externo.',
    );
  });

  it('con modo programado exige fecha, hora y duración', () => {
    const found = issues({
      ...valid(),
      scheduledDateLocal: '',
      scheduledStartTimeLocal: '',
      durationMinutes: 10,
    });
    expect(found).toEqual(
      expect.arrayContaining([
        'scheduledDateLocal: Elige la fecha de la visita.',
        'scheduledStartTimeLocal: Elige la hora de llegada.',
      ]),
    );
    expect(found.some((entry) => entry.startsWith('durationMinutes'))).toBe(true);
  });

  it('sin modo programado no exige la agenda', () => {
    expect(
      issues({
        ...valid(),
        executionMode: TaskExecutionMode.IMMEDIATE,
        scheduledDateLocal: '',
        scheduledStartTimeLocal: '',
      }),
    ).toEqual([]);
  });

  it('la orden de trabajo exige su resumen solo en trabajo de campo', () => {
    const field = {
      ...valid(),
      executionMode: TaskExecutionMode.FIELD_SERVICE,
      createWorkOrder: true,
    };
    expect(issues(field)).toContain('workOrderSummary: Resume la orden de trabajo.');
    expect(issues({ ...field, workOrderSummary: 'Instalar fibra' })).toEqual([]);
    expect(issues({ ...field, executionMode: TaskExecutionMode.SCHEDULED })).toEqual([]);
  });

  it('valida las coordenadas', () => {
    expect(issues({ ...valid(), coordinates: '4.7110, -74.0721' })).toEqual([]);
    expect(issues({ ...valid(), coordinates: '99, 10' }).join()).toContain('coordinates');
    expect(issues({ ...valid(), coordinates: 'texto' }).join()).toContain('coordinates');
  });
});

describe('buildVisitDefaultValues', () => {
  it('arranca en «Programada» y sin orden de trabajo', () => {
    expect(buildVisitDefaultValues()).toMatchObject({
      executionMode: TaskExecutionMode.SCHEDULED,
      createWorkOrder: false,
      durationMinutes: 60,
      scheduleWorkType: WfmWorkType.TECHNICAL_VISIT,
    });
  });

  it('una sugerencia con orden de trabajo arranca en trabajo de campo, no en programada', () => {
    expect(
      buildVisitDefaultValues({ createWorkOrder: true, workOrderSummary: 'Instalación' }),
    ).toMatchObject({ executionMode: TaskExecutionMode.FIELD_SERVICE, createWorkOrder: true });
  });

  it('la orden de trabajo solo queda activa en trabajo de campo', () => {
    expect(
      buildVisitDefaultValues({
        executionMode: TaskExecutionMode.SCHEDULED,
        createWorkOrder: true,
      }).createWorkOrder,
    ).toBe(false);
  });

  it('conserva el origen de CRM de la orden', () => {
    expect(
      buildVisitDefaultValues({
        workOrderSourceContext: WorkOrderSourceContext.CRM,
        workOrderSourceRef: 'exp-1',
      }),
    ).toMatchObject({ workOrderSourceContext: 'CRM', workOrderSourceRef: 'exp-1' });
  });
});
