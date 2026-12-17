import {
  RESCHEDULE_VISIT_ERROR_CODES,
  RescheduleVisitErrorBodySchema,
  RescheduleVisitHistoryResponseSchema,
  RescheduleVisitRequestSchema,
} from './reschedule-visit';

const valid = {
  scheduledStartAt: '2026-12-18T09:00:00-05:00',
  scheduledEndAt: '2026-12-18T10:00:00-05:00',
  reason: 'Solicitud del cliente',
  expectedUpdatedAt: '2026-12-17T15:00:00.123Z',
};

describe('RescheduleVisitRequestSchema', () => {
  it('acepta el cuerpo mínimo y recorta el motivo', () => {
    const parsed = RescheduleVisitRequestSchema.parse({ ...valid, reason: '  Otro motivo  ' });
    expect(parsed.reason).toBe('Otro motivo');
    expect(parsed.assignedUserId).toBeUndefined();
  });

  it('acepta responsable y notas opcionales', () => {
    expect(
      RescheduleVisitRequestSchema.safeParse({
        ...valid,
        assignedUserId: '6f1c2a7e-0b8d-4c1e-9f3a-1d2e3f4a5b6c',
        notes: null,
      }).success,
    ).toBe(true);
  });

  it.each([
    ['motivo vacío', { reason: '' }],
    ['motivo de solo espacios', { reason: '   ' }],
    ['motivo de 121 caracteres', { reason: 'a'.repeat(121) }],
    ['sin expectedUpdatedAt', { expectedUpdatedAt: undefined }],
    ['fecha sin desfase', { scheduledStartAt: '2026-12-18T09:00:00' }],
    ['responsable que no es UUID', { assignedUserId: 'no-es-uuid' }],
    ['duración de 14 minutos', { scheduledEndAt: '2026-12-18T09:14:00-05:00' }],
    ['fin antes del inicio', { scheduledEndAt: '2026-12-18T08:00:00-05:00' }],
  ])('rechaza %s', (_name, patch) => {
    expect(RescheduleVisitRequestSchema.safeParse({ ...valid, ...patch }).success).toBe(false);
  });

  it('acepta el motivo de 120 caracteres y la duración de 15 minutos exactos', () => {
    expect(
      RescheduleVisitRequestSchema.safeParse({
        ...valid,
        reason: 'a'.repeat(120),
        scheduledEndAt: '2026-12-18T09:15:00-05:00',
      }).success,
    ).toBe(true);
  });
});

describe('contrato de rechazos e historial', () => {
  it('lista los nueve códigos y valida el cuerpo de rechazo', () => {
    expect(RESCHEDULE_VISIT_ERROR_CODES).toHaveLength(11);
    expect(RESCHEDULE_VISIT_ERROR_CODES).toContain('SCHEDULE_ASSIGNEE_NOT_ELIGIBLE');
    expect(RESCHEDULE_VISIT_ERROR_CODES).toContain('EXECUTION_ORDER_SITE_MISMATCH');
    expect(
      RescheduleVisitErrorBodySchema.safeParse({
        code: 'SCHEDULE_EVENT_CONFLICT',
        message: 'Choque',
        details: { scheduledStartAt: 'a', scheduledEndAt: 'b' },
      }).success,
    ).toBe(true);
    expect(RescheduleVisitErrorBodySchema.safeParse({ code: 'OTRO', message: 'x' }).success).toBe(
      false,
    );
  });

  it('admite null en los responsables del historial', () => {
    const item = {
      id: 'a',
      changedAt: '2026-12-17T10:00:00Z',
      changedBy: 'b',
      fromStartAt: '2026-12-18T09:00:00Z',
      fromEndAt: '2026-12-18T10:00:00Z',
      toStartAt: '2026-12-19T09:00:00Z',
      toEndAt: '2026-12-19T10:00:00Z',
      reason: 'Motivo',
      fromAssignedUserId: null,
      toAssignedUserId: null,
    };
    expect(RescheduleVisitHistoryResponseSchema.safeParse([item]).success).toBe(true);
  });
});
