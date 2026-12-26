import { Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { TenantContext, runInTenantSchema } from '@iwana/db';
import { ScheduleEventStatus } from '@iwana/shared';
import { WfmTenantSettingsReadPort } from '../ports/wfm-tenant-settings-read.port';
import { WfmDashboardService } from '../services/wfm-dashboard.service';

jest.mock('@iwana/db', () => ({
  TenantContext: {
    getOrThrow: jest.fn().mockReturnValue({
      tenantId: 'tenant-001',
      schemaName: 'tenant_001',
    }),
  },
  runInTenantSchema: jest.fn(),
  summarizeErrorForLog: jest.fn(),
  ScheduleEvent: class {},
  WorkOrder: class {},
  WorkOrderTask: class {},
  ScheduleRescheduleLog: class {},
  TechnicianAvailability: class {},
}));

describe('WfmDashboardService', () => {
  let service: WfmDashboardService;
  let mockDataSource: Partial<DataSource>;
  let mockRunInTenantSchema: jest.MockedFunction<typeof runInTenantSchema>;
  const getTimezone = jest.fn<Promise<string>, [string]>();
  const tenantSettingsReadPort = { getTimezone } as unknown as WfmTenantSettingsReadPort;

  beforeEach(() => {
    getTimezone.mockReset().mockResolvedValue('America/Bogota');
    mockDataSource = {};
    mockRunInTenantSchema = runInTenantSchema as jest.MockedFunction<typeof runInTenantSchema>;
    service = new WfmDashboardService(mockDataSource as DataSource, tenantSettingsReadPort);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('getSummary', () => {
    it('should return a summary with the correct structure', async () => {
      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) => {
        // Simula 3 queries COUNT + 1 query de carga por tecnico
        let callCount = 0;
        const mockQr = {
          manager: {
            query: jest.fn().mockResolvedValue([]),
            createQueryBuilder: () => ({
              select: jest.fn().mockReturnThis(),
              addSelect: jest.fn().mockReturnThis(),
              setParameter: jest.fn().mockReturnThis(),
              from: jest.fn().mockReturnThis(),
              where: jest.fn().mockReturnThis(),
              andWhere: jest.fn().mockReturnThis(),
              groupBy: jest.fn().mockReturnThis(),
              orderBy: jest.fn().mockReturnThis(),
              limit: jest.fn().mockReturnThis(),
              getRawOne: jest.fn().mockImplementation(() => {
                callCount++;
                if (callCount === 1) return Promise.resolve({ todayCount: '5' });
                if (callCount === 2) return Promise.resolve({ overdueCount: '2' });
                if (callCount === 3) return Promise.resolve({ upcomingCount: '12' });
                if (callCount === 4) return Promise.resolve({ activeCount: '5' });
                if (callCount === 5) return Promise.resolve({ enRouteCount: '1' });
                if (callCount === 6) return Promise.resolve({ atRiskCount: '2' });
                if (callCount === 7) {
                  return Promise.resolve({
                    total_open: '4',
                    ready_to_schedule_count: '2',
                    needs_context_count: '1',
                    overdue_sla_count: '1',
                    high_priority_open_count: '2',
                  });
                }
                return Promise.resolve({});
              }),
              getRawMany: jest.fn().mockResolvedValue([
                { assigned_user_id: 'tech-001', count: '3' },
                { assigned_user_id: 'tech-002', count: '2' },
              ]),
            }),
          },
        };
        return fn(mockQr as any);
      });

      const summary = await service.getSummary();

      expect(summary).toMatchObject({
        todayCount: 5,
        overdueCount: 2,
        upcomingCount: 12,
        pendingInbox: {
          totalOpen: 4,
          readyToScheduleCount: 2,
          needsContextCount: 1,
          overdueSlaCount: 1,
          highPriorityOpenCount: 2,
        },
        technicianLoad: expect.arrayContaining([
          expect.objectContaining({ assignedUserId: 'tech-001', todayCount: 3 }),
          expect.objectContaining({ assignedUserId: 'tech-002', todayCount: 2 }),
        ]),
      });
    });

    it('should return zeros when no events exist', async () => {
      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) => {
        const mockQr = {
          manager: {
            query: jest.fn().mockResolvedValue([]),
            createQueryBuilder: () => ({
              select: jest.fn().mockReturnThis(),
              addSelect: jest.fn().mockReturnThis(),
              setParameter: jest.fn().mockReturnThis(),
              from: jest.fn().mockReturnThis(),
              where: jest.fn().mockReturnThis(),
              andWhere: jest.fn().mockReturnThis(),
              groupBy: jest.fn().mockReturnThis(),
              orderBy: jest.fn().mockReturnThis(),
              limit: jest.fn().mockReturnThis(),
              getRawOne: jest.fn().mockResolvedValue(null),
              getRawMany: jest.fn().mockResolvedValue([]),
            }),
          },
        };
        return fn(mockQr as any);
      });

      const summary = await service.getSummary();

      expect(summary.todayCount).toBe(0);
      expect(summary.overdueCount).toBe(0);
      expect(summary.upcomingCount).toBe(0);
      expect(summary.pendingInbox).toEqual({
        totalOpen: 0,
        readyToScheduleCount: 0,
        needsContextCount: 0,
        overdueSlaCount: 0,
        highPriorityOpenCount: 0,
      });
      expect(summary.technicianLoad).toHaveLength(0);
    });

    it('should return additive command center metrics without removing legacy fields', async () => {
      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) => {
        const rawOneResponses = [
          { todayCount: '6' },
          { overdueCount: '2' },
          { upcomingCount: '9' },
          { activeCount: '4' },
          { enRouteCount: '1' },
          { atRiskCount: '2' },
          {
            total_open: '5',
            ready_to_schedule_count: '3',
            needs_context_count: '1',
            overdue_sla_count: '1',
            high_priority_open_count: '2',
          },
        ];
        const rawManyResponses = [
          [
            {
              assigned_user_id: 'tech-001',
              today_count: '4',
              overdue_count: '1',
              total_minutes: '390',
            },
          ],
          [
            {
              id: 'evt-overdue-001',
              title: 'Instalacion pendiente',
              assigned_user_id: 'tech-001',
              scheduled_start_at: new Date('2026-05-09T08:00:00.000Z'),
            },
          ],
          [
            {
              id: 'evt-draft-001',
              title: 'Visita en borrador',
              assigned_user_id: 'tech-002',
              scheduled_start_at: new Date('2026-05-09T10:00:00.000Z'),
            },
          ],
        ];
        const mockQr = {
          manager: {
            query: jest.fn().mockResolvedValue([]),
            createQueryBuilder: () => ({
              select: jest.fn().mockReturnThis(),
              addSelect: jest.fn().mockReturnThis(),
              setParameter: jest.fn().mockReturnThis(),
              from: jest.fn().mockReturnThis(),
              where: jest.fn().mockReturnThis(),
              andWhere: jest.fn().mockReturnThis(),
              groupBy: jest.fn().mockReturnThis(),
              orderBy: jest.fn().mockReturnThis(),
              limit: jest.fn().mockReturnThis(),
              getRawOne: jest
                .fn()
                .mockImplementation(() => Promise.resolve(rawOneResponses.shift() ?? null)),
              getRawMany: jest
                .fn()
                .mockImplementation(() => Promise.resolve(rawManyResponses.shift() ?? [])),
            }),
          },
        };
        return fn(mockQr as any);
      });

      const summary = await service.getSummary();

      expect(summary).toMatchObject({
        todayCount: 6,
        overdueCount: 2,
        upcomingCount: 9,
        activeCount: 4,
        enRouteCount: 1,
        atRiskCount: 2,
        pendingInbox: {
          totalOpen: 5,
          readyToScheduleCount: 3,
          needsContextCount: 1,
          overdueSlaCount: 1,
          highPriorityOpenCount: 2,
        },
        technicianLoad: [
          {
            assignedUserId: 'tech-001',
            todayCount: 4,
            overdueCount: 1,
            totalScheduledMinutes: 390,
            utilizationPercent: 81,
            riskLevel: 'HIGH',
          },
        ],
      });
      expect(summary.alerts).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: 'overdue-evt-overdue-001',
            type: 'OVERDUE_EVENT',
            severity: 'critical',
            eventId: 'evt-overdue-001',
            assignedUserId: 'tech-001',
          }),
          expect.objectContaining({
            id: 'draft-soon-evt-draft-001',
            type: 'DRAFT_STARTING_SOON',
            severity: 'warning',
            eventId: 'evt-draft-001',
            assignedUserId: 'tech-002',
          }),
          expect.objectContaining({
            id: 'high-load-tech-001',
            type: 'HIGH_TECHNICIAN_LOAD',
            severity: 'warning',
            assignedUserId: 'tech-001',
          }),
        ]),
      );
    });

    it('should cast active status arrays to the tenant enum type for PostgreSQL', async () => {
      const andWhereMock = jest.fn().mockReturnThis();

      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) => {
        const rawOneResponses = [
          { todayCount: '0' },
          { overdueCount: '0' },
          { upcomingCount: '0' },
          { activeCount: '0' },
          { enRouteCount: '0' },
          { atRiskCount: '0' },
          {
            total_open: '0',
            ready_to_schedule_count: '0',
            needs_context_count: '0',
            overdue_sla_count: '0',
            high_priority_open_count: '0',
          },
        ];
        const mockQr = {
          manager: {
            query: jest.fn().mockResolvedValue([]),
            createQueryBuilder: () => ({
              select: jest.fn().mockReturnThis(),
              addSelect: jest.fn().mockReturnThis(),
              setParameter: jest.fn().mockReturnThis(),
              from: jest.fn().mockReturnThis(),
              where: jest.fn().mockReturnThis(),
              andWhere: andWhereMock,
              groupBy: jest.fn().mockReturnThis(),
              orderBy: jest.fn().mockReturnThis(),
              limit: jest.fn().mockReturnThis(),
              getRawOne: jest
                .fn()
                .mockImplementation(() => Promise.resolve(rawOneResponses.shift() ?? null)),
              getRawMany: jest.fn().mockResolvedValue([]),
            }),
          },
        };
        return fn(mockQr as any);
      });

      await service.getSummary();

      const activeStatusCalls = andWhereMock.mock.calls.filter((call) =>
        String(call[0]).includes(':statuses'),
      );
      expect(activeStatusCalls).toHaveLength(6);
      expect(activeStatusCalls).toEqual(
        expect.arrayContaining([
          expect.arrayContaining([
            expect.stringContaining('CAST(:statuses AS schedule_event_status[])'),
          ]),
        ]),
      );
      // N4: la heredada Reagendada sigue siendo una visita viva en la carga del tablero.
      for (const call of activeStatusCalls) {
        const { statuses } = call[1] as { statuses: ScheduleEventStatus[] };
        expect(statuses).toContain(ScheduleEventStatus.RESCHEDULED);
        for (const closed of [
          ScheduleEventStatus.COMPLETED,
          ScheduleEventStatus.CANCELLED,
          ScheduleEventStatus.NO_SHOW,
          ScheduleEventStatus.EXPIRED,
        ]) {
          expect(statuses).not.toContain(closed);
        }
      }
    });

    describe('«hoy» y «próximos 7 días» en la zona de la empresa (riesgo 39)', () => {
      async function boundsAt(isoNow: string, timezone: string) {
        jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
        jest.setSystemTime(new Date(isoNow));
        getTimezone.mockResolvedValue(timezone);
        const andWhereMock = jest.fn().mockReturnThis();
        mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) => {
          const mockQr = {
            manager: {
              query: jest.fn().mockResolvedValue([]),
              createQueryBuilder: () => ({
                select: jest.fn().mockReturnThis(),
                addSelect: jest.fn().mockReturnThis(),
                setParameter: jest.fn().mockReturnThis(),
                from: jest.fn().mockReturnThis(),
                where: jest.fn().mockReturnThis(),
                andWhere: andWhereMock,
                groupBy: jest.fn().mockReturnThis(),
                orderBy: jest.fn().mockReturnThis(),
                limit: jest.fn().mockReturnThis(),
                getRawOne: jest.fn().mockResolvedValue(null),
                getRawMany: jest.fn().mockResolvedValue([]),
              }),
            },
          };
          return fn(mockQr as any);
        });

        await service.getSummary();

        const param = (name: string): string | undefined => {
          const call = andWhereMock.mock.calls.find((c) => String(c[0]).includes(`:${name}`));
          return (call?.[1] as Record<string, Date> | undefined)?.[name]?.toISOString();
        };
        return {
          todayStart: param('todayStart'),
          todayEnd: param('todayEnd'),
          sevenDaysLater: param('sevenDaysLater'),
        };
      }

      it('a las 20:00 de Bogotá, con el proceso en UTC, «hoy» es el día de la empresa', async () => {
        // 2026-12-16T01:00Z ya es el 16 en UTC, pero en Bogotá es el 15 a las 20:00.
        expect(await boundsAt('2026-12-16T01:00:00.000Z', 'America/Bogota')).toEqual({
          todayStart: '2026-12-15T05:00:00.000Z',
          todayEnd: '2026-12-16T04:59:59.999Z',
          sevenDaysLater: '2026-12-23T01:00:00.000Z',
        });
      });

      it('con empresa en Nueva York, el día del cambio de hora dura 23 h y los 7 días conservan la hora de pared', async () => {
        // 08:00 de Nueva York (12:00Z, ya en horario de verano) del 14 → 08:00 del 21 (12:00Z).
        expect(await boundsAt('2027-03-14T12:00:00.000Z', 'America/New_York')).toEqual({
          todayStart: '2027-03-14T05:00:00.000Z',
          todayEnd: '2027-03-15T03:59:59.999Z',
          sevenDaysLater: '2027-03-21T12:00:00.000Z',
        });
      });
    });

    it('should bind now when computing technician overdue load in SELECT expressions', async () => {
      const setParameterMock = jest.fn().mockReturnThis();

      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) => {
        const rawOneResponses = [
          { todayCount: '0' },
          { overdueCount: '0' },
          { upcomingCount: '0' },
          { activeCount: '0' },
          { enRouteCount: '0' },
          { atRiskCount: '0' },
          {
            total_open: '0',
            ready_to_schedule_count: '0',
            needs_context_count: '0',
            overdue_sla_count: '0',
            high_priority_open_count: '0',
          },
        ];
        const mockQr = {
          manager: {
            query: jest.fn().mockResolvedValue([]),
            createQueryBuilder: () => ({
              select: jest.fn().mockReturnThis(),
              addSelect: jest.fn().mockReturnThis(),
              setParameter: setParameterMock,
              from: jest.fn().mockReturnThis(),
              where: jest.fn().mockReturnThis(),
              andWhere: jest.fn().mockReturnThis(),
              groupBy: jest.fn().mockReturnThis(),
              orderBy: jest.fn().mockReturnThis(),
              limit: jest.fn().mockReturnThis(),
              getRawOne: jest
                .fn()
                .mockImplementation(() => Promise.resolve(rawOneResponses.shift() ?? null)),
              getRawMany: jest.fn().mockResolvedValue([]),
            }),
          },
        };
        return fn(mockQr as any);
      });

      await service.getSummary();

      expect(setParameterMock).toHaveBeenCalledWith('now', expect.any(Date));
    });

    it('deriva los desgloses de hoy y vencidas y devuelve 7 días civiles con ceros', async () => {
      jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
      // En UTC ya es el 16; en Bogotá sigue siendo el 15.
      jest.setSystemTime(new Date('2026-12-16T01:00:00.000Z'));
      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) => {
        const rawOneResponses = [
          { todayCount: '6', enRouteCount: '2', inProgressCount: '1' },
          { overdueCount: '5', endedTodayCount: '3' },
          { upcomingCount: '0' },
          { activeCount: '9', day_0: '2', day_6: '1' },
        ];
        const chain = {
          select: jest.fn().mockReturnThis(),
          addSelect: jest.fn().mockReturnThis(),
          setParameter: jest.fn().mockReturnThis(),
          from: jest.fn().mockReturnThis(),
          where: jest.fn().mockReturnThis(),
          andWhere: jest.fn().mockReturnThis(),
          groupBy: jest.fn().mockReturnThis(),
          orderBy: jest.fn().mockReturnThis(),
          limit: jest.fn().mockReturnThis(),
          getRawOne: jest.fn(() => Promise.resolve(rawOneResponses.shift() ?? null)),
          getRawMany: jest.fn().mockResolvedValue([]),
        };
        return fn({ manager: { createQueryBuilder: () => chain } } as any);
      });

      const summary = await service.getSummary();

      expect(summary.todayBreakdown).toEqual({ notStarted: 3, enRoute: 2, inProgress: 1 });
      expect(summary.overdueBreakdown).toEqual({ today: 3, previousDays: 2 });
      expect(summary.upcomingByDay).toEqual(
        ['16', '17', '18', '19', '20', '21', '22'].map((day, index) => ({
          date: `2026-12-${day}`,
          count: index === 0 ? 2 : index === 6 ? 1 : 0,
        })),
      );
    });

    const chainWith = (getRawOne: jest.Mock, getRawMany: jest.Mock) => ({
      select: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      setParameter: jest.fn().mockReturnThis(),
      from: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      groupBy: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      getRawOne,
      getRawMany,
    });

    it('devuelve pendingInbox en null, y registra el error, si la bandeja falla', async () => {
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) => {
        let calls = 0;
        const chain = chainWith(
          jest.fn(() => {
            calls += 1;
            return calls === 7 ? Promise.reject(new Error('boom')) : Promise.resolve(null);
          }),
          jest.fn().mockResolvedValue([]),
        );
        return fn({ manager: { createQueryBuilder: () => chain } } as any);
      });

      const summary = await service.getSummary();

      expect(summary.pendingInbox).toBeNull();
      expect(warn).toHaveBeenCalledTimes(1);
      warn.mockRestore();
    });

    it('con 12 atrasadas y 1 borrador próximo, el borrador entra y las críticas van primero', async () => {
      const overdueRows = Array.from({ length: 12 }, (_, index) => ({ id: `late-${index}` }));
      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) => {
        const rawMany = [[], overdueRows, [{ id: 'draft-1' }]];
        const chain = chainWith(
          jest.fn().mockResolvedValue(null),
          jest.fn(() => Promise.resolve(rawMany.shift() ?? [])),
        );
        return fn({ manager: { createQueryBuilder: () => chain } } as any);
      });

      const { alerts } = await service.getSummary();

      expect(alerts.map((alert) => alert.id)).toEqual([
        ...overdueRows.slice(0, 11).map((row) => `overdue-${row.id}`),
        'draft-soon-draft-1',
      ]);
    });

    it.each([
      ['12 atrasadas y un técnico saturado', 12, 0, 1, [11, 0, 1]],
      ['12 borradores con atrasadas y saturados', 12, 12, 5, [5, 4, 3]],
      ['12 borradores y pocas atrasadas', 2, 12, 0, [2, 10, 0]],
      ['huecos sobrantes para la saturación', 1, 1, 12, [1, 1, 10]],
      ['solo borradores', 0, 12, 0, [0, 12, 0]],
    ])('reparte el cupo de alertas: %s', async (_name, late, drafts, loaded, expected) => {
      const rows = (prefix: string, length: number) =>
        Array.from({ length }, (_, index) => ({ id: `${prefix}-${index}` }));
      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) => {
        const technicians = Array.from({ length: loaded }, (_, index) => ({
          assigned_user_id: `tech-${index}`,
          total_minutes: '480',
        }));
        const rawMany = [technicians, rows('late', late), rows('draft', drafts)];
        const chain = chainWith(
          jest.fn().mockResolvedValue(null),
          jest.fn(() => Promise.resolve(rawMany.shift() ?? [])),
        );
        return fn({ manager: { createQueryBuilder: () => chain } } as any);
      });

      const { alerts } = await service.getSummary();

      const types = ['OVERDUE_EVENT', 'DRAFT_STARTING_SOON', 'HIGH_TECHNICIAN_LOAD'];
      expect(alerts.map((alert) => alert.type)).toEqual(
        types.flatMap((type, index) => Array<string>(expected[index]!).fill(type)),
      );
    });

    it('nombra las alertas como «visita», en singular y plural', async () => {
      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) => {
        const technicians = [
          { assigned_user_id: 'one', today_count: '1', total_minutes: '480' },
          { assigned_user_id: 'two', today_count: '2', total_minutes: '480' },
        ];
        const rawMany = [technicians, [{ id: 'late' }], [{ id: 'draft' }]];
        const chain = chainWith(
          jest.fn().mockResolvedValue(null),
          jest.fn(() => Promise.resolve(rawMany.shift() ?? [])),
        );
        return fn({ manager: { createQueryBuilder: () => chain } } as any);
      });

      const { alerts } = await service.getSummary();

      expect(alerts.map((alert) => [alert.title, alert.description])).toEqual([
        ['Visita atrasada', 'Visita pendiente fuera de la franja programada.'],
        ['Borrador inicia pronto', 'Visita en borrador con inicio cercano.'],
        ['Técnico con saturación alta', '1 visita activa en la jornada.'],
        ['Técnico con saturación alta', '2 visitas activas en la jornada.'],
      ]);
    });

    it('should derive pending inbox readiness without persisting status changes', async () => {
      const addSelectMock = jest.fn().mockReturnThis();
      const queryMock = jest.fn().mockResolvedValue([]);

      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) => {
        const rawOneResponses = [
          { todayCount: '0' },
          { overdueCount: '0' },
          { upcomingCount: '0' },
          { activeCount: '0' },
          { enRouteCount: '0' },
          { atRiskCount: '0' },
          {
            total_open: '0',
            ready_to_schedule_count: '0',
            needs_context_count: '0',
            overdue_sla_count: '0',
            high_priority_open_count: '0',
          },
        ];
        const mockQr = {
          manager: {
            query: queryMock,
            createQueryBuilder: () => ({
              select: jest.fn().mockReturnThis(),
              addSelect: addSelectMock,
              setParameter: jest.fn().mockReturnThis(),
              from: jest.fn().mockReturnThis(),
              where: jest.fn().mockReturnThis(),
              andWhere: jest.fn().mockReturnThis(),
              groupBy: jest.fn().mockReturnThis(),
              orderBy: jest.fn().mockReturnThis(),
              limit: jest.fn().mockReturnThis(),
              getRawOne: jest
                .fn()
                .mockImplementation(() => Promise.resolve(rawOneResponses.shift() ?? null)),
              getRawMany: jest.fn().mockResolvedValue([]),
            }),
          },
        };
        return fn(mockQr as any);
      });

      await service.getSummary();

      const visitRequestUpdates = queryMock.mock.calls.filter(([query]) =>
        /UPDATE\s+visit_requests/i.test(String(query)),
      );
      expect(visitRequestUpdates).toHaveLength(0);

      const readinessExpression = addSelectMock.mock.calls.find(
        (call) => call[1] === 'ready_to_schedule_count',
      )?.[0];
      const needsContextExpression = addSelectMock.mock.calls.find(
        (call) => call[1] === 'needs_context_count',
      )?.[0];

      expect(String(readinessExpression)).toContain("NULLIF(TRIM(vr.address), '') IS NOT NULL");
      expect(String(readinessExpression)).toContain(
        "NULLIF(TRIM(vr.municipality), '') IS NOT NULL",
      );
      expect(String(needsContextExpression)).toContain("NULLIF(TRIM(vr.address), '') IS NOT NULL");
    });
  });
});
