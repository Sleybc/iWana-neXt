// Reglas puras de «Reagendar visita» (spec 2026-12-17 §4 y §6): qué visita se puede mover, cuándo
// choca, qué avisa el horario de la empresa, qué texto sale de cada `code` y qué muestra el historial.
import { ExecutionOrderStatus, ScheduleEventStatus } from '@iwana/shared';
import type { RescheduleVisitHistoryItem } from '@iwana/shared';
import type { WfmOperatingWindowResult, WfmScheduleEvent } from '@/lib/api-client';
import { ApiError } from '@/lib/api-client';
import {
  RESCHEDULE_REASON_OPTIONS,
  formatRescheduleDay,
  conflictMessage,
  describeRescheduleEntry,
  findKnownConflict,
  formatDurationLabel,
  getRescheduleBlock,
  getScheduleWarnings,
  mapRescheduleError,
} from './reschedule-visit-ui';

const TZ = 'America/Bogota';
const ctx = {
  timeZone: TZ,
  assigneeName: 'Luisa Campos',
  nameOfUser: (id: string) => `Usuario ${id}`,
};
// 17 dic 2026 a las 09:00 y 10:00 hora de Bogotá (UTC-5).
const at = (hour: number) => new Date(`2026-12-17T${String(hour + 5).padStart(2, '0')}:00:00Z`);

function visit(over: Partial<WfmScheduleEvent>): WfmScheduleEvent {
  return {
    id: 'e1',
    assignedUserId: 'u1',
    status: ScheduleEventStatus.SCHEDULED,
    scheduledStartAt: at(9).toISOString(),
    scheduledEndAt: at(10).toISOString(),
    ...over,
  } as WfmScheduleEvent;
}

describe('getRescheduleBlock (CA-RG-02, CA-RG-12)', () => {
  it.each([
    [ScheduleEventStatus.COMPLETED, 'closed'],
    [ScheduleEventStatus.CANCELLED, 'closed'],
    [ScheduleEventStatus.NO_SHOW, 'closed'],
    [ScheduleEventStatus.EXPIRED, 'overdue'],
    [ScheduleEventStatus.EN_ROUTE, 'enRoute'],
    [ScheduleEventStatus.IN_PROGRESS, 'inProgress'],
  ])('%s se bloquea como «%s»', (status, kind) => {
    expect(getRescheduleBlock({ status })?.kind).toBe(kind);
  });

  it.each([
    ScheduleEventStatus.SCHEDULED,
    ScheduleEventStatus.DRAFT,
    ScheduleEventStatus.RESCHEDULED,
  ])('%s se puede reagendar', (status) => {
    expect(getRescheduleBlock({ status })).toBeNull();
  });

  it('una orden en curso, cerrada o anulada bloquea aunque la visita esté programada', () => {
    const scheduled = { status: ScheduleEventStatus.SCHEDULED };
    expect(getRescheduleBlock(scheduled, { status: ExecutionOrderStatus.IN_PROGRESS })?.kind).toBe(
      'orderInExecution',
    );
    expect(getRescheduleBlock(scheduled, { status: ExecutionOrderStatus.BLOCKED })?.kind).toBe(
      'orderInExecution',
    );
    expect(getRescheduleBlock(scheduled, { status: ExecutionOrderStatus.COMPLETED })?.kind).toBe(
      'orderClosed',
    );
    expect(
      getRescheduleBlock(scheduled, { status: ExecutionOrderStatus.ASSIGNED, annulled: true })
        ?.kind,
    ).toBe('orderClosed');
    expect(
      getRescheduleBlock(scheduled, { status: ExecutionOrderStatus.ASSIGNED, annulled: false }),
    ).toBeNull();
  });

  it('el teclado dice por qué no mueve', () => {
    expect(getRescheduleBlock({ status: ScheduleEventStatus.EN_ROUTE })?.keyboardMessage).toBe(
      'No se puede mover: la visita está en ruta.',
    );
  });
});

describe('findKnownConflict (CA-RG-14)', () => {
  const other = visit({
    id: 'e2',
    scheduledStartAt: new Date(at(9).getTime() + 30 * 60000).toISOString(),
  });
  const slot = { eventId: 'e1', assignedUserId: 'u1', startAt: at(9), endAt: at(10) };

  it('detecta el cruce con otra visita activa del mismo responsable', () => {
    expect(findKnownConflict([other], slot)?.id).toBe('e2');
  });
  it('ignora la propia visita, otro responsable, las canceladas y el borde exacto', () => {
    expect(findKnownConflict([visit({ id: 'e1' })], slot)).toBeNull();
    expect(findKnownConflict([{ ...other, assignedUserId: 'u2' }], slot)).toBeNull();
    expect(
      findKnownConflict([{ ...other, status: ScheduleEventStatus.CANCELLED }], slot),
    ).toBeNull();
    const touching = visit({
      id: 'e3',
      scheduledStartAt: at(10).toISOString(),
      scheduledEndAt: at(11).toISOString(),
    });
    expect(findKnownConflict([touching], slot)).toBeNull();
  });
  it('el mensaje nombra al responsable y la franja de la otra visita', () => {
    expect(conflictMessage('Luisa Campos', { start: at(9), end: at(10) }, TZ)).toBe(
      'Choca con otra visita de Luisa Campos, de 09:00 a 10:00. Elige otra hora u otro responsable.',
    );
    expect(conflictMessage('Luisa Campos', null, TZ)).toBe(
      'Luisa Campos ya tiene otra visita en ese horario. Elige otra hora u otro responsable.',
    );
  });
});

describe('getScheduleWarnings (CA-RG-15, CA-RG-16)', () => {
  const open = (startTime: string, endTime: string): WfmOperatingWindowResult =>
    ({ status: 'OPEN', source: 'COMPANY_HOURS', startTime, endTime, reason: null }) as never;
  const slot = (from: number, to: number) => ({ startAt: at(from), endAt: at(to) });

  it('sin lectura o sin franja no avisa', () => {
    expect(getScheduleWarnings(null, slot(9, 10), TZ)).toEqual([]);
    expect(getScheduleWarnings(open('08:00', '18:00'), null, TZ)).toEqual([]);
  });
  it('dentro del horario no avisa; fuera, dice el horario', () => {
    expect(getScheduleWarnings(open('08:00:00', '18:00:00'), slot(9, 10), TZ)).toEqual([]);
    expect(getScheduleWarnings(open('08:00:00', '18:00:00'), slot(17, 19), TZ)).toEqual([
      'Queda fuera del horario de la empresa (08:00 a 18:00).',
    ]);
  });
  it('con el horario de la sede, dice que es el de la sede', () => {
    const site = { ...open('08:00', '12:00'), source: 'SITE_HOURS' } as WfmOperatingWindowResult;
    expect(getScheduleWarnings(site, slot(17, 19), TZ)).toEqual([
      'Queda fuera del horario de la sede (08:00 a 12:00).',
    ]);
  });
  it('festivo con nombre, cierre sin nombre y sin configuración', () => {
    const closed = (source: string, reason: string | null) =>
      ({ status: 'CLOSED', source, startTime: null, endTime: null, reason }) as never;
    expect(getScheduleWarnings(closed('HOLIDAY_BLACKOUT', 'Navidad'), slot(9, 10), TZ)).toEqual([
      'Ese día es festivo o de cierre: Navidad.',
    ]);
    expect(getScheduleWarnings(closed('SITE_HOURS', null), slot(9, 10), TZ)).toEqual([
      'Ese día es festivo o de cierre.',
    ]);
    expect(getScheduleWarnings(closed('MISSING_CONFIGURATION', null), slot(9, 10), TZ)).toEqual([]);
  });
});

describe('mapRescheduleError: una fila de §4 por `code`, nunca el mensaje del servidor', () => {
  const err = (status: number, code: string, details?: unknown) =>
    new ApiError(status, code, 'TEXTO CRUDO DEL SERVIDOR', details);

  it('una falla que no es de la API es de conexión y conserva el foco en «Reagendar»', () => {
    const view = mapRescheduleError(new TypeError('fetch failed'), ctx);
    expect(view).toMatchObject({ kind: 'network', focus: 'submit' });
    expect(view.message).toContain('Se perdió la conexión');
  });
  it('choque: nombra la franja de la otra visita y manda el foco a la hora', () => {
    const view = mapRescheduleError(
      err(409, 'SCHEDULE_EVENT_CONFLICT', {
        scheduledStartAt: at(9).toISOString(),
        scheduledEndAt: at(10).toISOString(),
      }),
      ctx,
    );
    expect(view).toMatchObject({ kind: 'conflict', focus: 'time' });
    expect(view.message).toContain('de 09:00 a 10:00');
    expect(view.message).not.toContain('CRUDO');
  });
  it('cambiada por otra persona: con detalles muestra cómo está ahora y ofrece actualizar', () => {
    const view = mapRescheduleError(
      err(409, 'SCHEDULE_EVENT_CHANGED', {
        scheduledStartAt: at(14).toISOString(),
        scheduledEndAt: at(15).toISOString(),
        assignedUserId: 'u9',
      }),
      ctx,
    );
    expect(view).toMatchObject({ kind: 'changed', focus: 'refresh' });
    expect(view.message).toContain('de 14:00 a 15:00 con Usuario u9');
    expect(view.current?.assignedUserId).toBe('u9');
    expect(mapRescheduleError(err(409, 'SCHEDULE_EVENT_CHANGED'), ctx).message).toBe(
      'Otra persona cambió esta visita mientras la revisabas.',
    );
  });
  it.each([
    [
      ScheduleEventStatus.EN_ROUTE,
      'La visita ya está en ruta o en progreso y no se puede reagendar.',
    ],
    [
      ScheduleEventStatus.IN_PROGRESS,
      'La visita ya está en ruta o en progreso y no se puede reagendar.',
    ],
    [
      ScheduleEventStatus.EXPIRED,
      'Esta visita venció sin cierre. Decide qué hacer en Visitas sin realizar.',
    ],
    [ScheduleEventStatus.COMPLETED, 'Esta visita ya se cerró y no se puede reagendar.'],
  ])('no reagendable (%s) es terminal y deja solo «Cerrar»', (status, message) => {
    const view = mapRescheduleError(err(409, 'SCHEDULE_EVENT_NOT_RESCHEDULABLE', { status }), ctx);
    expect(view).toMatchObject({ kind: 'blocked', terminal: true, focus: 'close', message });
  });
  it('hora pasada va en el campo de hora', () => {
    expect(mapRescheduleError(err(400, 'SCHEDULE_START_IN_PAST'), ctx)).toMatchObject({
      kind: 'past',
      field: 'time',
      message: 'Elige una hora que todavía no haya pasado.',
    });
  });
  it('instalación fuera de ventana: con ventana va a la hora; sin ventana, a la fecha', () => {
    expect(
      mapRescheduleError(
        err(400, 'INSTALLATION_OUTSIDE_WINDOW', {
          window: { startTime: '08:00:00', endTime: '17:00:00' },
        }),
        ctx,
      ),
    ).toMatchObject({
      field: 'time',
      message: 'Las instalaciones se hacen de 08:00 a 17:00. Elige una hora dentro de ese horario.',
    });
    expect(
      mapRescheduleError(err(400, 'INSTALLATION_OUTSIDE_WINDOW', { window: null }), ctx),
    ).toMatchObject({
      field: 'date',
      message: 'Ese día no se hacen instalaciones. Elige otra fecha.',
    });
  });
  it('ajustes de la empresa no disponibles (503) deja reintentar', () => {
    expect(mapRescheduleError(err(503, 'TENANT_SETTINGS_UNAVAILABLE'), ctx)).toMatchObject({
      kind: 'settings',
      focus: 'submit',
    });
  });
  it.each(['EXECUTION_ORDER_IN_EXECUTION', 'TERMINAL_EXECUTION_ORDER', 'EXECUTION_ORDER_ANNULLED'])(
    '%s bloquea sin salida',
    (code) => {
      expect(mapRescheduleError(err(409, code), ctx)).toMatchObject({
        kind: 'blocked',
        terminal: true,
      });
    },
  );
  it('responsable no elegible: error en «Responsable de agenda» con el foco allí, sin salida automática', () => {
    expect(mapRescheduleError(err(400, 'SCHEDULE_ASSIGNEE_NOT_ELIGIBLE'), ctx)).toEqual({
      kind: 'assigneeNotEligible',
      field: 'assignee',
      focus: 'assignee',
      message: 'Luisa Campos no puede recibir visitas. Elige otro responsable.',
    });
  });
  it('un 404 de la orden vinculada no dice que la visita se canceló: es el error genérico', () => {
    expect(mapRescheduleError(err(404, 'EXECUTION_ORDER_NOT_FOUND'), ctx)).toMatchObject({
      kind: 'generic',
      message: 'No se pudo reagendar la visita. No se cambió nada. Intenta de nuevo.',
    });
  });
  it('un 400 de validación sin `code` conocido es el error genérico de la spec', () => {
    expect(mapRescheduleError(err(400, 'VALIDATION_ERROR'), ctx)).toMatchObject({
      kind: 'generic',
      focus: 'submit',
    });
  });
  it('no reagendable con un estado cerrado desconocido usa el texto de visita cerrada', () => {
    expect(
      mapRescheduleError(err(409, 'SCHEDULE_EVENT_NOT_RESCHEDULABLE', { status: 'NO_SHOW' }), ctx)
        .message,
    ).toBe('Esta visita ya se cerró y no se puede reagendar.');
  });
  it('403 y 404 sin `code` conocido son terminales; el resto es genérico y reintentable', () => {
    expect(mapRescheduleError(err(403, 'FORBIDDEN'), ctx)).toMatchObject({
      kind: 'forbidden',
      terminal: true,
    });
    expect(mapRescheduleError(err(404, 'NOT_FOUND'), ctx)).toMatchObject({
      kind: 'gone',
      terminal: true,
    });
    expect(mapRescheduleError(err(500, 'BOOM'), ctx)).toMatchObject({
      kind: 'generic',
      focus: 'submit',
      message: 'No se pudo reagendar la visita. No se cambió nada. Intenta de nuevo.',
    });
  });
});

describe('historial y formatos (CA-RG-13)', () => {
  const entry = {
    id: 'h1',
    changedAt: at(8).toISOString(),
    fromStartAt: at(9).toISOString(),
    toStartAt: at(14).toISOString(),
    fromAssignedUserId: 'u1',
    toAssignedUserId: 'u2',
    reason: 'El cliente pidió el cambio',
  } as unknown as RescheduleVisitHistoryItem;

  it('muestra el cambio de hora y, si cambió, el de responsable', () => {
    const lines = describeRescheduleEntry(entry, TZ, (id) => `Usuario ${id}`);
    expect(lines[0]).toContain('Reagendada de');
    expect(lines[0]).toContain('Motivo: El cliente pidió el cambio.');
    expect(lines[1]).toBe('Responsable: Usuario u1 a Usuario u2.');
  });
  it('con responsables nulos o iguales solo muestra la hora', () => {
    expect(
      describeRescheduleEntry({ ...entry, fromAssignedUserId: null }, TZ, String),
    ).toHaveLength(1);
    expect(describeRescheduleEntry({ ...entry, toAssignedUserId: 'u1' }, TZ, String)).toHaveLength(
      1,
    );
  });
  it('cinco motivos y duraciones legibles', () => {
    expect(RESCHEDULE_REASON_OPTIONS).toHaveLength(5);
    expect(formatDurationLabel(30)).toBe('30 min');
    expect(formatDurationLabel(60)).toBe('1 h');
    expect(formatDurationLabel(90)).toBe('1 h 30 min');
  });
});

describe('formatRescheduleDay (D1)', () => {
  it('escribe «jue 17 dic», sin «de» ni puntos', () => {
    expect(formatRescheduleDay(new Date('2026-12-17T15:00:00Z'), TZ)).toBe('jue 17 dic');
    expect(formatRescheduleDay(new Date('2026-12-16T15:00:00Z'), TZ)).toBe('mié 16 dic');
  });
});
