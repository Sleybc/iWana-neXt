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

  it('cuenta como activa la heredada Reagendada y no las visitas cerradas (N4)', async () => {
    const eventsQb = buildQueryBuilder([]);
    mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) =>
      fn({
        manager: {
          createQueryBuilder: jest
            .fn()
            .mockReturnValueOnce(eventsQb)
            .mockReturnValueOnce(buildQueryBuilder([])),
        },
      } as any),
    );

    await service.recommend(baseInput);

    const statusCall = eventsQb.andWhere.mock.calls.find((call) =>
      String(call[0]).includes(':...statuses'),
    );
    const statuses = (statusCall?.[1] as { statuses: ScheduleEventStatus[] }).statuses;
    expect(statuses).toEqual(
      expect.arrayContaining([
        ScheduleEventStatus.DRAFT,
        ScheduleEventStatus.SCHEDULED,
        ScheduleEventStatus.RESCHEDULED,
        ScheduleEventStatus.EN_ROUTE,
        ScheduleEventStatus.IN_PROGRESS,
      ]),
    );
    for (const closed of [
      ScheduleEventStatus.COMPLETED,
      ScheduleEventStatus.CANCELLED,
      ScheduleEventStatus.NO_SHOW,
      ScheduleEventStatus.EXPIRED,
    ]) {
      expect(statuses).not.toContain(closed);
    }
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

  describe('coste por peticion', () => {
    const person = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
    const fourDays = {
      ...baseInput,
      organizationSiteId: '99999999-9999-4999-8999-999999999999',
      windowStartAt: '2026-06-01T05:00:00.000Z',
      windowEndAt: '2026-06-05T05:00:00.000Z',
      maxResults: 20,
    };
    const at = (value: string) => new Date(`2026-06-${value}:00.000Z`);
    const busy = (index: number, id: string, start: string, end: string, extra = {}) => ({
      id,
      assignedUserId: person(index),
      scheduledStartAt: at(start),
      scheduledEndAt: at(end),
      municipality: null,
      sector: null,
      latitude: null,
      longitude: null,
      ...extra,
    });
    const agenda = (
      index: number,
      type: TechnicianAvailabilityType,
      start: string,
      end: string,
    ) => ({ userId: person(index), type, startsAt: at(start), endsAt: at(end) });

    /** Una linea por resultado: persona, inicio, puntaje, distancia, evento, carga y etiquetas. */
    const recommend = async (candidates: number[], maxResults?: number) =>
      (
        await service.recommend({
          ...fourDays,
          candidateUserIds: candidates.map(person),
          maxResults,
        })
      ).map((item) =>
        [
          Number(item.technicianId.slice(-2)),
          item.scheduledStartAt.slice(8, 16),
          item.score,
          item.distanceKm,
          item.nearestEventId,
          item.totalScheduledMinutes,
          item.labels.join('|'),
        ]
          .map(String)
          .join(' '),
      );

    /** Transaccion simulada: `open` es cierto solo mientras corre la funcion recibida. */
    function mockTransaction(events: unknown[] = [], availability: unknown[] = []) {
      const transaction = { open: false };
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, fn) => {
        transaction.open = true;
        try {
          return await fn({
            manager: {
              createQueryBuilder: jest
                .fn()
                .mockReturnValueOnce(buildQueryBuilder(events))
                .mockReturnValueOnce(buildQueryBuilder(availability)),
            },
          } as any);
        } finally {
          transaction.open = false;
        }
      });
      return transaction;
    }

    it.each([1, 100])(
      'resuelve el horario una vez por fecha y sede, en serie, con %i personas',
      async (people) => {
        const transaction = mockTransaction();
        const calls: string[] = [];
        let inFlight = 0;
        let overlapped = 0;
        let outsideTransaction = 0;
        operatingWindowResolver.resolveWithManager.mockImplementation(
          async (
            _manager: unknown,
            request: { tenantId: string; organizationSiteId: string; dateLocal: string },
          ) => {
            calls.push(`${request.tenantId} ${request.organizationSiteId} ${request.dateLocal}`);
            if (inFlight > 0) overlapped += 1;
            if (!transaction.open) outsideTransaction += 1;
            inFlight += 1;
            await Promise.resolve();
            inFlight -= 1;
            return { status: 'OPEN', source: 'SITE_HOURS', startTime: '07:00', endTime: '18:00' };
          },
        );

        await service.recommend({
          ...fourDays,
          candidateUserIds: Array.from({ length: people }, (_, i) => person(i)),
        });

        expect(calls.length).toBe(4);
        expect(calls).toEqual(
          ['2026-06-01', '2026-06-02', '2026-06-03', '2026-06-04'].map(
            (dateLocal) => `tenant-001 ${fourDays.organizationSiteId} ${dateLocal}`,
          ),
        );
        expect({ overlapped, outsideTransaction }).toEqual({
          overlapped: 0,
          outsideTransaction: 0,
        });
      },
    );

    it.each([WfmWorkType.INSTALLATION, WfmWorkType.MAINTENANCE])(
      'recorre y puntua con la transaccion ya cerrada (%s)',
      async (workType) => {
        // El recorrido lee estos campos de eventos y bloqueos: cada lectura anota el estado.
        const reads = { open: 0, closed: 0 };
        const spied = <T extends object>(row: T, keys: (keyof T)[]): T =>
          new Proxy(row, {
            get(target, key) {
              if (keys.includes(key as keyof T)) reads[transaction.open ? 'open' : 'closed'] += 1;
              return Reflect.get(target, key);
            },
          });
        const transaction = mockTransaction(
          [
            spied(busy(1, 'evt-1', '01T13:00', '01T14:00'), [
              'scheduledStartAt',
              'scheduledEndAt',
              'municipality',
            ]),
          ],
          [
            spied(agenda(1, TechnicianAvailabilityType.BLOCKED, '02T13:00', '02T14:00'), [
              'startsAt',
              'endsAt',
            ]),
          ],
        );

        await service.recommend({ ...fourDays, workType, candidateUserIds: [person(1)] });

        expect(reads.open).toBe(0);
        expect(reads.closed).toBeGreaterThan(0);
      },
    );

    it('calcula la distancia una vez por evento, no por franja', async () => {
      const coordinates = { latitude: '4.5829000', longitude: '-74.2161000' };
      mockTransaction([
        busy(1, 'evt-1', '01T13:00', '01T14:00', coordinates),
        busy(1, 'evt-2', '02T13:00', '02T14:00', coordinates),
      ]);
      const haversine = jest.spyOn(Math, 'atan2');

      const result = await service.recommend({ ...fourDays, candidateUserIds: [person(1)] });
      const calls = haversine.mock.calls.length;
      haversine.mockRestore();

      expect(result).toHaveLength(20);
      expect(calls).toBe(2);
    });

    it('conserva las recomendaciones con agenda, bloqueos, disponibilidad y un cierre', async () => {
      mockTransaction(
        [
          // Persona 1: cerca, en el mismo municipio; ocupa casi todo el dia 1.
          busy(1, 'evt-cerca', '01T12:00', '01T21:00', {
            municipality: 'SOACHÁ',
            sector: 'vereda primavera',
            latitude: '4.5829000',
            longitude: '-74.2161000',
          }),
          // Persona 2: lejos y sin coincidencia territorial.
          busy(2, 'evt-lejos', '03T15:00', '03T17:00', {
            municipality: 'Otro',
            latitude: '5.0000000',
            longitude: '-74.0000000',
          }),
        ],
        [
          agenda(1, TechnicianAvailabilityType.BLOCKED, '03T11:00', '03T21:30'),
          // Persona 3: solo disponible en dos tramos; el del dia 2 cae en el cierre.
          agenda(3, TechnicianAvailabilityType.AVAILABLE, '02T12:00', '02T23:00'),
          agenda(3, TechnicianAvailabilityType.AVAILABLE, '03T13:00', '03T15:00'),
        ],
      );
      operatingWindowResolver.resolveWithManager.mockImplementation(
        async (_manager: unknown, { dateLocal }: { dateLocal: string }) =>
          dateLocal === '2026-06-02'
            ? { status: 'CLOSED', source: 'HOLIDAY_BLACKOUT', startTime: null, endTime: null }
            : dateLocal === '2026-06-04'
              ? {
                  status: 'CLOSED',
                  source: 'MISSING_CONFIGURATION',
                  startTime: null,
                  endTime: null,
                }
              : { status: 'OPEN', source: 'COMPANY_HOURS', startTime: '07:00', endTime: '18:00' },
      );
      // Valores obtenidos con el calculo anterior, dentro de la transaccion y por persona.
      const near = '0.02 evt-cerca 540';
      const nearLabels = 'Franja libre|Mismo sector/vereda|Mismo municipio|Ruta compacta';
      const far = '52.18 evt-lejos 120 Franja libre|Carga baja';
      expect(await recommend([3, 2, 1], 20)).toEqual([
        `1 01T21:00 94 ${near} Recomendado|${nearLabels}`,
        ...['21:15', '21:30', '21:45', '22:00'].map((h) => `1 01T${h} 94 ${near} ${nearLabels}`),
        ...['21:30', '21:45', '22:00'].map((h) => `1 03T${h} 83 ${near} ${nearLabels}`),
        ...['12:00', '12:15', '12:30', '12:45', '13:00', '13:15'].map((h) => `2 01T${h} 14 ${far}`),
        ...['13:30', '13:45', '14:00', '14:15', '14:30'].map((h) => `2 01T${h} 14 ${far}`),
        `2 01T14:45 13 ${far}`,
      ]);
      expect(await recommend([3], 20)).toEqual(
        ['13:00', '13:15', '13:30', '13:45', '14:00'].map(
          (h, index) =>
            `3 03T${h} 7 null null 0 ${index === 0 ? 'Recomendado|' : ''}Franja libre|Disponibilidad confirmada|Carga baja`,
        ),
      );
      // Empate total de puntaje y hora: gana el orden de la peticion.
      expect(await recommend([5, 4], 4)).toEqual([
        '5 01T12:00 10 null null 0 Recomendado|Franja libre|Carga baja',
        '4 01T12:00 10 null null 0 Franja libre|Carga baja',
        '5 01T12:15 10 null null 0 Franja libre|Carga baja',
        '4 01T12:15 10 null null 0 Franja libre|Carga baja',
      ]);
    });

    it('lo acumulado no crece con el numero de personas', async () => {
      mockTransaction();
      // Mayor tamano que alcanza una lista al agregarle un resultado puntuado.
      const largestAccumulation = async (people: number) => {
        const push = Array.prototype.push;
        let largest = 0;
        Array.prototype.push = function (this: unknown[], ...items: unknown[]) {
          const length = Reflect.apply(push, this, items) as number;
          if ((items[0] as { scoreBreakdown?: unknown } | undefined)?.scoreBreakdown) {
            largest = Math.max(largest, length);
          }
          return length;
        };
        try {
          await service.recommend({
            ...fourDays,
            workType: WfmWorkType.MAINTENANCE,
            candidateUserIds: Array.from({ length: people }, (_, i) => person(i)),
          });
        } finally {
          Array.prototype.push = push;
        }
        return largest;
      };

      // 4 dias en pasos de 15 minutos para un trabajo de 60.
      const slotsPerPerson = 4 * 96 - 3;
      expect(await largestAccumulation(1)).toBe(slotsPerPerson);
      expect(await largestAccumulation(30)).toBe(slotsPerPerson + fourDays.maxResults);
    });

    it('resuelve empates entre personas cuando hay mas resultados que el maximo', async () => {
      mockTransaction(
        [
          busy(1, 'evt-1', '01T13:00', '01T14:00', { municipality: 'Soacha' }),
          busy(2, 'evt-2', '01T13:00', '01T14:00', { municipality: 'Soacha' }),
        ],
        // Las personas 1 y 2 solo tienen dos franjas cada una, con mejor puntaje que el resto.
        [1, 2].map((index) =>
          agenda(index, TechnicianAvailabilityType.AVAILABLE, '01T14:00', '01T15:15'),
        ),
      );

      const top = [
        '2 01T14:00 45 null evt-2 60 Recomendado|Franja libre|Mismo municipio|Disponibilidad confirmada|Carga baja',
        '1 01T14:00 45 null evt-1 60 Franja libre|Mismo municipio|Disponibilidad confirmada|Carga baja',
        '2 01T14:15 45 null evt-2 60 Franja libre|Mismo municipio|Disponibilidad confirmada|Carga baja',
        '1 01T14:15 45 null evt-1 60 Franja libre|Mismo municipio|Disponibilidad confirmada|Carga baja',
        '6 01T05:00 10 null null 0 Franja libre|Carga baja',
        '5 01T05:00 10 null null 0 Franja libre|Carga baja',
        '4 01T05:00 10 null null 0 Franja libre|Carga baja',
        '6 01T05:15 10 null null 0 Franja libre|Carga baja',
        '5 01T05:15 10 null null 0 Franja libre|Carga baja',
        '4 01T05:15 10 null null 0 Franja libre|Carga baja',
      ];
      expect(await recommend([6, 2, 5, 1, 4], 10)).toEqual(top);
      expect(await recommend([6, 2, 5, 1, 4])).toEqual(top.slice(0, 8));
      expect(await recommend([6, 2, 5, 1, 4], 1)).toEqual(top.slice(0, 1));
    });

    it('con zona invalida falla en instalacion y no afecta a los demas trabajos', async () => {
      mockTransaction();
      tenantSettingsReadPort.getTimezone.mockResolvedValue('No/Existe');

      await expect(service.recommend(baseInput)).rejects.toThrow(RangeError);
      await expect(
        service.recommend({ ...baseInput, workType: WfmWorkType.MAINTENANCE }),
      ).resolves.toHaveLength(4);
    });

    it('devuelve vacio si la ventana no da para una franja, aunque falte el horario', async () => {
      mockTransaction();
      operatingWindowResolver.resolveWithManager.mockResolvedValue({
        status: 'CLOSED',
        source: 'MISSING_CONFIGURATION',
      });

      await expect(service.recommend({ ...baseInput, durationMinutes: 240 })).resolves.toEqual([]);
      expect(operatingWindowResolver.resolveWithManager).not.toHaveBeenCalled();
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
