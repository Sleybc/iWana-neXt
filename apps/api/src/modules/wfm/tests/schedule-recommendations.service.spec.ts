import { BadRequestException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { TenantContext, runInTenantSchema } from '@iwana/db';
import { ScheduleEventStatus, TechnicianAvailabilityType, WfmWorkType } from '@iwana/shared';
import { RecommendVisitRequestSchema } from '../dto/recommend-visit-request.dto';
import { ScheduleRecommendationRequestSchema } from '../dto/schedule-recommendation.dto';
import {
  getLocalDateString,
  isScheduleRangeWithinOperatingWindow,
} from '../services/installation-schedule-window';
import { WfmTenantSettingsReadPort } from '../ports/wfm-tenant-settings-read.port';
import { OperatingWindowResolverService } from '../services/operating-window-resolver.service';
import { ScheduleRecommendationsService } from '../services/schedule-recommendations.service';

jest.mock('@iwana/db', () => ({
  TenantContext: {
    getOrThrow: jest.fn().mockReturnValue({
      tenantId: 'tenant-001',
      schemaName: 'tenant_001',
    }),
  },
  runInTenantSchema: jest.fn(),
  ScheduleEvent: class {},
  TechnicianAvailability: class {},
}));

function buildQueryBuilder<T>(result: T[]) {
  return {
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    getMany: jest.fn().mockResolvedValue(result),
  };
}

describe('ScheduleRecommendationsService', () => {
  let service: ScheduleRecommendationsService;
  let mockRunInTenantSchema: jest.MockedFunction<typeof runInTenantSchema>;
  let tenantSettingsReadPort: { getTimezone: jest.Mock };
  let operatingWindowResolver: { resolveWithManager: jest.Mock };

  const baseInput = {
    workType: WfmWorkType.INSTALLATION,
    durationMinutes: 60,
    windowStartAt: '2026-06-01T09:00:00.000Z',
    windowEndAt: '2026-06-01T12:00:00.000Z',
    candidateUserIds: [
      '11111111-1111-4111-8111-111111111111',
      '22222222-2222-4222-8222-222222222222',
    ],
    municipality: 'Soacha',
    sector: 'Vereda Primavera',
    latitude: 4.583,
    longitude: -74.216,
    maxResults: 4,
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockRunInTenantSchema = runInTenantSchema as jest.MockedFunction<typeof runInTenantSchema>;
    tenantSettingsReadPort = {
      getTimezone: jest.fn().mockResolvedValue('America/Bogota'),
    };
    operatingWindowResolver = {
      resolveWithManager: jest.fn().mockResolvedValue({
        status: 'OPEN',
        source: 'COMPANY_HOURS',
        startTime: '00:00',
        endTime: '23:59',
        reason: null,
      }),
    };
    service = new ScheduleRecommendationsService(
      {} as DataSource,
      tenantSettingsReadPort as unknown as WfmTenantSettingsReadPort,
      operatingWindowResolver as unknown as OperatingWindowResolverService,
    );
  });

  it('prioriza franjas de tecnicos con ruta territorial cercana', async () => {
    const nearbyEvent = {
      id: 'evt-near',
      assignedUserId: '11111111-1111-4111-8111-111111111111',
      status: ScheduleEventStatus.SCHEDULED,
      scheduledStartAt: new Date('2026-06-01T08:00:00.000Z'),
      scheduledEndAt: new Date('2026-06-01T09:00:00.000Z'),
      municipality: 'Soacha',
      sector: 'Vereda Primavera',
      latitude: '4.5829000',
      longitude: '-74.2161000',
    };
    const eventsQb = buildQueryBuilder([nearbyEvent]);
    const availabilityQb = buildQueryBuilder([]);

    mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) =>
      fn({
        manager: {
          createQueryBuilder: jest
            .fn()
            .mockReturnValueOnce(eventsQb)
            .mockReturnValueOnce(availabilityQb),
        },
      } as any),
    );

    const result = await service.recommend(baseInput);

    expect(TenantContext.getOrThrow).toHaveBeenCalled();
    expect(result[0]).toEqual(
      expect.objectContaining({
        technicianId: '11111111-1111-4111-8111-111111111111',
        scheduledStartAt: '2026-06-01T09:00:00.000Z',
        nearestEventId: 'evt-near',
      }),
    );
    expect(result[0]?.labels).toEqual(
      expect.arrayContaining([
        'Recomendado',
        'Mismo sector/vereda',
        'Mismo municipio',
        'Ruta compacta',
      ]),
    );
    expect(result[0]?.scoreBreakdown.sector).toBe(20);
  });

  it('descarta franjas bloqueadas por disponibilidad del tecnico', async () => {
    const blockedAvailability = {
      userId: '11111111-1111-4111-8111-111111111111',
      type: TechnicianAvailabilityType.BLOCKED,
      startsAt: new Date('2026-06-01T09:00:00.000Z'),
      endsAt: new Date('2026-06-01T12:00:00.000Z'),
    };
    const eventsQb = buildQueryBuilder([]);
    const availabilityQb = buildQueryBuilder([blockedAvailability]);

    mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) =>
      fn({
        manager: {
          createQueryBuilder: jest
            .fn()
            .mockReturnValueOnce(eventsQb)
            .mockReturnValueOnce(availabilityQb),
        },
      } as any),
    );

    const result = await service.recommend({
      ...baseInput,
      candidateUserIds: ['11111111-1111-4111-8111-111111111111'],
      windowStartAt: '2026-06-01T09:00:00.000Z',
      windowEndAt: '2026-06-01T10:00:00.000Z',
    });

    expect(result).toEqual([]);
  });

  it('rechaza ventanas demasiado amplias', async () => {
    await expect(
      service.recommend({
        ...baseInput,
        windowStartAt: '2026-06-01T00:00:00.000Z',
        windowEndAt: '2026-06-20T00:00:00.000Z',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('omite franjas cuando la ventana efectiva del tecnico esta cerrada', async () => {
    const eventsQb = buildQueryBuilder([]);
    const availabilityQb = buildQueryBuilder([]);

    operatingWindowResolver.resolveWithManager.mockResolvedValueOnce({
      status: 'CLOSED',
      source: 'HOLIDAY_BLACKOUT',
      startTime: null,
      endTime: null,
      reason: 'Festivo nacional',
    });

    mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) =>
      fn({
        manager: {
          createQueryBuilder: jest
            .fn()
            .mockReturnValueOnce(eventsQb)
            .mockReturnValueOnce(availabilityQb),
        },
      } as any),
    );

    const result = await service.recommend({
      ...baseInput,
      candidateUserIds: ['11111111-1111-4111-8111-111111111111'],
    });

    expect(result).toEqual([]);
  });

  it('explica cuando todas las fechas carecen de horario operativo configurado', async () => {
    const eventsQb = buildQueryBuilder([]);
    const availabilityQb = buildQueryBuilder([]);

    operatingWindowResolver.resolveWithManager.mockResolvedValue({
      status: 'CLOSED',
      source: 'MISSING_CONFIGURATION',
      startTime: null,
      endTime: null,
      reason: 'No existe una configuracion de horario operativo para la fecha consultada.',
    });

    mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) =>
      fn({
        manager: {
          createQueryBuilder: jest
            .fn()
            .mockReturnValueOnce(eventsQb)
            .mockReturnValueOnce(availabilityQb),
        },
      } as any),
    );

    await expect(
      service.recommend({
        ...baseInput,
        candidateUserIds: ['11111111-1111-4111-8111-111111111111'],
      }),
    ).rejects.toThrow(
      'No existe una configuracion de horario operativo para las fechas evaluadas.',
    );
  });

  it('conserva el resultado vacio cuando el horizonte combina falta de horario y un cierre valido', async () => {
    const eventsQb = buildQueryBuilder([]);
    const availabilityQb = buildQueryBuilder([]);

    operatingWindowResolver.resolveWithManager.mockImplementation(
      async (_manager: unknown, input: { dateLocal: string }) =>
        input.dateLocal === '2026-06-01'
          ? {
              status: 'CLOSED',
              source: 'MISSING_CONFIGURATION',
              startTime: null,
              endTime: null,
              reason: 'No existe una configuracion de horario operativo para la fecha consultada.',
            }
          : {
              status: 'CLOSED',
              source: 'HOLIDAY_BLACKOUT',
              startTime: null,
              endTime: null,
              reason: 'Cierre operativo',
            },
    );

    mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) =>
      fn({
        manager: {
          createQueryBuilder: jest
            .fn()
            .mockReturnValueOnce(eventsQb)
            .mockReturnValueOnce(availabilityQb),
        },
      } as any),
    );

    const result = await service.recommend({
      ...baseInput,
      candidateUserIds: ['11111111-1111-4111-8111-111111111111'],
      windowStartAt: '2026-06-01T12:00:00.000Z',
      windowEndAt: '2026-06-03T00:00:00.000Z',
    });

    expect(result).toEqual([]);
    expect(operatingWindowResolver.resolveWithManager).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ dateLocal: '2026-06-01' }),
    );
    expect(operatingWindowResolver.resolveWithManager).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ dateLocal: '2026-06-02' }),
    );
  });
  describe('rendimiento del recorrido de franjas', () => {
    function mockEmptyTenantQueries() {
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, fn) =>
        fn({
          manager: {
            createQueryBuilder: jest.fn().mockImplementation(() => buildQueryBuilder([])),
          },
        } as any),
      );
    }

    afterEach(() => jest.restoreAllMocks());

    it('no construye formateadores Intl por franja al recomendar 14 dias', async () => {
      mockEmptyTenantQueries();
      // Zona que ningun otro caso usa: la cache del modulo compartido parte vacia.
      tenantSettingsReadPort.getTimezone.mockResolvedValue('Pacific/Auckland');
      const spy = jest.spyOn(Intl, 'DateTimeFormat');

      await service.recommend({
        ...baseInput,
        candidateUserIds: ['11111111-1111-4111-8111-111111111111'],
        windowStartAt: '2026-06-01T00:00:00.000Z',
        windowEndAt: '2026-06-15T00:00:00.000Z',
        durationMinutes: 15,
      });

      expect(operatingWindowResolver.resolveWithManager.mock.calls.length).toBeGreaterThan(10);
      expect(spy.mock.calls.length).toBeLessThanOrEqual(1);

      // Control: el espia si observa una construccion cuando la zona es nueva.
      spy.mockClear();
      getLocalDateString(new Date('2026-06-01T00:00:00.000Z'), 'Asia/Tokyo');
      getLocalDateString(new Date('2026-06-02T00:00:00.000Z'), 'Asia/Tokyo');
      expect(spy.mock.calls.length).toBe(1);
    });

    it('cede el event loop entre candidatos fuera de instalacion', async () => {
      mockEmptyTenantQueries();
      const candidates = 30;
      const ids = Array.from(
        { length: candidates },
        (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
      );
      let turns = 0;
      let running = true;
      const tick = () => {
        if (!running) return;
        turns += 1;
        setImmediate(tick);
      };
      setImmediate(tick);

      await service.recommend({
        ...baseInput,
        workType: WfmWorkType.MAINTENANCE,
        candidateUserIds: ids,
        windowStartAt: '2026-06-01T00:00:00.000Z',
        windowEndAt: '2026-06-15T00:00:00.000Z',
        durationMinutes: 15,
      });
      running = false;

      expect(turns).toBeGreaterThanOrEqual(candidates - 1);
    });

    it('calcula el territorio y la carga una vez por tecnico, no por franja', async () => {
      const K = 20;
      const events = Array.from({ length: K }, (_, i) => ({
        id: `evt-${i}`,
        assignedUserId: '11111111-1111-4111-8111-111111111111',
        status: ScheduleEventStatus.SCHEDULED,
        scheduledStartAt: new Date(Date.UTC(2026, 5, 1, 8 + (i % 8), 0)),
        scheduledEndAt: new Date(Date.UTC(2026, 5, 1, 9 + (i % 8), 0)),
        municipality: 'Otro municipio',
        sector: 'Otro sector',
        latitude: null,
        longitude: null,
      }));
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, fn) =>
        fn({
          manager: {
            createQueryBuilder: jest
              .fn()
              .mockReturnValueOnce(buildQueryBuilder(events))
              .mockReturnValueOnce(buildQueryBuilder([])),
          },
        } as any),
      );
      const spy = jest.spyOn(String.prototype, 'normalize');

      const result = await service.recommend({
        ...baseInput,
        workType: WfmWorkType.SUPPORT,
        candidateUserIds: ['11111111-1111-4111-8111-111111111111'],
        windowStartAt: '2026-06-01T00:00:00.000Z',
        windowEndAt: '2026-06-15T00:00:00.000Z',
        durationMinutes: 15,
        maxResults: 20,
      });
      const calls = spy.mock.calls.length;
      spy.mockRestore();

      // Dos textos por evento, una vez; el objetivo aporta un par. No crece con las ~1300 franjas.
      expect(calls).toBeLessThanOrEqual(2 * K + 4);
      expect(result[0]).toEqual(expect.objectContaining({ totalScheduledMinutes: K * 60 }));
      expect(result[0]?.scoreBreakdown).toEqual(
        expect.objectContaining({ municipality: 0, sector: 0 }),
      );
    });

    it('detecta el mismo municipio y sector ignorando tildes y mayusculas', async () => {
      const event = {
        id: 'evt-1',
        assignedUserId: '11111111-1111-4111-8111-111111111111',
        status: ScheduleEventStatus.SCHEDULED,
        scheduledStartAt: new Date('2026-06-01T07:00:00.000Z'),
        scheduledEndAt: new Date('2026-06-01T08:30:00.000Z'),
        municipality: 'SOACHÁ',
        sector: 'vereda primavera',
        latitude: null,
        longitude: null,
      };
      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) =>
        fn({
          manager: {
            createQueryBuilder: jest
              .fn()
              .mockReturnValueOnce(buildQueryBuilder([event]))
              .mockReturnValueOnce(buildQueryBuilder([])),
          },
        } as any),
      );

      const result = await service.recommend({
        ...baseInput,
        candidateUserIds: ['11111111-1111-4111-8111-111111111111'],
      });

      expect(result[0]).toEqual(expect.objectContaining({ totalScheduledMinutes: 90 }));
      expect(result[0]?.scoreBreakdown).toEqual(
        expect.objectContaining({ municipality: 25, sector: 20 }),
      );
      expect(result[0]?.labels).toEqual(
        expect.arrayContaining(['Mismo sector/vereda', 'Mismo municipio']),
      );
    });

    it('trata igual una persona repetida 100 veces, con cajas mezcladas, que la lista sin repetir', async () => {
      const personId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
      const input = {
        ...baseInput,
        windowStartAt: '2026-06-01T09:00:00.000Z',
        windowEndAt: '2026-06-04T09:00:00.000Z',
        maxResults: 20,
      };

      mockEmptyTenantQueries();
      const expected = await service.recommend({ ...input, candidateUserIds: [personId] });
      const daysResolved = operatingWindowResolver.resolveWithManager.mock.calls.length;
      expect(daysResolved).toBeGreaterThan(1);

      operatingWindowResolver.resolveWithManager.mockClear();
      const repeated = Array.from({ length: 100 }, (_, i) =>
        i % 2 === 0 ? personId : personId.toUpperCase(),
      );
      const result = await service.recommend({ ...input, candidateUserIds: repeated });

      expect(result).toEqual(expected);
      expect(operatingWindowResolver.resolveWithManager).toHaveBeenCalledTimes(daysResolved);
    });
  });

  describe('candidateUserIds en la frontera Zod', () => {
    const a = '11111111-1111-4111-8111-111111111111';
    const b = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    const common = {
      workType: WfmWorkType.INSTALLATION,
      durationMinutes: 60,
      windowStartAt: '2026-06-01T09:00:00.000Z',
      windowEndAt: '2026-06-01T12:00:00.000Z',
    };
    const schemas = [
      ['ScheduleRecommendationRequestSchema', ScheduleRecommendationRequestSchema],
      ['RecommendVisitRequestSchema', RecommendVisitRequestSchema],
    ] as const;

    it.each(schemas)('%s quita repetidos, pasa a minusculas y conserva el orden', (_n, schema) => {
      const parsed = schema.parse({
        ...common,
        candidateUserIds: [b.toUpperCase(), a, b, ...Array.from({ length: 97 }, () => a)],
      });

      expect(parsed.candidateUserIds).toEqual([b, a]);
    });

    it.each(schemas)('%s aplica min 1 y max 100 antes de quitar repetidos', (_n, schema) => {
      expect(schema.safeParse({ ...common, candidateUserIds: [] }).success).toBe(false);
      expect(
        schema.safeParse({ ...common, candidateUserIds: Array.from({ length: 101 }, () => a) })
          .success,
      ).toBe(false);
      expect(
        schema.safeParse({ ...common, candidateUserIds: Array.from({ length: 100 }, () => a) })
          .success,
      ).toBe(true);
      expect(schema.safeParse({ ...common, candidateUserIds: ['no-es-guid'] }).success).toBe(false);
    });
  });

  describe('installation-schedule-window equivalencia', () => {
    const iso = (value: string) => new Date(value);

    it.each([
      ['2026-06-01T04:59:59.000Z', 'America/Bogota', '2026-05-31'],
      ['2026-06-01T05:00:00.000Z', 'America/Bogota', '2026-06-01'],
      ['2026-12-31T23:30:00.000Z', 'Pacific/Auckland', '2027-01-01'],
      ['2026-03-08T06:59:00.000Z', 'America/New_York', '2026-03-08'],
      ['2026-11-01T06:30:00.000Z', 'America/New_York', '2026-11-01'],
    ])('getLocalDateString %s en %s', (instant, zone, expected) => {
      expect(getLocalDateString(iso(instant), zone)).toBe(expected);
    });

    it('getLocalDateString devuelve null con fecha invalida y lanza con zona invalida', () => {
      expect(getLocalDateString(new Date('x'), 'America/Bogota')).toBeNull();
      expect(getLocalDateString(new Date('x'), 'No/Existe')).toBeNull();
      expect(() => getLocalDateString(iso('2026-06-01T00:00:00.000Z'), 'No/Existe')).toThrow(
        RangeError,
      );
    });

    const open = { startTime: '07:00', endTime: '18:00' };
    const allDay = { startTime: '00:00', endTime: '23:59' };

    it.each([
      [
        'dentro de la ventana',
        '2026-06-01T12:00:00Z',
        '2026-06-01T13:00:00Z',
        'America/Bogota',
        open,
        true,
      ],
      [
        'limites exactos',
        '2026-06-01T12:00:00Z',
        '2026-06-01T23:00:00Z',
        'America/Bogota',
        open,
        true,
      ],
      [
        'termina un minuto tarde',
        '2026-06-01T12:00:00Z',
        '2026-06-01T23:01:00Z',
        'America/Bogota',
        open,
        false,
      ],
      [
        'empieza antes de abrir',
        '2026-06-01T11:59:00Z',
        '2026-06-01T13:00:00Z',
        'America/Bogota',
        open,
        false,
      ],
      [
        'cruza la medianoche local',
        '2026-06-01T04:30:00Z',
        '2026-06-01T05:30:00Z',
        'America/Bogota',
        allDay,
        false,
      ],
      [
        'termina justo a medianoche',
        '2026-06-01T04:00:00Z',
        '2026-06-01T05:00:00Z',
        'America/Bogota',
        allDay,
        false,
      ],
      [
        'cambio de horario hacia adelante',
        '2026-03-08T06:30:00Z',
        '2026-03-08T07:30:00Z',
        'America/New_York',
        allDay,
        true,
      ],
      [
        'adelante supera ventana 03:00',
        '2026-03-08T06:30:00Z',
        '2026-03-08T07:30:00Z',
        'America/New_York',
        { startTime: '00:00', endTime: '03:00' },
        false,
      ],
      [
        'cambio de horario hacia atras',
        '2026-11-01T05:30:00Z',
        '2026-11-01T06:30:00Z',
        'America/New_York',
        { startTime: '01:00', endTime: '02:00' },
        true,
      ],
      [
        'hora de ventana invalida',
        '2026-06-01T12:00:00Z',
        '2026-06-01T13:00:00Z',
        'America/Bogota',
        { startTime: 'xx', endTime: '18:00' },
        false,
      ],
      ['fecha de inicio invalida', 'x', '2026-06-01T13:00:00Z', 'America/Bogota', open, false],
      ['fecha de fin invalida', '2026-06-01T12:00:00Z', 'x', 'America/Bogota', open, false],
    ])('isScheduleRangeWithinOperatingWindow: %s', (_n, start, end, zone, window, expected) => {
      expect(isScheduleRangeWithinOperatingWindow(iso(start), iso(end), zone, window)).toBe(
        expected,
      );
    });

    it('isScheduleRangeWithinOperatingWindow lanza RangeError con zona invalida', () => {
      expect(() =>
        isScheduleRangeWithinOperatingWindow(
          iso('2026-06-01T12:00:00Z'),
          iso('2026-06-01T13:00:00Z'),
          'No/Existe',
          open,
        ),
      ).toThrow(RangeError);
    });
  });
});
