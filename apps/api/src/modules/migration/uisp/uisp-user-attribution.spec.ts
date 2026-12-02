import { ticketComments } from './uisp-promotion-mapping';
import {
  paymentAttribution,
  referencedUserNumbers,
  ticketAttribution,
  uispUserNumber,
} from './uisp-user-attribution';

/**
 * Atribución por la equivalencia `USUARIO` (spec 2026-11-15 «usuarios» §2.6): el número de
 * UISP se traduce al usuario de iWana; sin equivalencia, el puerto usa a quien importa.
 */
const ANA = '11111111-1111-4111-8111-111111111111';
const LUIS = '22222222-2222-4222-8222-222222222222';
const PEDRO = '33333333-3333-4333-8333-333333333333';
const resolve = (number: string) => ({ '7': ANA, '8': LUIS, '11': PEDRO })[number] ?? null;

describe('uisp-user-attribution', () => {
  it('uispUserNumber acepta enteros positivos (número o texto) y descarta lo demás', () => {
    expect(uispUserNumber(7)).toBe('7');
    expect(uispUserNumber(' 12 ')).toBe('12');
    expect(uispUserNumber(0)).toBeNull();
    expect(uispUserNumber(-3)).toBeNull();
    expect(uispUserNumber(1.5)).toBeNull();
    expect(uispUserNumber('7a')).toBeNull();
    expect(uispUserNumber(null)).toBeNull();
    expect(uispUserNumber(undefined)).toBeNull();
    expect(uispUserNumber({})).toBeNull();
  });

  it('ticket: asignado, autor por comentario y creador = autor del primer comentario', () => {
    const raw = {
      public: true,
      assignedUserId: 8,
      activity: [
        { userId: 7, public: true, comment: { body: 'Abre' }, createdAt: '2023-03-01T00:00:00Z' },
        { userId: 99, public: false, comment: { body: 'Sin enlazar' } },
        { userId: 8, public: true },
        { userId: null, public: true, comment: { body: 'Cliente' } },
      ],
    };
    const result = ticketAttribution(raw, resolve);
    expect(result.assignedUserId).toBe(LUIS);
    expect(result.createdByUserId).toBe(ANA);
    expect(result.comments).toEqual([
      {
        body: 'Abre',
        internal: false,
        createdAt: '2023-03-01T00:00:00.000Z',
        authorKind: 'STAFF',
        authorUserId: ANA,
      },
      {
        body: 'Sin enlazar',
        internal: true,
        createdAt: null,
        authorKind: 'STAFF',
        authorUserId: null,
      },
      {
        body: 'Cliente',
        internal: false,
        createdAt: null,
        authorKind: 'CUSTOMER',
        authorUserId: null,
      },
    ]);
    // Los mismos comentarios, en el mismo orden, que la promoción sin atribución.
    expect(result.comments.map(({ authorUserId: _a, ...comment }) => comment)).toEqual(
      ticketComments(raw),
    );
  });

  it('ticket: el primer comentario sin equivalencia deja el creador a quien importa', () => {
    const raw = {
      activity: [
        { userId: 99, comment: { body: 'Primero' } },
        { userId: 7, comment: { body: 'Segundo' } },
      ],
    };
    const result = ticketAttribution(raw, resolve);
    expect(result.createdByUserId).toBeNull();
    expect(result.assignedUserId).toBeNull();
    expect(result.comments.map((c) => c.authorUserId)).toEqual([null, ANA]);
  });

  describe('creador = primera actividad de comentario, aunque esté vacía (ticket 4555)', () => {
    it('el comentario vacío que abre el ticket atribuye el creador y no se importa', () => {
      const raw = {
        activity: [
          { userId: 7, comment: { body: null, attachments: [] } },
          { userId: 8, comment: { body: 'Primero con texto' } },
        ],
      };
      const result = ticketAttribution(raw, resolve);
      expect(result.createdByUserId).toBe(ANA);
      expect(result.comments.map((c) => [c.body, c.authorUserId])).toEqual([
        ['Primero con texto', LUIS],
      ]);
    });

    it('un vacío del cliente o sin equivalencia deja al importador, no al siguiente autor', () => {
      const texto = { userId: 8, comment: { body: 'Texto' } };
      expect(
        ticketAttribution({ activity: [{ userId: null, comment: { body: null } }, texto] }, resolve)
          .createdByUserId,
      ).toBeNull();
      expect(
        ticketAttribution({ activity: [{ userId: 99, comment: { body: null } }, texto] }, resolve)
          .createdByUserId,
      ).toBeNull();
    });

    it('la actividad sin objeto comment no cuenta y el primero con texto sigue igual', () => {
      const raw = {
        activity: [
          { userId: 8 },
          { userId: 7, comment: { body: 'Abre' } },
          { userId: 8, comment: { body: 'Otro' } },
        ],
      };
      expect(ticketAttribution(raw, resolve).createdByUserId).toBe(ANA);
    });

    it('sin comentarios: null', () => {
      expect(ticketAttribution({ activity: [{ userId: 8 }] }, resolve).createdByUserId).toBeNull();
    });

    it('referencedUserNumbers incluye el número del comentario vacío', () => {
      const raw = { activity: [{ userId: 31, comment: { body: null } }] };
      expect(referencedUserNumbers('TICKET', raw)).toEqual(['31']);
    });
  });

  it('ticket sin comentarios ni asignado: todo a quien importa', () => {
    expect(ticketAttribution({ activity: [] }, resolve)).toEqual({
      assignedUserId: null,
      createdByUserId: null,
      comments: [],
      history: [],
    });
    expect(ticketAttribution(null, resolve).comments).toEqual([]);
  });

  describe('historial del ticket (spec ola B)', () => {
    const at = (day: number) => `2024-01-0${day}T10:00:00-0500`;
    const iso = (day: number) => new Date(at(day)).toISOString();
    const raw = {
      activity: [
        { userId: 7, createdAt: at(1), assignment: { assignedUserId: 11 } },
        { userId: 8, createdAt: at(2), assignment: { assignedUserId: 12 } },
        { userId: 8, createdAt: at(3), statusChange: { status: 3 } },
      ],
    };

    it('resuelve actor y asignados; el 12 sin equivalencia queda en null', () => {
      expect(ticketAttribution(raw, resolve).history).toEqual([
        {
          type: 'ASSIGNED',
          occurredAt: iso(1),
          actorUserId: ANA,
          payload: { assignedUserId: PEDRO },
        },
        {
          type: 'REASSIGNED',
          occurredAt: iso(2),
          actorUserId: LUIS,
          payload: { previousAssignedUserId: PEDRO, assignedUserId: null },
        },
        {
          type: 'CLOSED',
          occurredAt: iso(3),
          actorUserId: LUIS,
          payload: { from: null, to: 'CLOSED' },
        },
      ]);
    });

    it('un comentario del cliente queda CUSTOMER sin autor aunque haya resolver', () => {
      const result = ticketAttribution({ activity: [{ comment: { body: 'Hola' } }] }, resolve);
      expect(result.comments[0]).toMatchObject({ authorKind: 'CUSTOMER', authorUserId: null });
    });

    it('referencedUserNumbers suma actor, asignado y asignado anterior del historial', () => {
      expect(referencedUserNumbers('TICKET', raw).sort()).toEqual(['11', '12', '7', '8']);
    });
  });

  it('pago: registrador por userId', () => {
    expect(paymentAttribution({ userId: 7 }, resolve)).toEqual({ createdBy: ANA });
    expect(paymentAttribution({ userId: 55 }, resolve)).toEqual({ createdBy: null });
    expect(paymentAttribution({}, resolve)).toEqual({ createdBy: null });
  });

  it('referencedUserNumbers: solo los números que atribuyen algo, sin repetir', () => {
    const ticket = {
      assignedUserId: 8,
      activity: [
        { userId: 7, comment: { body: 'a' } },
        { userId: 7, comment: { body: 'b' } },
        // Actividad sin comentario: no se importa, no cuenta.
        { userId: 31 },
        { userId: 'x', comment: { body: 'c' } },
      ],
    };
    expect(referencedUserNumbers('TICKET', ticket).sort()).toEqual(['7', '8']);
    expect(referencedUserNumbers('PAGO', { userId: 4 })).toEqual(['4']);
    expect(referencedUserNumbers('PAGO', { userId: null })).toEqual([]);
    expect(referencedUserNumbers('CONTRATO', { userId: 4 })).toEqual([]);
  });
});
