import { SlaService } from './sla.service';
import { SlaBreachStatus, TicketStatus } from '@iwana/shared';

describe('SlaService', () => {
  let service: SlaService;

  beforeEach(() => {
    service = new SlaService(null as any, {} as never);
  });

  describe('deriveBreachStatus', () => {
    it('debe priorizar RESOLUTION_BREACHED sobre FIRST_RESPONSE_BREACHED cuando ambos están violados', () => {
      // Arrange: ticket cerrado con ambas SLA violadas
      const createdAt = new Date('2025-01-10T10:00:00Z');
      const slaFirstResponseAt = new Date('2025-01-10T12:00:00Z'); // 2 horas después
      const slaResolveByAt = new Date('2025-01-11T10:00:00Z'); // 1 día después
      const firstRespondedAt = new Date('2025-01-10T14:00:00Z'); // 4 horas después — violación
      const resolvedAt = new Date('2025-01-12T10:00:00Z'); // 2 días después — violación

      const ticket = {
        createdAt,
        status: TicketStatus.RESOLVED,
        slaFirstResponseAt,
        slaResolveByAt,
        firstRespondedAt,
        resolvedAt,
      };

      // Act
      const result = service.deriveBreachStatus(ticket);

      // Assert: debe retornar RESOLUTION_BREACHED, no FIRST_RESPONSE_BREACHED
      expect(result).toBe(SlaBreachStatus.RESOLUTION_BREACHED);
    });

    it('debe retornar FIRST_RESPONSE_BREACHED cuando solo la primera respuesta está violada', () => {
      // Arrange: ticket cerrado con solo primera respuesta violada
      const createdAt = new Date('2025-01-10T10:00:00Z');
      const slaFirstResponseAt = new Date('2025-01-10T12:00:00Z');
      const slaResolveByAt = new Date('2025-01-11T10:00:00Z');
      const firstRespondedAt = new Date('2025-01-10T14:00:00Z'); // violación
      const resolvedAt = new Date('2025-01-11T09:00:00Z'); // OK

      const ticket = {
        createdAt,
        status: TicketStatus.RESOLVED,
        slaFirstResponseAt,
        slaResolveByAt,
        firstRespondedAt,
        resolvedAt,
      };

      // Act
      const result = service.deriveBreachStatus(ticket);

      // Assert
      expect(result).toBe(SlaBreachStatus.FIRST_RESPONSE_BREACHED);
    });

    it('debe retornar RESOLUTION_BREACHED cuando solo la resolución está violada', () => {
      // Arrange: ticket cerrado con solo resolución violada
      const createdAt = new Date('2025-01-10T10:00:00Z');
      const slaFirstResponseAt = new Date('2025-01-10T12:00:00Z');
      const slaResolveByAt = new Date('2025-01-11T10:00:00Z');
      const firstRespondedAt = new Date('2025-01-10T11:00:00Z'); // OK
      const resolvedAt = new Date('2025-01-12T10:00:00Z'); // violación

      const ticket = {
        createdAt,
        status: TicketStatus.RESOLVED,
        slaFirstResponseAt,
        slaResolveByAt,
        firstRespondedAt,
        resolvedAt,
      };

      // Act
      const result = service.deriveBreachStatus(ticket);

      // Assert
      expect(result).toBe(SlaBreachStatus.RESOLUTION_BREACHED);
    });

    it('debe retornar OK cuando ninguna SLA está violada', () => {
      // Arrange: ticket cerrado con ambas SLA cumplidas
      const createdAt = new Date('2025-01-10T10:00:00Z');
      const slaFirstResponseAt = new Date('2025-01-10T12:00:00Z');
      const slaResolveByAt = new Date('2025-01-11T10:00:00Z');
      const firstRespondedAt = new Date('2025-01-10T11:00:00Z'); // OK
      const resolvedAt = new Date('2025-01-11T09:00:00Z'); // OK

      const ticket = {
        createdAt,
        status: TicketStatus.RESOLVED,
        slaFirstResponseAt,
        slaResolveByAt,
        firstRespondedAt,
        resolvedAt,
      };

      // Act
      const result = service.deriveBreachStatus(ticket);

      // Assert
      expect(result).toBe(SlaBreachStatus.OK);
    });
  });
  describe('deriveBreachStatus — PQR (spec 2026-11-29 §3.2.4)', () => {
    afterEach(() => jest.useRealTimers());

    it('mide el riesgo de la PQR desde la fecha de presentación', () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-12-10T12:00:00Z'));
      const status = service.deriveBreachStatus({
        createdAt: new Date('2026-12-09T12:00:00Z'), // registrada ayer
        pqrReceivedAt: new Date('2026-11-20T12:00:00Z'), // presentada antes
        slaResolveByAt: new Date('2026-12-12T04:59:59.999Z'),
        slaFirstResponseAt: null,
        firstRespondedAt: null,
        resolvedAt: null,
        status: TicketStatus.IN_PROGRESS,
      });
      expect(status).toBe(SlaBreachStatus.AT_RISK);
    });
  });

  describe('deriveBreachStatus — caso reabierto (resolvedAt conservado)', () => {
    beforeEach(() => jest.useFakeTimers().setSystemTime(new Date('2026-12-10T12:00:00Z')));
    afterEach(() => jest.useRealTimers());

    const reopened = (slaResolveByAt: string, status = TicketStatus.IN_PROGRESS) => ({
      createdAt: new Date('2026-12-09T12:00:00Z'),
      status,
      slaFirstResponseAt: new Date('2026-12-09T14:00:00Z'),
      firstRespondedAt: new Date('2026-12-09T13:00:00Z'),
      slaResolveByAt: new Date(slaResolveByAt),
      resolvedAt: new Date('2026-12-09T15:00:00Z'),
    });

    it.each([
      ['vencido', '2026-12-10T11:00:00Z', SlaBreachStatus.RESOLUTION_BREACHED],
      ['en riesgo', '2026-12-10T13:00:00Z', SlaBreachStatus.AT_RISK],
      ['con plazo holgado', '2026-12-20T12:00:00Z', SlaBreachStatus.OK],
    ])('activo %s: ignora la resolución anterior', (_name, deadline, expected) => {
      expect(service.deriveBreachStatus(reopened(deadline))).toBe(expected);
    });

    it('un terminal se sigue midiendo con su resolvedAt', () => {
      expect(
        service.deriveBreachStatus(reopened('2026-12-10T11:00:00Z', TicketStatus.RESOLVED)),
      ).toBe(SlaBreachStatus.OK);
    });
  });

  describe('calculatePqrDeadline con calendario de la empresa (spec §3.7)', () => {
    // Fechas contadas a mano; el 8-dic-2026, el 6-ene-2027 (Reyes, lunes 11) y el 13 y 20 de julio son festivos.
    const cases: Array<[string, string, boolean, string]> = [
      [
        'lunes, sin sábado; salta el festivo del 8-dic',
        '2026-11-30T15:00:00Z',
        false,
        '2026-12-23T04:59:59.999Z',
      ],
      ['lunes, con sábado hábil', '2026-11-30T15:00:00Z', true, '2026-12-19T04:59:59.999Z'],
      [
        'viernes 23:30 en Bogotá, sin sábado',
        '2026-11-28T04:30:00Z',
        false,
        '2026-12-22T04:59:59.999Z',
      ],
      [
        'presentada en sábado, sin sábado hábil',
        '2026-11-28T15:00:00Z',
        false,
        '2026-12-22T04:59:59.999Z',
      ],
      [
        'presentada en sábado, con sábado hábil: cuenta desde el lunes',
        '2026-11-28T15:00:00Z',
        true,
        '2026-12-18T04:59:59.999Z',
      ],
      ['presentada antes de festivo', '2026-12-07T15:00:00Z', false, '2026-12-31T04:59:59.999Z'],
      [
        'cruza el año y el festivo de Reyes',
        '2026-12-24T15:00:00Z',
        false,
        '2027-01-20T04:59:59.999Z',
      ],
      [
        'salta los festivos del 13 y el 20 de julio',
        '2026-07-01T15:00:00Z',
        false,
        '2026-07-25T04:59:59.999Z',
      ],
      // Semana Santa temprana (spec §3.7, punto 5): 20, 21 y 24 de marzo de 2008 son festivos.
      [
        'Semana Santa temprana de 2008, sin sábado',
        '2008-03-17T15:00:00Z',
        false,
        '2008-04-11T04:59:59.999Z',
      ],
      [
        'Semana Santa temprana de 2008, con sábado hábil',
        '2008-03-17T15:00:00Z',
        true,
        '2008-04-08T04:59:59.999Z',
      ],
      // Semana Santa de 2027: 22 (San José), 25 y 26 de marzo son festivos.
      [
        'cruza la Semana Santa de 2027, sin sábado',
        '2027-03-15T15:00:00Z',
        false,
        '2027-04-09T04:59:59.999Z',
      ],
      [
        'cruza la Semana Santa de 2027, con sábado hábil',
        '2027-03-15T15:00:00Z',
        true,
        '2027-04-06T04:59:59.999Z',
      ],
    ];
    it.each(cases)('%s', (_name, receivedAt, saturdayIsBusinessDay, expected) => {
      expect(
        service.calculatePqrDeadline(new Date(receivedAt), { saturdayIsBusinessDay }).toISOString(),
      ).toBe(expected);
    });
  });
});
