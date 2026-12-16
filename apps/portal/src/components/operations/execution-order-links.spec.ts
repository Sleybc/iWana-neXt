import { executionOrderVisitHref } from './execution-order-links';

type Visit = Parameters<typeof executionOrderVisitHref>[0];

const BOGOTA = 'America/Bogota';
const EVENT_ID = '9f6e1a7c-5b8d-4c0e-8f3a-4e5f60718293';
const visit = (scheduleEventId: string) => ({ scheduleEventId }) as unknown as Visit;

describe('executionOrderVisitHref (MOD09 agenda §3 G, CA-10)', () => {
  it('sin windowStartAt enlaza solo al evento, sin día fijo', () => {
    expect(executionOrderVisitHref(visit(EVENT_ID), null, BOGOTA)).toBe(
      `/dashboard/scheduling/agenda?eventId=${EVENT_ID}`,
    );
    expect(executionOrderVisitHref(visit(EVENT_ID), undefined, BOGOTA)).toBe(
      `/dashboard/scheduling/agenda?eventId=${EVENT_ID}`,
    );
  });

  it('con windowStartAt inválido tampoco fija día', () => {
    expect(executionOrderVisitHref(visit(EVENT_ID), 'no-es-fecha', BOGOTA)).toBe(
      `/dashboard/scheduling/agenda?eventId=${EVENT_ID}`,
    );
  });

  it('sin visita o con id que no es UUID no hay enlace', () => {
    expect(executionOrderVisitHref(null as unknown as Visit, null, BOGOTA)).toBeNull();
    expect(executionOrderVisitHref(visit('evento-1'), null, BOGOTA)).toBeNull();
  });

  it('el día del enlace es el de la empresa, no el del navegador', () => {
    // 00:30 del 18 de noviembre en Bogotá; en Los Ángeles aún sería el 17.
    const start = '2026-11-18T05:30:00.000Z';
    expect(executionOrderVisitHref(visit(EVENT_ID), start, BOGOTA)).toBe(
      `/dashboard/scheduling/agenda?view=day&fromDate=2026-11-18&eventId=${EVENT_ID}`,
    );
    expect(executionOrderVisitHref(visit(EVENT_ID), start, 'America/Los_Angeles')).toBe(
      `/dashboard/scheduling/agenda?view=day&fromDate=2026-11-17&eventId=${EVENT_ID}`,
    );
  });

  it('sin la zona de la empresa no fija día', () => {
    expect(executionOrderVisitHref(visit(EVENT_ID), '2026-11-18T05:30:00.000Z', null)).toBe(
      `/dashboard/scheduling/agenda?eventId=${EVENT_ID}`,
    );
  });
});
