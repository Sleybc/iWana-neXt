import { WfmWorkType } from '@iwana/shared';
import type { WfmOperatingWindowResult } from '@/lib/api-client';
import {
  buildDailyDraftFromDrop,
  buildDisplayWindowFromOperatingWindow,
  buildTimelineSlotsForDisplayWindow,
  moveDailyDraftToTime,
  resizeDailyDraftEnd,
  resizeDailyDraftStart,
  validateDailyDraft,
  type DailyDraftEvent,
  type DailyDisplayWindow,
  type PendingVisitDragPayload,
} from './daily-schedule-draft';
import { toLocalTimeValue } from './schedule-event-time';

const TIME_ZONE = 'America/Bogota';

describe('daily-schedule-draft', () => {
  const operatingWindow: WfmOperatingWindowResult = {
    status: 'OPEN',
    source: 'SITE_HOURS',
    startTime: '08:00',
    endTime: '17:00',
    reason: null,
  };

  it('crea un draft local al simular drop sobre una celda valida', () => {
    const draft = buildDailyDraftFromDrop({
      visitRequestId: 'visit-1',
      organizationSiteId: 'site-1',
      workType: WfmWorkType.INSTALLATION,
      durationMinutes: 120,
      customerDisplayName: 'Cliente demo',
      title: 'Instalación fibra',
      assignedUserId: 'tech-1',
      dayKey: '2026-06-05',
      scheduledStartAt: '2026-06-05T09:00:00.000Z',
      scheduledEndAt: '2026-06-05T11:00:00.000Z',
    });

    expect(draft.visitRequestId).toBe('visit-1');
    expect(draft.source).toBe('pending-visit-drop');
  });

  it('mueve el draft a otra franja sin perder visitRequestId', () => {
    const draft = buildDailyDraftFromDrop({
      visitRequestId: 'visit-1',
      organizationSiteId: null,
      workType: WfmWorkType.TECHNICAL_VISIT,
      durationMinutes: 60,
      customerDisplayName: 'Cliente demo',
      title: 'Visita técnica',
      assignedUserId: 'tech-1',
      dayKey: '2026-06-05',
      scheduledStartAt: '2026-06-05T09:00:00.000Z',
      scheduledEndAt: '2026-06-05T10:00:00.000Z',
    });

    const moved = moveDailyDraftToTime(draft, '2026-06-05', 'tech-1', '14:00', TIME_ZONE);

    expect(moved.visitRequestId).toBe('visit-1');
    expect(toLocalTimeValue(moved.scheduledStartAt, TIME_ZONE)).toBe('14:00');
  });

  it('redimensiona el draft respetando minimo de 30 minutos', () => {
    const draft = buildDailyDraftFromDrop({
      visitRequestId: 'visit-1',
      organizationSiteId: null,
      workType: WfmWorkType.SUPPORT,
      durationMinutes: 60,
      customerDisplayName: 'Cliente demo',
      title: 'Soporte',
      assignedUserId: 'tech-1',
      dayKey: '2026-06-05',
      scheduledStartAt: '2026-06-05T09:00:00.000Z',
      scheduledEndAt: '2026-06-05T10:00:00.000Z',
    });

    const resized = resizeDailyDraftEnd(draft, '09:10', TIME_ZONE);

    expect(resized.durationMinutes).toBeGreaterThanOrEqual(30);
  });

  // Los instantes que el borrador guarda salen de la pared de la empresa, no de la del navegador:
  // el archivo corre también con el navegador en Los Ángeles y Madrid (`jest.tz.config.js`).
  describe('instantes del borrador en la hora de la empresa', () => {
    const NEW_YORK = 'America/New_York';
    const draftOf = (dayKey: string, startAt: string, endAt: string) =>
      buildDailyDraftFromDrop({
        visitRequestId: 'visit-1',
        organizationSiteId: null,
        workType: WfmWorkType.SUPPORT,
        durationMinutes: (new Date(endAt).getTime() - new Date(startAt).getTime()) / 60_000,
        customerDisplayName: 'Cliente demo',
        title: 'Soporte',
        assignedUserId: 'tech-1',
        dayKey,
        scheduledStartAt: startAt,
        scheduledEndAt: endAt,
      });
    // 09:00 a 11:00 de Bogotá (UTC−5) del 16-dic-2026.
    const bogotaDraft = () =>
      draftOf('2026-12-16', '2026-12-16T14:00:00.000Z', '2026-12-16T16:00:00.000Z');

    it('resizeDailyDraftStart adelanta el inicio y conserva el fin', () => {
      const resized = resizeDailyDraftStart(bogotaDraft(), '08:00', TIME_ZONE);

      expect(resized.scheduledStartAt).toBe('2026-12-16T13:00:00.000Z');
      expect(resized.scheduledEndAt).toBe('2026-12-16T16:00:00.000Z');
      expect(resized.durationMinutes).toBe(180);
    });

    it('resizeDailyDraftStart retrasa el inicio y acorta la duración', () => {
      const resized = resizeDailyDraftStart(bogotaDraft(), '10:30', TIME_ZONE);

      expect(resized.scheduledStartAt).toBe('2026-12-16T15:30:00.000Z');
      expect(resized.scheduledEndAt).toBe('2026-12-16T16:00:00.000Z');
      expect(resized.durationMinutes).toBe(30);
    });

    it('resizeDailyDraftStart con inicio posterior al fin deja la duración mínima desde la pared de la empresa', () => {
      const resized = resizeDailyDraftStart(bogotaDraft(), '11:30', TIME_ZONE);

      expect(resized.scheduledStartAt).toBe('2026-12-16T16:30:00.000Z');
      expect(resized.scheduledEndAt).toBe('2026-12-16T17:00:00.000Z');
      expect(resized.durationMinutes).toBe(30);
    });

    it('resizeDailyDraftStart en Nueva York el 14-mar-2027 (cambio de hora) usa el desfase vigente', () => {
      // 09:00 a 11:00 EDT (UTC−4) del día en que el reloj salta una hora.
      const draft = draftOf('2027-03-14', '2027-03-14T13:00:00.000Z', '2027-03-14T15:00:00.000Z');
      const resized = resizeDailyDraftStart(draft, '08:00', NEW_YORK);

      expect(resized.scheduledStartAt).toBe('2027-03-14T12:00:00.000Z');
      expect(resized.scheduledEndAt).toBe('2027-03-14T15:00:00.000Z');
      expect(resized.durationMinutes).toBe(180);
    });

    it('moveDailyDraftToTime y resizeDailyDraftEnd guardan la pared de la empresa', () => {
      const moved = moveDailyDraftToTime(bogotaDraft(), '2026-12-16', 'tech-1', '14:00', TIME_ZONE);
      expect(moved.scheduledStartAt).toBe('2026-12-16T19:00:00.000Z');
      expect(moved.scheduledEndAt).toBe('2026-12-16T21:00:00.000Z');

      const resized = resizeDailyDraftEnd(moved, '17:00', TIME_ZONE);
      expect(resized.scheduledStartAt).toBe('2026-12-16T19:00:00.000Z');
      expect(resized.scheduledEndAt).toBe('2026-12-16T22:00:00.000Z');
    });

    it('moveDailyDraftToTime en Nueva York el 14-mar-2027 envía 09:00 como 13:00 UTC', () => {
      const draft = draftOf('2027-03-14', '2027-03-14T13:00:00.000Z', '2027-03-14T15:00:00.000Z');
      const moved = moveDailyDraftToTime(draft, '2027-03-14', 'tech-1', '09:00', NEW_YORK);

      expect(moved.scheduledStartAt).toBe('2027-03-14T13:00:00.000Z');
      expect(moved.scheduledEndAt).toBe('2027-03-14T15:00:00.000Z');
    });
  });

  it('marca invalido un draft fuera de ventana operativa para instalaciones', () => {
    const draft = buildDailyDraftFromDrop({
      visitRequestId: 'visit-1',
      organizationSiteId: 'site-1',
      workType: WfmWorkType.INSTALLATION,
      durationMinutes: 120,
      customerDisplayName: 'Cliente demo',
      title: 'Instalación fibra',
      assignedUserId: 'tech-1',
      dayKey: '2026-06-05',
      scheduledStartAt: '2026-06-05T05:00:00.000Z',
      scheduledEndAt: '2026-06-05T07:00:00.000Z',
    });

    const validated = validateDailyDraft(draft, operatingWindow, [], TIME_ZONE);

    expect(validated.validationState).toBe('out-of-window');
  });

  it('marca invalido un draft en el pasado', () => {
    jest.useFakeTimers();
    // 14:00 de Bogotá (UTC−5); un instante con Z no cambia con la zona de Jest.
    jest.setSystemTime(new Date('2026-06-05T19:00:00.000Z'));

    const draft = buildDailyDraftFromDrop({
      visitRequestId: 'visit-1',
      organizationSiteId: null,
      workType: WfmWorkType.SUPPORT,
      durationMinutes: 60,
      customerDisplayName: 'Cliente demo',
      title: 'Soporte',
      assignedUserId: 'tech-1',
      dayKey: '2026-06-05',
      // 10:00 a 11:00 de Bogotá, cuatro horas antes del «ahora» del reloj fijo.
      scheduledStartAt: '2026-06-05T15:00:00.000Z',
      scheduledEndAt: '2026-06-05T16:00:00.000Z',
    });

    const validated = validateDailyDraft(draft, operatingWindow, [], TIME_ZONE);

    expect(validated.validationState).toBe('in-the-past');

    jest.useRealTimers();
  });

  it('construye display window desde ventana operativa de sede', () => {
    const displayWindow = buildDisplayWindowFromOperatingWindow(operatingWindow);

    expect(displayWindow.operatingStartMinutes).toBe(8 * 60);
    expect(displayWindow.operatingEndMinutes).toBe(17 * 60);
    expect(displayWindow.startHour).toBeLessThan(8);
    expect(displayWindow.endHour).toBeGreaterThan(17);
  });

  it('genera subfranjas de 30 minutos dentro de cada hora', () => {
    const slots = buildTimelineSlotsForDisplayWindow({
      startHour: 7,
      endHour: 8,
      operatingStartMinutes: null,
      operatingEndMinutes: null,
      isClosedDay: false,
    });

    expect(slots).toEqual(['07:00', '07:30']);
  });
});
