import { TaskTimelineEventType } from '@iwana/shared';
import { buildTaskHistory } from './task-history';

const event = (id: string, eventType: TaskTimelineEventType, occurredAt: string, payload = {}) =>
  ({ id, eventType, occurredAt, payload }) as never;

describe('buildTaskHistory', () => {
  it('une la reasignación por fecha y responsable, y ordena de lo reciente a lo antiguo', () => {
    const entries = buildTaskHistory(
      [
        event('e1', TaskTimelineEventType.CREATED, '2026-12-28T10:00:00.000Z'),
        event('e2', TaskTimelineEventType.REASSIGNED, '2026-12-29T10:00:00.000Z', {
          newResponsibleRefId: 'u2',
        }),
        event('e3', TaskTimelineEventType.STATUS_CHANGED, '2026-12-30T10:00:00.000Z', {
          to: 'IN_PROGRESS',
        }),
      ],
      [
        {
          id: 'h1',
          newResponsibleRefId: 'u2',
          reason: 'Cambio de turno',
          createdAt: '2026-12-29T10:00:00.400Z',
        },
      ] as never,
    );

    expect(entries.map((entry) => [entry.title, entry.reason])).toEqual([
      ['Cambio de estado: En progreso', null],
      ['Reasignada', 'Cambio de turno'],
      ['Creada', null],
    ]);
  });

  it('no pinta un estado que no conoce y conserva la reasignación sin evento', () => {
    const entries = buildTaskHistory(
      [event('e1', TaskTimelineEventType.STATUS_CHANGED, '2026-12-30T10:00:00.000Z', { to: 'X' })],
      [
        {
          id: 'h1',
          newResponsibleRefId: 'u2',
          reason: null,
          createdAt: '2026-12-29T10:00:00.000Z',
        },
      ] as never,
    );

    expect(entries.map((entry) => entry.title)).toEqual(['Cambio de estado', 'Reasignada']);
  });

  it('pone autor y responsables anterior y nuevo; sin nombre, el texto de la spec', () => {
    const [entry] = buildTaskHistory(
      [
        {
          ...(event('e1', TaskTimelineEventType.REASSIGNED, '2026-12-29T10:00:00.000Z', {
            newResponsibleRefId: 'u2',
          }) as object),
          actorLabel: 'Ana Gil',
        } as never,
      ],
      [
        {
          id: 'h1',
          newResponsibleRefId: 'u2',
          reason: null,
          createdAt: '2026-12-29T10:00:00.000Z',
          previousResponsibleLabel: null,
          newResponsibleLabel: 'Laura Ruiz',
        },
      ] as never,
    );

    expect(entry).toMatchObject({
      actor: 'Ana Gil',
      responsibles: { previous: 'Responsable asignado', next: 'Laura Ruiz' },
    });
  });

  it('el motivo sale solo del evento de bloqueo', () => {
    const entries = buildTaskHistory(
      [
        event('e1', TaskTimelineEventType.BLOCKED, '2026-12-30T10:00:00.000Z', {
          to: 'BLOCKED',
          notes: 'Falta material',
        }),
        event('e2', TaskTimelineEventType.STATUS_CHANGED, '2026-12-29T10:00:00.000Z', {
          notes: 'x',
        }),
      ],
      [],
    );

    expect(entries.map((entry) => [entry.blockReason, entry.actor])).toEqual([
      ['Falta material', null],
      [null, null],
    ]);
  });
});
