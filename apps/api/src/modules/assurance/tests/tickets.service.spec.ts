import { BadRequestException, ForbiddenException, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { runInTenantSchema, TenantContext, TicketWorkOrderLink } from '@iwana/db';
import {
  SlaBreachStatus,
  TicketFieldDecision,
  TicketPriority,
  TicketQueue,
  TicketRequesterType,
  TicketSource,
  TicketStatus,
  TicketSubjectType,
  TicketTimelineEventType,
  TicketType,
  UserRole,
} from '@iwana/shared';
import { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { ListTicketsQuerySchema } from '../dto';
import { AssuranceFieldServicePort } from '../ports/assurance-field-service.port';
import { PqrService } from '../services/pqr.service';
import { PqrCunService } from '../services/pqr-cun.service';
import {
  AT_RISK_THRESHOLD_RATIO,
  type PqrBusinessCalendar,
  SlaService,
} from '../services/sla.service';
import { TicketsService } from '../services/tickets.service';
import { TimelineService } from '../services/timeline.service';

/** Literales THEN del CASE SQL en list() — contrato DEF-2 D-1 (= SlaBreachStatus). */
const SLA_CASE_STATUS_VARIANTS = [
  SlaBreachStatus.OK,
  SlaBreachStatus.AT_RISK,
  SlaBreachStatus.FIRST_RESPONSE_BREACHED,
  SlaBreachStatus.RESOLUTION_BREACHED,
] as const;

/**
 * Marcadores que congelan el CASE alineado a SlaService.deriveBreachStatus:
 * columnas reales + literales del enum + umbral AT_RISK.
 */
const SLA_CASE_BRANCH_MARKERS = [
  `st.status IN ('${TicketStatus.CANCELLED}', '${TicketStatus.CLOSED}', '${TicketStatus.RESOLVED}')`,
  'st.sla_resolve_by_at',
  'st.sla_first_response_at',
  'st.first_responded_at',
  'st.resolved_at',
  'st.created_at',
  `THEN '${SlaBreachStatus.RESOLUTION_BREACHED}'`,
  `THEN '${SlaBreachStatus.FIRST_RESPONSE_BREACHED}'`,
  `THEN '${SlaBreachStatus.AT_RISK}'`,
  `ELSE '${SlaBreachStatus.OK}'`,
  `* ${AT_RISK_THRESHOLD_RATIO}`,
] as const;

const SLA_CASE_FORBIDDEN_MARKERS = [
  'sla_due_at',
  'WITHIN_SLA',
  'NOT_APPLICABLE',
  "'BREACHED'",
] as const;

jest.mock('@iwana/db', () => ({
  TenantContext: {
    getOrThrow: jest.fn().mockReturnValue({
      tenantId: 'tenant-001',
      schemaName: 'tenant_001',
    }),
  },
  runInTenantSchema: jest.fn(),
  summarizeErrorForLog: (error: unknown) => `error=${(error as Error).name}`,
  SupportTicket: class SupportTicket {},
  TicketSlaPolicy: class TicketSlaPolicy {},
  TicketWorkOrderLink: class TicketWorkOrderLink {},
}));

describe('TicketsService', () => {
  let service: TicketsService;
  let mockRunInTenantSchema: jest.MockedFunction<typeof runInTenantSchema>;
  let slaService: jest.Mocked<SlaService>;
  let pqrService: jest.Mocked<PqrService>;
  let pqrCunService: jest.Mocked<PqrCunService>;
  let timelineService: jest.Mocked<TimelineService>;
  let fieldServicePort: jest.Mocked<AssuranceFieldServicePort>;
  let pqrBusinessDays: { isSaturdayBusinessDay: jest.Mock };
  let deadlineShorten: { shortenTicket: jest.Mock };
  let crmSubscriberReadPort: {
    listContractIds: jest.Mock;
    findExpedienteId: jest.Mock;
    assertWritableReferences: jest.Mock;
  };

  const adminActor = {
    sub: 'admin-001',
    email: 'admin@example.test',
    role: UserRole.ADMIN,
    tenantId: 'tenant-001',
    schemaName: 'tenant_001',
    jti: 'jti-adm',
    type: 'tenant',
  } as JwtPayload;
  const actor: JwtPayload = {
    sub: 'support-001',
    email: 'support@example.test',
    role: UserRole.SUPPORT,
    tenantId: 'tenant-001',
    schemaName: 'tenant_001',
    jti: 'jti-001',
    type: 'tenant',
  };

  beforeEach(() => {
    mockRunInTenantSchema = runInTenantSchema as jest.MockedFunction<typeof runInTenantSchema>;

    slaService = {
      findApplicablePolicy: jest.fn().mockResolvedValue(null),
      calculateDeadlines: jest
        .fn()
        .mockReturnValue({ slaFirstResponseAt: null, slaResolveByAt: null }),
      calculatePqrDeadline: jest.fn((receivedAt: Date, calendar: PqrBusinessCalendar) =>
        new SlaService({} as never, {} as never).calculatePqrDeadline(receivedAt, calendar),
      ),
      deriveBreachStatus: jest.fn().mockReturnValue(SlaBreachStatus.OK),
      listPolicies: jest.fn(),
      createPolicy: jest.fn(),
    } as unknown as jest.Mocked<SlaService>;

    pqrService = {
      createInitialPqrRecord: jest.fn(),
      listPqrRecords: jest.fn(),
      isPqrRecordComplete: jest.fn().mockResolvedValue(true),
      completeOpenRecord: jest.fn().mockResolvedValue(0),
    } as unknown as jest.Mocked<PqrService>;

    pqrCunService = {
      reserve: jest.fn().mockResolvedValue({ year: 2026, seq: 1, cun: '0042260000000001' }),
      operatorCode: jest.fn().mockResolvedValue('0042'),
      composePending: jest.fn(),
    } as unknown as jest.Mocked<PqrCunService>;

    timelineService = {
      recordWithManager: jest.fn().mockResolvedValue(undefined),
      listTimeline: jest.fn(),
    } as unknown as jest.Mocked<TimelineService>;

    fieldServicePort = {
      requestFieldService: jest.fn().mockResolvedValue(undefined),
    } as jest.Mocked<AssuranceFieldServicePort>;
    crmSubscriberReadPort = {
      listContractIds: jest.fn().mockResolvedValue([]),
      findExpedienteId: jest.fn().mockResolvedValue(null),
      assertWritableReferences: jest.fn().mockResolvedValue(undefined),
    };

    pqrBusinessDays = { isSaturdayBusinessDay: jest.fn().mockResolvedValue(false) };
    deadlineShorten = { shortenTicket: jest.fn().mockResolvedValue(null) };

    service = new TicketsService(
      {} as DataSource,
      slaService,
      pqrService,
      pqrCunService,
      timelineService,
      fieldServicePort,
      crmSubscriberReadPort as never,
      pqrBusinessDays as never,
      deadlineShorten as never,
    );
  });

  it('acepta subscriberId solo como UUID opcional en el listado', () => {
    const subscriberId = '11111111-1111-4111-8111-111111111111';

    expect(ListTicketsQuerySchema.safeParse({ subscriberId })).toMatchObject({
      success: true,
      data: { subscriberId },
    });
    expect(ListTicketsQuerySchema.safeParse({ subscriberId: 'subscriber-001' }).success).toBe(
      false,
    );
    expect(ListTicketsQuerySchema.safeParse({}).success).toBe(true);
  });

  it('creates a typed ticket with requester and subject references', async () => {
    const createMock = jest.fn((_entity, payload) => payload);
    const saveMock = jest.fn().mockImplementation(async (_entity, payload) => ({
      id: 'ticket-001',
      ...payload,
    }));

    mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schemaName, fn) => {
      const mockQr = {
        manager: {
          createQueryBuilder: () => ({
            select: jest.fn().mockReturnThis(),
            from: jest.fn().mockReturnThis(),
            where: jest.fn().mockReturnThis(),
            andWhere: jest.fn().mockReturnThis(),
            getRawOne: jest.fn().mockResolvedValue({ count: '0' }),
          }),
          create: createMock,
          save: saveMock,
          update: jest.fn(),
        },
      };
      return fn(mockQr as any);
    });

    const result = await service.create(
      {
        type: TicketType.CUSTOMER_INCIDENT,
        priority: TicketPriority.HIGH,
        source: TicketSource.PORTAL,
        subject: 'Intermitencia en enlace principal',
        requesterType: TicketRequesterType.SUBSCRIBER,
        requesterRefId: 'subscriber-001',
        subjectType: TicketSubjectType.SERVICE,
        subjectRefId: 'service-001',
        queueName: TicketQueue.SUPPORT,
        fieldDecision: TicketFieldDecision.NEEDS_DIAGNOSIS,
      },
      actor,
    );

    expect(createMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        requesterRefId: 'subscriber-001',
        subjectType: TicketSubjectType.SERVICE,
        subjectRefId: 'service-001',
        source: 'PORTAL',
        fieldDecision: TicketFieldDecision.NEEDS_DIAGNOSIS,
      }),
    );
    expect(result).toEqual(
      expect.objectContaining({
        id: 'ticket-001',
        requesterRefId: 'subscriber-001',
        subjectRefId: 'service-001',
      }),
    );
  });

  it('creates an internal ticket without a client reference', async () => {
    const createMock = jest.fn((_entity, payload) => payload);
    const saveMock = jest.fn().mockImplementation(async (_entity, payload) => ({
      id: 'ticket-internal-001',
      ...payload,
    }));

    mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schemaName, fn) => {
      const mockQr = {
        manager: {
          createQueryBuilder: () => ({
            select: jest.fn().mockReturnThis(),
            from: jest.fn().mockReturnThis(),
            where: jest.fn().mockReturnThis(),
            andWhere: jest.fn().mockReturnThis(),
            getRawOne: jest.fn().mockResolvedValue({ count: '0' }),
          }),
          create: createMock,
          save: saveMock,
          update: jest.fn(),
        },
      };
      return fn(mockQr as any);
    });

    const result = await service.create(
      {
        type: TicketType.INTERNAL_SUPPORT,
        subject: 'Solicitud interna de soporte operativo',
        requesterType: TicketRequesterType.INTERNAL_USER,
        queueName: TicketQueue.OPERATIONS,
      },
      actor,
    );

    expect(createMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        type: TicketType.INTERNAL_SUPPORT,
        requesterType: TicketRequesterType.INTERNAL_USER,
        requesterRefId: null,
        subjectRefId: null,
        queueName: TicketQueue.OPERATIONS,
      }),
    );
    expect(result).toEqual(
      expect.objectContaining({
        id: 'ticket-internal-001',
        requesterRefId: null,
        subjectRefId: null,
      }),
    );
  });

  it('calculates first response and resolution deadlines for non-PQR tickets with an SLA policy', async () => {
    const createdAt = new Date('2026-05-09T14:00:00Z');
    const firstResponseAt = new Date('2026-05-09T15:00:00Z');
    const resolveByAt = new Date('2026-05-09T18:00:00Z');
    const policy = {
      id: '550e8400-e29b-41d4-a716-446655440111',
      tenantId: 'tenant-001',
      firstResponseMinutes: 60,
      resolutionMinutes: 240,
    };
    const createMock = jest.fn((_entity, payload) => payload);
    const saveMock = jest.fn().mockImplementation(async (_entity, payload) => ({
      id: 'ticket-sla-001',
      ...payload,
      createdAt,
    }));

    slaService.findApplicablePolicy.mockResolvedValue(policy as any);
    slaService.calculateDeadlines.mockReturnValue({
      slaFirstResponseAt: firstResponseAt,
      slaResolveByAt: resolveByAt,
    });

    mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schemaName, fn) => {
      const mockQr = {
        manager: {
          createQueryBuilder: () => ({
            select: jest.fn().mockReturnThis(),
            from: jest.fn().mockReturnThis(),
            where: jest.fn().mockReturnThis(),
            andWhere: jest.fn().mockReturnThis(),
            getRawOne: jest.fn().mockResolvedValue({ count: '0' }),
          }),
          create: createMock,
          save: saveMock,
          update: jest.fn(),
        },
      };
      return fn(mockQr as any);
    });

    await service.create(
      {
        type: TicketType.CUSTOMER_INCIDENT,
        priority: TicketPriority.NORMAL,
        subject: 'Intermitencia con SLA estándar',
        requesterType: TicketRequesterType.SUBSCRIBER,
      },
      actor,
    );

    expect(slaService.findApplicablePolicy).toHaveBeenCalledWith(
      expect.anything(),
      'tenant-001',
      TicketType.CUSTOMER_INCIDENT,
      TicketPriority.NORMAL,
    );
    expect(slaService.calculateDeadlines).toHaveBeenCalledWith(policy, expect.any(Date));
    expect(createMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        slaPolicyId: policy.id,
        slaFirstResponseAt: firstResponseAt,
        slaResolveByAt: resolveByAt,
      }),
    );
  });

  it('applies queue and requester filters when listing tickets', async () => {
    const andWhereMock = jest.fn().mockReturnThis();

    mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schemaName, fn) => {
      const mockQr = {
        manager: {
          createQueryBuilder: () => ({
            where: jest.fn().mockReturnThis(),
            addSelect: jest.fn().mockReturnThis(),
            andWhere: andWhereMock,
            getCount: jest.fn().mockResolvedValue(0),
            orderBy: jest.fn().mockReturnThis(),
            addOrderBy: jest.fn().mockReturnThis(),
            skip: jest.fn().mockReturnThis(),
            take: jest.fn().mockReturnThis(),
            getRawAndEntities: jest.fn().mockResolvedValue({ entities: [], raw: [] }),
          }),
        },
      };
      return fn(mockQr as any);
    });

    await service.list(
      {
        queueName: TicketQueue.NOC,
        requesterRefId: 'subscriber-002',
        page: 1,
        limit: 20,
      },
      actor,
      'ALL',
      undefined,
    );

    expect(andWhereMock).toHaveBeenCalledWith('st.queue_name = :queueName', {
      queueName: TicketQueue.NOC,
    });
    expect(andWhereMock).toHaveBeenCalledWith('st.requester_ref_id = :requesterRefId', {
      requesterRefId: 'subscriber-002',
    });
  });

  describe('list() slaBreachStatus — DEF-2 D-1', () => {
    type ListQbMocks = {
      addSelectMock: jest.Mock;
      andWhereMock: jest.Mock;
      getCountMock: jest.Mock;
      skipMock: jest.Mock;
      takeMock: jest.Mock;
      getRawAndEntitiesMock: jest.Mock;
      callOrder: string[];
    };

    const adminActor: JwtPayload = {
      ...actor,
      sub: 'admin-001',
      email: 'admin@example.test',
      role: UserRole.ADMIN,
      jti: 'jti-admin',
    };

    function mockListQueryBuilder(opts: {
      entities?: Array<{ id: string; subject?: string }>;
      raw?: Array<Record<string, unknown>>;
      total?: number;
    }): ListQbMocks {
      const callOrder: string[] = [];
      const addSelectMock = jest.fn().mockReturnThis();
      const andWhereMock = jest.fn().mockImplementation(function (this: unknown) {
        callOrder.push('andWhere');
        return this;
      });
      const getCountMock = jest.fn().mockImplementation(async () => {
        callOrder.push('getCount');
        return opts.total ?? 0;
      });
      const skipMock = jest.fn().mockReturnThis();
      const takeMock = jest.fn().mockReturnThis();
      const getRawAndEntitiesMock = jest.fn().mockImplementation(async () => {
        callOrder.push('getRawAndEntities');
        return {
          entities: opts.entities ?? [],
          raw: opts.raw ?? [],
        };
      });

      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schemaName, fn) => {
        const mockQr = {
          manager: {
            createQueryBuilder: () => ({
              where: jest.fn().mockReturnThis(),
              addSelect: addSelectMock,
              andWhere: andWhereMock,
              getCount: getCountMock,
              orderBy: jest.fn().mockReturnThis(),
              addOrderBy: jest.fn().mockReturnThis(),
              skip: skipMock,
              take: takeMock,
              getRawAndEntities: getRawAndEntitiesMock,
              alias: 'st',
            }),
          },
        };
        return fn(mockQr as any);
      });

      return {
        addSelectMock,
        andWhereMock,
        getCountMock,
        skipMock,
        takeMock,
        getRawAndEntitiesMock,
        callOrder,
      };
    }

    it('congela el CASE SQL alineado a SlaBreachStatus y columnas reales', async () => {
      const { addSelectMock } = mockListQueryBuilder({});

      await service.list({ page: 1, limit: 20 }, adminActor, 'ALL', undefined);

      expect(addSelectMock).toHaveBeenCalledTimes(1);
      const [caseExpr, alias] = addSelectMock.mock.calls[0] as [string, string];
      expect(alias).toBe('sla_breach_status');
      for (const marker of SLA_CASE_BRANCH_MARKERS) {
        expect(caseExpr).toContain(marker);
      }
      for (const forbidden of SLA_CASE_FORBIDDEN_MARKERS) {
        expect(caseExpr).not.toContain(forbidden);
      }
    });

    it('obtiene contratos por el puerto CRM usando el tenant y schema del contexto', async () => {
      const subscriberId = '11111111-1111-4111-8111-111111111111';
      crmSubscriberReadPort.listContractIds.mockResolvedValue([
        '22222222-2222-4222-8222-222222222222',
      ]);
      mockListQueryBuilder({});

      await service.list({ subscriberId, page: 1, limit: 20 }, adminActor, 'ALL', undefined);

      expect(crmSubscriberReadPort.listContractIds).toHaveBeenCalledTimes(1);
      expect(crmSubscriberReadPort.listContractIds).toHaveBeenCalledWith(
        'tenant-001',
        'tenant_001',
        subscriberId,
      );
    });

    it('no consulta al puerto CRM cuando el listado no filtra por suscriptor', async () => {
      mockListQueryBuilder({});

      await service.list({ page: 1, limit: 20 }, adminActor, 'ALL', undefined);

      expect(crmSubscriberReadPort.listContractIds).not.toHaveBeenCalled();
    });

    it.each(SLA_CASE_STATUS_VARIANTS)(
      'alinea entities[idx]↔raw[idx] para status CASE %s',
      async (caseStatus) => {
        const entities = [
          { id: 'ticket-a', subject: 'Primero' },
          { id: 'ticket-b', subject: 'Segundo' },
        ];
        // Índice 0 y 1 con el mismo status; congela merge posicional (sin joins).
        const raw = [
          { sla_breach_status: caseStatus, st_id: 'ticket-a' },
          { sla_breach_status: caseStatus, st_id: 'ticket-b' },
        ];
        mockListQueryBuilder({ entities, raw, total: 2 });

        const result = await service.list({ page: 1, limit: 20 }, adminActor, 'ALL', undefined);

        expect(result.data).toHaveLength(2);
        const row0 = result.data[0] as { id: string; slaBreachStatus: string };
        const row1 = result.data[1] as { id: string; slaBreachStatus: string };
        expect(row0).toEqual(
          expect.objectContaining({ id: 'ticket-a', slaBreachStatus: caseStatus }),
        );
        expect(row1).toEqual(
          expect.objectContaining({ id: 'ticket-b', slaBreachStatus: caseStatus }),
        );
        // Regresión: si un join desalineara raw, el status del idx 0 no debe “saltar” al 1.
        expect(row0.slaBreachStatus).toBe(raw[0]!.sla_breach_status);
        expect(row1.slaBreachStatus).toBe(raw[1]!.sla_breach_status);
      },
    );

    it('mantiene alineación posicional cuando raw trae estados CASE distintos por fila', async () => {
      const entities = SLA_CASE_STATUS_VARIANTS.map((_, idx) => ({
        id: `ticket-${idx}`,
        subject: `Fila ${idx}`,
      }));
      const statuses = [...SLA_CASE_STATUS_VARIANTS];
      const raw = statuses.map((sla_breach_status, idx) => ({
        sla_breach_status,
        st_id: `ticket-${idx}`,
      }));
      mockListQueryBuilder({ entities, raw, total: statuses.length });

      const result = await service.list({ page: 1, limit: 20 }, adminActor, 'ALL', undefined);
      const rows = result.data as Array<{ id: string; slaBreachStatus: string }>;

      expect(rows.map((row) => row.slaBreachStatus)).toEqual([...statuses]);
      expect(rows.map((row) => row.id)).toEqual(entities.map((e) => e.id));
    });

    it.each(SLA_CASE_STATUS_VARIANTS)(
      'smoke: list acepta filtro slaBreachStatus=%s (Zod + WHERE)',
      async (status) => {
        const { andWhereMock } = mockListQueryBuilder({ total: 1 });

        const parsed = ListTicketsQuerySchema.safeParse({
          slaBreachStatus: status,
          page: 1,
          limit: 20,
        });
        expect(parsed.success).toBe(true);

        await service.list(
          { slaBreachStatus: status, page: 1, limit: 20 },
          adminActor,
          'ALL',
          undefined,
        );

        const slaFilterCall = andWhereMock.mock.calls.find(
          (call) =>
            typeof call[0] === 'string' &&
            call[0].includes('= :slaBreachStatus') &&
            (call[1] as { slaBreachStatus?: string })?.slaBreachStatus === status,
        );
        expect(slaFilterCall).toBeDefined();
        const whereSql = slaFilterCall![0] as string;
        for (const marker of SLA_CASE_BRANCH_MARKERS) {
          expect(whereSql).toContain(marker);
        }
        for (const forbidden of SLA_CASE_FORBIDDEN_MARKERS) {
          expect(whereSql).not.toContain(forbidden);
        }
      },
    );

    it('baja slaBreachStatus al WHERE con el CASE y cuenta tras el filtro', async () => {
      const { andWhereMock, getCountMock, callOrder } = mockListQueryBuilder({ total: 3 });

      await service.list(
        { slaBreachStatus: SlaBreachStatus.AT_RISK, page: 1, limit: 20 },
        adminActor,
        'ALL',
        undefined,
      );

      const slaFilterCall = andWhereMock.mock.calls.find(
        (call) =>
          typeof call[0] === 'string' &&
          call[0].includes('= :slaBreachStatus') &&
          (call[1] as { slaBreachStatus?: string })?.slaBreachStatus === SlaBreachStatus.AT_RISK,
      );
      expect(slaFilterCall).toBeDefined();
      const whereSql = slaFilterCall![0] as string;
      for (const marker of SLA_CASE_BRANCH_MARKERS) {
        expect(whereSql).toContain(marker);
      }
      expect(getCountMock).toHaveBeenCalledTimes(1);
      expect(callOrder.indexOf('andWhere')).toBeGreaterThanOrEqual(0);
      expect(callOrder.indexOf('getCount')).toBeGreaterThan(callOrder.indexOf('andWhere'));
      expect(callOrder.indexOf('getRawAndEntities')).toBeGreaterThan(callOrder.indexOf('getCount'));
    });

    it('pagina página 2 con skip/take tras filtro slaBreachStatus', async () => {
      const limit = 10;
      const page = 2;
      const entities = [{ id: 'ticket-page-2', subject: 'Página 2' }];
      const raw = [{ sla_breach_status: SlaBreachStatus.AT_RISK }];
      const { skipMock, takeMock, getCountMock } = mockListQueryBuilder({
        entities,
        raw,
        total: 25,
      });

      const result = await service.list(
        { slaBreachStatus: SlaBreachStatus.AT_RISK, page, limit },
        adminActor,
        'ALL',
        undefined,
      );

      expect(skipMock).toHaveBeenCalledWith((page - 1) * limit);
      expect(takeMock).toHaveBeenCalledWith(limit);
      expect(getCountMock).toHaveBeenCalledTimes(1);
      expect(result.page).toBe(2);
      expect(result.limit).toBe(10);
      expect(result.total).toBe(25);
      expect(result.data[0] as { id: string; slaBreachStatus: string }).toEqual(
        expect.objectContaining({
          id: 'ticket-page-2',
          slaBreachStatus: SlaBreachStatus.AT_RISK,
        }),
      );
    });

    it('rechaza literales legacy fuera de SlaBreachStatus en el query del list', () => {
      for (const literal of ['WITHIN_SLA', 'BREACHED', 'NOT_APPLICABLE'] as const) {
        const parsed = ListTicketsQuerySchema.safeParse({ slaBreachStatus: literal });
        expect(parsed.success).toBe(false);
      }
      for (const status of SLA_CASE_STATUS_VARIANTS) {
        expect(ListTicketsQuerySchema.safeParse({ slaBreachStatus: status }).success).toBe(true);
      }
    });
  });

  it('marks field decision and emits event when requesting field service', async () => {
    const updateMock = jest.fn().mockResolvedValue({ affected: 1 });
    const saveMock = jest.fn().mockImplementation(async (_entity, payload) => payload);

    mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schemaName, fn) => {
      const mockQr = {
        manager: {
          findOne: jest.fn().mockResolvedValue({
            id: 'ticket-002',
            ticketNumber: 'TK-20260509-002',
            tenantId: 'tenant-001',
            assignedUserId: actor.sub,
            status: TicketStatus.IN_PROGRESS,
            subject: 'Visita técnica requerida',
            priority: TicketPriority.NORMAL,
            createdAt: new Date('2026-05-09T12:00:00Z'),
            firstRespondedAt: null,
            resolvedAt: null,
            slaFirstResponseAt: null,
            slaResolveByAt: null,
          }),
          create: jest.fn().mockImplementation((_entity, payload) => payload),
          save: saveMock,
          update: updateMock,
          findOneByOrFail: jest.fn().mockResolvedValue({
            id: 'ticket-002',
            fieldDecision: TicketFieldDecision.FIELD_SERVICE_REQUIRED,
          }),
        },
      };
      return fn(mockQr as any);
    });

    await service.requestFieldService(
      'ticket-002',
      { notes: 'Revisar nodo de acceso' },
      actor,
      'ALL',
    );

    expect(updateMock).toHaveBeenCalledWith(
      expect.anything(),
      { id: 'ticket-002', tenantId: 'tenant-001' },
      expect.objectContaining({
        status: TicketStatus.FIELD_SERVICE_REQUESTED,
        fieldDecision: TicketFieldDecision.FIELD_SERVICE_REQUIRED,
      }),
    );
    expect(fieldServicePort.requestFieldService).toHaveBeenCalledWith(
      expect.objectContaining({
        ticketId: 'ticket-002',
        linkId: expect.any(String),
        tenantId: 'tenant-001',
        schemaName: 'tenant_001',
      }),
    );
    expect(timelineService.recordWithManager).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        eventType: TicketTimelineEventType.FIELD_SERVICE_REQUESTED,
      }),
    );
    // sec-eng C-1: el payload queda en Redis; solo ids, nunca asunto ni notas.
    const payload = fieldServicePort.requestFieldService.mock.calls[0]![0] as unknown as Record<
      string,
      unknown
    >;
    expect(Object.keys(payload).sort()).toEqual(
      ['linkId', 'requestedByUserId', 'schemaName', 'tenantId', 'ticketId'].sort(),
    );
    expect(JSON.stringify(payload)).not.toMatch(/Revisar nodo|Visita técnica/);
    const savedLink = saveMock.mock.calls.find(([entity]) => entity === TicketWorkOrderLink);
    expect(savedLink?.[1]).toEqual(expect.objectContaining({ id: payload.linkId }));
  });

  it('links a logical work order without reading WFM tables', async () => {
    const updateMock = jest.fn().mockResolvedValue({ affected: 1 });

    mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schemaName, fn) => {
      const mockQr = {
        manager: {
          findOne: jest.fn().mockResolvedValue({
            id: 'ticket-003',
            tenantId: 'tenant-001',
            assignedUserId: actor.sub,
          }),
          create: jest.fn().mockImplementation((_entity, payload) => payload),
          save: jest.fn().mockResolvedValue(undefined),
          update: updateMock,
          findOneByOrFail: jest.fn().mockResolvedValue({
            id: 'ticket-003',
            workOrderId: '550e8400-e29b-41d4-a716-446655440999',
          }),
        },
      };
      return fn(mockQr as any);
    });

    const result = await service.linkWorkOrder(
      'ticket-003',
      {
        workOrderId: '550e8400-e29b-41d4-a716-446655440999',
        notes: 'OT creada desde WFM',
      },
      actor,
    );

    expect(updateMock).toHaveBeenCalledWith(
      expect.anything(),
      { id: 'ticket-003', tenantId: 'tenant-001' },
      expect.objectContaining({
        workOrderId: '550e8400-e29b-41d4-a716-446655440999',
      }),
    );
    expect(timelineService.recordWithManager).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        eventType: TicketTimelineEventType.WORK_ORDER_LINKED,
      }),
    );
    expect(result).toEqual(
      expect.objectContaining({
        workOrderId: '550e8400-e29b-41d4-a716-446655440999',
      }),
    );
  });

  it('rejects field service requests from invalid states', async () => {
    mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schemaName, fn) => {
      const mockQr = {
        manager: {
          findOne: jest.fn().mockResolvedValue({
            id: 'ticket-004',
            tenantId: 'tenant-001',
            assignedUserId: actor.sub,
            status: TicketStatus.OPEN,
          }),
        },
      };
      return fn(mockQr as any);
    });

    await expect(
      service.requestFieldService('ticket-004', { notes: 'No aplica' }, actor, 'ALL'),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects a general invalid status transition', async () => {
    mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schemaName, fn) => {
      const mockQr = {
        manager: {
          findOne: jest.fn().mockResolvedValue({
            id: 'ticket-invalid-transition',
            tenantId: 'tenant-001',
            type: TicketType.CUSTOMER_INCIDENT,
            status: TicketStatus.OPEN,
            assignedUserId: actor.sub,
          }),
        },
      };
      return fn(mockQr as any);
    });

    await expect(
      service.transitionStatus(
        'ticket-invalid-transition',
        { status: TicketStatus.CLOSED, notes: 'No puede cerrarse desde abierto' },
        actor,
        'ALL',
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects access to tickets not assigned to a contractor', async () => {
    const contractorActor: JwtPayload = {
      ...actor,
      sub: 'contractor-001',
      email: 'contractor@example.test',
      role: UserRole.CONTRACTOR,
      jti: 'jti-contractor',
    };

    mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schemaName, fn) => {
      const mockQr = {
        manager: {
          findOne: jest.fn().mockResolvedValue({
            id: 'ticket-owned-by-other',
            tenantId: 'tenant-001',
            assignedUserId: 'contractor-999',
          }),
        },
      };
      return fn(mockQr as any);
    });

    await expect(
      service.getById('ticket-owned-by-other', contractorActor, 'ASSIGNED'),
    ).rejects.toThrow(ForbiddenException);
  });

  describe('RESOLVED state validation', () => {
    it('rejects transition to RESOLVED without notes', async () => {
      await expect(
        service.transitionStatus(
          'ticket-005',
          { status: TicketStatus.RESOLVED, notes: null },
          actor,
          'ALL',
        ),
      ).rejects.toThrow();
    });

    it('rejects transition to RESOLVED with empty notes', async () => {
      await expect(
        service.transitionStatus(
          'ticket-005',
          { status: TicketStatus.RESOLVED, notes: '   ' },
          actor,
          'ALL',
        ),
      ).rejects.toThrow();
    });

    it('accepts transition to RESOLVED with valid notes', async () => {
      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schemaName, fn) => {
        const mockQr = {
          manager: {
            findOne: jest.fn().mockResolvedValue({
              id: 'ticket-005',
              tenantId: 'tenant-001',
              type: TicketType.CUSTOMER_INCIDENT,
              status: TicketStatus.IN_PROGRESS,
              assignedUserId: actor.sub,
              createdAt: new Date('2026-05-10T10:00:00Z'),
              firstRespondedAt: new Date('2026-05-10T10:30:00Z'),
              resolvedAt: null,
              slaFirstResponseAt: null,
              slaResolveByAt: null,
            }),
            update: jest.fn(),
            findOneByOrFail: jest.fn().mockResolvedValue({
              id: 'ticket-005',
              status: TicketStatus.RESOLVED,
            }),
          },
        };
        return fn(mockQr as any);
      });

      const result = await service.transitionStatus(
        'ticket-005',
        { status: TicketStatus.RESOLVED, notes: 'Problema resuelto tras reinicio' },
        actor,
        'ALL',
      );

      expect(result).toEqual(
        expect.objectContaining({
          id: 'ticket-005',
          status: TicketStatus.RESOLVED,
        }),
      );
      expect(timelineService.recordWithManager).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          eventType: TicketTimelineEventType.STATUS_CHANGED,
          payload: expect.objectContaining({
            from: TicketStatus.IN_PROGRESS,
            to: TicketStatus.RESOLVED,
          }),
        }),
      );
    });
  });

  describe('PQR regulatory completion checks', () => {
    it('rejects PQR transition to RESOLVED when there is no open record and none is complete', async () => {
      pqrService.isPqrRecordComplete = jest.fn().mockResolvedValue(false);

      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schemaName, fn) => {
        const mockQr = {
          manager: {
            findOne: jest.fn().mockResolvedValue({
              id: 'ticket-pqr-001',
              tenantId: 'tenant-001',
              type: TicketType.PQR,
              status: TicketStatus.IN_PROGRESS,
              assignedUserId: actor.sub,
              createdAt: new Date('2026-05-10T10:00:00Z'),
              firstRespondedAt: new Date('2026-05-10T11:00:00Z'),
              resolvedAt: null,
              slaFirstResponseAt: null,
              slaResolveByAt: null,
            }),
          },
        };
        return fn(mockQr as any);
      });

      await expect(
        service.transitionStatus(
          'ticket-pqr-001',
          { status: TicketStatus.RESOLVED, notes: 'Respuesta enviada al usuario' },
          actor,
          'ALL',
        ),
      ).rejects.toThrow('No se puede cerrar un ticket PQR sin completar el registro regulatorio');
    });

    it('rejects PQR transition to CLOSED when record is incomplete', async () => {
      pqrService.isPqrRecordComplete = jest.fn().mockResolvedValue(false);

      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schemaName, fn) => {
        const mockQr = {
          manager: {
            findOne: jest.fn().mockResolvedValue({
              id: 'ticket-pqr-002',
              tenantId: 'tenant-001',
              type: TicketType.PQR,
              status: TicketStatus.RESOLVED,
              assignedUserId: actor.sub,
              createdAt: new Date('2026-05-10T10:00:00Z'),
              firstRespondedAt: new Date('2026-05-10T11:00:00Z'),
              resolvedAt: new Date('2026-05-12T14:00:00Z'),
              slaFirstResponseAt: null,
              slaResolveByAt: null,
            }),
          },
        };
        return fn(mockQr as any);
      });

      await expect(
        service.transitionStatus(
          'ticket-pqr-002',
          { status: TicketStatus.CLOSED, notes: 'Cierre final' },
          actor,
          'ALL',
        ),
      ).rejects.toThrow('No se puede cerrar un ticket PQR sin completar el registro regulatorio');
    });

    it('allows PQR transition to RESOLVED after reopening when a record is already complete', async () => {
      pqrService.isPqrRecordComplete = jest.fn().mockResolvedValue(true);

      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schemaName, fn) => {
        const mockQr = {
          manager: {
            findOne: jest.fn().mockResolvedValue({
              id: 'ticket-pqr-003',
              tenantId: 'tenant-001',
              type: TicketType.PQR,
              status: TicketStatus.IN_PROGRESS,
              assignedUserId: actor.sub,
              createdAt: new Date('2026-05-10T10:00:00Z'),
              firstRespondedAt: new Date('2026-05-10T11:00:00Z'),
              resolvedAt: null,
              slaFirstResponseAt: null,
              slaResolveByAt: null,
            }),
            update: jest.fn(),
            findOneByOrFail: jest.fn().mockResolvedValue({
              id: 'ticket-pqr-003',
              status: TicketStatus.RESOLVED,
            }),
          },
        };
        return fn(mockQr as any);
      });

      const result = await service.transitionStatus(
        'ticket-pqr-003',
        { status: TicketStatus.RESOLVED, notes: 'PQR atendida satisfactoriamente' },
        actor,
        'ALL',
      );

      expect(result).toEqual(
        expect.objectContaining({
          id: 'ticket-pqr-003',
          status: TicketStatus.RESOLVED,
        }),
      );
      expect(pqrService.isPqrRecordComplete).toHaveBeenCalledWith(
        expect.anything(),
        'ticket-pqr-003',
        'tenant-001',
      );
    });

    it('completes the open PQR record with the resolution note when resolving', async () => {
      pqrService.completeOpenRecord = jest.fn().mockResolvedValue(1);
      pqrService.isPqrRecordComplete = jest.fn().mockResolvedValue(false);

      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schemaName, fn) => {
        const mockQr = {
          manager: {
            findOne: jest.fn().mockResolvedValue({
              id: 'ticket-pqr-004',
              tenantId: 'tenant-001',
              type: TicketType.PQR,
              status: TicketStatus.IN_PROGRESS,
              assignedUserId: actor.sub,
              createdAt: new Date('2026-05-10T10:00:00Z'),
              firstRespondedAt: new Date('2026-05-10T11:00:00Z'),
              resolvedAt: null,
              slaFirstResponseAt: null,
              slaResolveByAt: null,
            }),
            update: jest.fn(),
            findOneByOrFail: jest.fn().mockResolvedValue({
              id: 'ticket-pqr-004',
              status: TicketStatus.RESOLVED,
            }),
          },
        };
        return fn(mockQr as any);
      });

      await service.transitionStatus(
        'ticket-pqr-004',
        { status: TicketStatus.RESOLVED, notes: 'Respuesta al usuario' },
        actor,
        'ALL',
      );

      expect(pqrService.completeOpenRecord).toHaveBeenCalledWith(
        expect.anything(),
        'ticket-pqr-004',
        'tenant-001',
        { resolvedAt: expect.any(Date), notes: 'Respuesta al usuario' },
      );
      expect(pqrService.isPqrRecordComplete).not.toHaveBeenCalled();
    });
  });

  describe('PQR business day deadline calculation', () => {
    it('PQR tickets are created with business-day deadline', async () => {
      const createdAt = new Date('2026-05-12T14:30:00Z'); // Martes
      slaService.calculatePqrDeadline = jest.fn().mockReturnValue(new Date('2026-06-02T14:30:00Z'));

      const createMock = jest.fn((_entity, payload) => payload);
      const saveMock = jest.fn().mockImplementation(async (_entity, payload) => ({
        id: 'ticket-pqr-100',
        ...payload,
      }));

      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schemaName, fn) => {
        const mockQr = {
          manager: {
            createQueryBuilder: () => ({
              select: jest.fn().mockReturnThis(),
              from: jest.fn().mockReturnThis(),
              where: jest.fn().mockReturnThis(),
              andWhere: jest.fn().mockReturnThis(),
              getRawOne: jest.fn().mockResolvedValue({ count: '0' }),
            }),
            create: createMock,
            save: saveMock,
            update: jest.fn(),
          },
        };
        return fn(mockQr as any);
      });

      await service.create(
        {
          type: TicketType.PQR,
          subject: 'Queja regulatoria CRC',
          requesterType: TicketRequesterType.SUBSCRIBER,
        },
        actor,
      );

      expect(slaService.calculatePqrDeadline).toHaveBeenCalledWith(expect.any(Date), {
        saturdayIsBusinessDay: false,
      });
      expect(pqrService.createInitialPqrRecord).toHaveBeenCalledWith(
        expect.anything(),
        'ticket-pqr-100',
        'tenant-001',
        expect.any(Date),
      );
    });

    describe('CUN (spec 2026-11-29 §3.1)', () => {
      function mockCreateTransaction(ticketId: string) {
        const manager = {
          createQueryBuilder: () => ({
            select: jest.fn().mockReturnThis(),
            from: jest.fn().mockReturnThis(),
            where: jest.fn().mockReturnThis(),
            andWhere: jest.fn().mockReturnThis(),
            getRawOne: jest.fn().mockResolvedValue({ count: '0' }),
          }),
          create: jest.fn((_entity, payload) => payload),
          save: jest.fn(async (_entity, payload) => ({ id: ticketId, ...payload })),
          update: jest.fn(),
        };
        mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schemaName, fn) =>
          fn({ manager } as never),
        );
        return manager;
      }

      it('reserva el CUN en la transacción que crea la PQR y lo devuelve', async () => {
        const manager = mockCreateTransaction('ticket-pqr-cun');

        const result = await service.create(
          {
            type: TicketType.PQR,
            subject: 'PQR',
            requesterType: TicketRequesterType.INTERNAL_USER,
          },
          actor,
        );

        expect(pqrCunService.reserve).toHaveBeenCalledWith(
          manager,
          'tenant-001',
          'ticket-pqr-cun',
          expect.any(Date),
          '0042',
        );
        expect(result).toEqual(
          expect.objectContaining({ pqrCun: '0042260000000001', pqrCunYear: 2026, pqrCunSeq: 1 }),
        );
      });

      it('lee el IO antes de abrir la transacción, no con el contador bloqueado', async () => {
        mockCreateTransaction('ticket-pqr-cun-order');

        await service.create(
          {
            type: TicketType.PQR,
            subject: 'PQR',
            requesterType: TicketRequesterType.INTERNAL_USER,
          },
          actor,
        );

        expect(pqrCunService.operatorCode).toHaveBeenCalledWith('tenant-001');
        expect(pqrCunService.operatorCode.mock.invocationCallOrder.at(-1)).toBeLessThan(
          mockRunInTenantSchema.mock.invocationCallOrder.at(-1)!,
        );
      });

      it('no reserva CUN para un ticket que no es PQR', async () => {
        mockCreateTransaction('ticket-incident');

        await service.create(
          {
            type: TicketType.CUSTOMER_INCIDENT,
            subject: 'Falla',
            requesterType: TicketRequesterType.INTERNAL_USER,
          },
          actor,
        );

        expect(pqrCunService.reserve).not.toHaveBeenCalled();
        expect(pqrCunService.operatorCode).not.toHaveBeenCalled();
      });
    });
  });

  describe('fecha de presentación de la PQR (spec 2026-11-29 §3.2)', () => {
    const realSla = new SlaService({} as never, {} as never);
    const noSaturday = { saturdayIsBusinessDay: false };
    const pqrInput = (extra: Record<string, unknown> = {}) => ({
      type: TicketType.PQR,
      subject: 'PQR',
      requesterType: TicketRequesterType.INTERNAL_USER,
      ...extra,
    });

    beforeEach(() => {
      slaService.calculatePqrDeadline = jest.fn((receivedAt: Date, calendar: PqrBusinessCalendar) =>
        realSla.calculatePqrDeadline(receivedAt, calendar),
      );
      pqrService.moveInitialDeadline = jest.fn().mockResolvedValue(undefined);
      mockRunInTenantSchema.mockClear();
    });

    function mockCreateTransaction(ticketId: string) {
      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schemaName, fn) =>
        fn({
          manager: {
            createQueryBuilder: () => ({
              select: jest.fn().mockReturnThis(),
              from: jest.fn().mockReturnThis(),
              where: jest.fn().mockReturnThis(),
              andWhere: jest.fn().mockReturnThis(),
              getRawOne: jest.fn().mockResolvedValue({ count: '0' }),
            }),
            create: jest.fn((_entity, payload) => payload),
            save: jest.fn(async (_entity, payload) => ({ id: ticketId, ...payload })),
            update: jest.fn(),
          },
        } as never),
      );
    }

    /** Transacción de la corrección: el ticket guardado refleja los `update`. */
    function mockStoredTicket(stored: Record<string, unknown>) {
      const ticket = { ...stored };
      const update = jest.fn(async (_entity, _where, changes: Record<string, unknown>) => {
        Object.assign(ticket, changes);
      });
      const manager = {
        findOne: jest.fn().mockResolvedValue({ ...stored }),
        update,
        findOneByOrFail: jest.fn(async () => ticket),
      };
      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schemaName, fn) =>
        fn({ manager } as never),
      );
      return { manager, update };
    }

    const openPqr = {
      id: 'ticket-pqr-201',
      tenantId: 'tenant-001',
      type: TicketType.PQR,
      status: TicketStatus.IN_PROGRESS,
      createdAt: new Date(Date.now() - 60_000),
      pqrReceivedAt: new Date(Date.now() - 60_000),
      slaResolveByAt: new Date('2026-12-22T04:59:59.999Z'),
      slaFirstResponseAt: null,
      firstRespondedAt: null,
      resolvedAt: null,
      assignedUserId: null,
    };

    it('la PQR sin fecha de presentación la toma de la creación y fija el plazo en el ticket', async () => {
      mockCreateTransaction('ticket-pqr-200');

      const t = await service.create(pqrInput(), actor);

      expect(t.pqrReceivedAt).toEqual(t.createdAt);
      expect(t.slaResolveByAt).toEqual(realSla.calculatePqrDeadline(t.createdAt, noSaturday));
      expect(pqrService.createInitialPqrRecord).toHaveBeenCalledWith(
        expect.anything(),
        'ticket-pqr-200',
        'tenant-001',
        t.slaResolveByAt,
      );
      expect(timelineService.recordWithManager).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          eventType: TicketTimelineEventType.PQR_DEADLINE_SET,
          payload: {
            receivedAt: t.createdAt.toISOString(),
            deadlineAt: t.slaResolveByAt!.toISOString(),
          },
        }),
      );
    });

    it('acepta una fecha de presentación anterior con justificación y la deja en el historial', async () => {
      mockCreateTransaction('ticket-pqr-201');
      const receivedAt = new Date(Date.now() - 3 * 86_400_000).toISOString();

      const t = await service.create(
        pqrInput({
          pqrReceivedAt: receivedAt,
          pqrReceivedAtReason: 'Llegó por oficina el viernes',
        }),
        actor,
      );

      expect(t.pqrReceivedAt?.toISOString()).toBe(receivedAt);
      expect(t.createdAt.getTime()).toBeGreaterThan(t.pqrReceivedAt!.getTime());
      expect(t.slaResolveByAt).toEqual(
        realSla.calculatePqrDeadline(new Date(receivedAt), noSaturday),
      );
      expect(timelineService.recordWithManager).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          eventType: TicketTimelineEventType.PQR_DEADLINE_SET,
          payload: expect.objectContaining({ receivedAt, reason: 'Llegó por oficina el viernes' }),
        }),
      );
    });

    it('rechaza una fecha futura, una anterior sin justificación y la fecha en un ticket que no es PQR', async () => {
      const future = new Date(Date.now() + 3_600_000).toISOString();
      await expect(
        service.create(
          pqrInput({ pqrReceivedAt: future, pqrReceivedAtReason: 'Fecha errada' }),
          actor,
        ),
      ).rejects.toThrow(/futura/u);
      const past = new Date(Date.now() - 86_400_000).toISOString();
      await expect(service.create(pqrInput({ pqrReceivedAt: past }), actor)).rejects.toThrow(
        /justific/u,
      );
      await expect(
        service.create(
          pqrInput({
            type: TicketType.CUSTOMER_INCIDENT,
            pqrReceivedAt: past,
            pqrReceivedAtReason: 'No aplica aquí',
          }),
          actor,
        ),
      ).rejects.toThrow(/solo aplica a una PQR/u);
      await expect(
        service.create(pqrInput({ pqrReceivedAtReason: 'Sin fecha que justificar' }), actor),
      ).rejects.toThrow('La justificación solo aplica si cambias la fecha de presentación.');
      expect(mockRunInTenantSchema).not.toHaveBeenCalled();
    });

    it('un ticket que no es PQR no lleva fecha de presentación ni evento de plazo', async () => {
      mockCreateTransaction('ticket-incident-200');

      const t = await service.create(
        pqrInput({ type: TicketType.CUSTOMER_INCIDENT, subject: 'Falla' }),
        actor,
      );

      expect(t.pqrReceivedAt).toBeNull();
      expect(timelineService.recordWithManager).not.toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ eventType: TicketTimelineEventType.PQR_DEADLINE_SET }),
      );
    });

    it('con el sábado abierto en el horario de la empresa, el plazo lo cuenta como hábil (spec §3.7)', async () => {
      pqrBusinessDays.isSaturdayBusinessDay.mockResolvedValue(true);
      mockCreateTransaction('ticket-pqr-202');

      const t = await service.create(pqrInput(), actor);

      expect(pqrBusinessDays.isSaturdayBusinessDay).toHaveBeenCalledWith({
        tenantId: 'tenant-001',
        schemaName: 'tenant_001',
      });
      expect(t.slaResolveByAt).toEqual(
        realSla.calculatePqrDeadline(t.createdAt, { saturdayIsBusinessDay: true }),
      );
    });

    it('la corrección de la fecha recalcula con el sábado de la empresa', async () => {
      pqrBusinessDays.isSaturdayBusinessDay.mockResolvedValue(true);
      const { manager } = mockStoredTicket(openPqr);
      const receivedAt = new Date(Date.now() - 5 * 86_400_000).toISOString();

      await service.correctPqrReceivedAt(
        openPqr.id,
        { receivedAt, reason: 'Fecha del radicado físico' },
        adminActor,
      );

      expect(pqrService.moveInitialDeadline).toHaveBeenCalledWith(
        manager,
        openPqr.id,
        'tenant-001',
        realSla.calculatePqrDeadline(new Date(receivedAt), { saturdayIsBusinessDay: true }),
      );
    });

    it('un ticket que no es PQR no consulta el horario de la empresa', async () => {
      mockCreateTransaction('ticket-inc-203');

      await service.create({ ...pqrInput(), type: TicketType.CUSTOMER_INCIDENT }, actor);

      expect(pqrBusinessDays.isSaturdayBusinessDay).not.toHaveBeenCalled();
    });

    describe('carrera con el cambio del sábado (spec §3.7)', () => {
      const shortened = {
        slaResolveByAt: new Date('2026-12-19T04:59:59.999Z'),
        slaBreachStatus: SlaBreachStatus.OK,
      };

      it('si el sábado se abrió mientras se guardaba, acorta la PQR recién creada', async () => {
        pqrBusinessDays.isSaturdayBusinessDay
          .mockResolvedValueOnce(false)
          .mockResolvedValueOnce(true);
        deadlineShorten.shortenTicket.mockResolvedValue(shortened);
        mockCreateTransaction('ticket-pqr-210');

        const t = await service.create(pqrInput(), actor);

        expect(deadlineShorten.shortenTicket).toHaveBeenCalledWith(
          { tenantId: 'tenant-001', schemaName: 'tenant_001', ticketId: 'ticket-pqr-210' },
          { saturdayIsBusinessDay: true },
        );
        expect(t.slaResolveByAt).toEqual(shortened.slaResolveByAt);
      });

      it('si el sábado sigue cerrado, no toca la PQR', async () => {
        mockCreateTransaction('ticket-pqr-211');

        await service.create(pqrInput(), actor);

        expect(pqrBusinessDays.isSaturdayBusinessDay).toHaveBeenCalledTimes(2);
        expect(deadlineShorten.shortenTicket).not.toHaveBeenCalled();
      });

      it('si ya se usó el sábado hábil, no vuelve a leer el horario', async () => {
        pqrBusinessDays.isSaturdayBusinessDay.mockResolvedValue(true);
        mockCreateTransaction('ticket-pqr-212');

        await service.create(pqrInput(), actor);

        expect(pqrBusinessDays.isSaturdayBusinessDay).toHaveBeenCalledTimes(1);
        expect(deadlineShorten.shortenTicket).not.toHaveBeenCalled();
      });

      it('un fallo al acortar solo deja registro y no rompe la creación', async () => {
        const logError = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
        pqrBusinessDays.isSaturdayBusinessDay
          .mockResolvedValueOnce(false)
          .mockResolvedValueOnce(true);
        deadlineShorten.shortenTicket.mockRejectedValue(new Error('bloqueo'));
        mockCreateTransaction('ticket-pqr-213');

        await expect(service.create(pqrInput(), actor)).resolves.toMatchObject({
          id: 'ticket-pqr-213',
        });
        expect(logError).toHaveBeenCalledWith(
          expect.stringContaining('pqr_saturday_reconcile_failed tenantId=tenant-001'),
        );
        logError.mockRestore();
      });

      it('la corrección de la fecha también acorta si el sábado se abrió en medio', async () => {
        pqrBusinessDays.isSaturdayBusinessDay
          .mockResolvedValueOnce(false)
          .mockResolvedValueOnce(true);
        deadlineShorten.shortenTicket.mockResolvedValue(shortened);
        mockStoredTicket(openPqr);

        const updated = await service.correctPqrReceivedAt(
          openPqr.id,
          {
            receivedAt: new Date(Date.now() - 86_400_000).toISOString(),
            reason: 'Fecha del radicado físico',
          },
          adminActor,
        );

        expect(deadlineShorten.shortenTicket).toHaveBeenCalledWith(
          { tenantId: 'tenant-001', schemaName: 'tenant_001', ticketId: openPqr.id },
          { saturdayIsBusinessDay: true },
        );
        expect(updated.slaResolveByAt).toEqual(shortened.slaResolveByAt);
      });
    });

    it('el administrador corrige la fecha, se recalcula el plazo y queda en el historial', async () => {
      const { manager, update } = mockStoredTicket(openPqr);
      const receivedAt = new Date(Date.now() - 5 * 86_400_000).toISOString();

      const updated = await service.correctPqrReceivedAt(
        openPqr.id,
        { receivedAt, reason: 'Fecha del radicado físico' },
        adminActor,
      );

      const expectedDeadline = realSla.calculatePqrDeadline(new Date(receivedAt), noSaturday);
      expect(updated.pqrReceivedAt?.toISOString()).toBe(receivedAt);
      expect(updated.slaResolveByAt).toEqual(expectedDeadline);
      expect(update).toHaveBeenCalledWith(
        expect.anything(),
        { id: openPqr.id, tenantId: 'tenant-001' },
        expect.objectContaining({ slaBreachStatus: SlaBreachStatus.OK }),
      );
      expect(manager.findOne).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ where: { id: openPqr.id, tenantId: 'tenant-001' } }),
      );
      expect(pqrService.moveInitialDeadline).toHaveBeenCalledWith(
        manager,
        openPqr.id,
        'tenant-001',
        expectedDeadline,
      );
      expect(timelineService.recordWithManager).toHaveBeenCalledWith(
        manager,
        expect.objectContaining({
          eventType: TicketTimelineEventType.PQR_DEADLINE_SET,
          actorUserId: adminActor.sub,
          payload: {
            previousReceivedAt: openPqr.pqrReceivedAt.toISOString(),
            previousDeadlineAt: openPqr.slaResolveByAt.toISOString(),
            receivedAt,
            deadlineAt: expectedDeadline.toISOString(),
            reason: 'Fecha del radicado físico',
          },
        }),
      );
    });

    it('corrige una PQR resuelta y mueve también su registro (spec §3.2.2)', async () => {
      const { manager } = mockStoredTicket({
        ...openPqr,
        status: TicketStatus.RESOLVED,
        resolvedAt: new Date('2026-12-01T15:00:00Z'),
      });
      const receivedAt = new Date(Date.now() - 2 * 86_400_000).toISOString();

      await service.correctPqrReceivedAt(
        openPqr.id,
        { receivedAt, reason: 'Fecha del radicado físico' },
        adminActor,
      );

      expect(pqrService.moveInitialDeadline).toHaveBeenCalledWith(
        manager,
        openPqr.id,
        'tenant-001',
        realSla.calculatePqrDeadline(new Date(receivedAt), noSaturday),
      );
    });

    it('no corrige una PQR cerrada o cancelada, un ticket que no es PQR ni uno inexistente', async () => {
      const validBody = {
        receivedAt: new Date(Date.now() - 86_400_000).toISOString(),
        reason: 'Fecha del radicado físico',
      };

      for (const status of [TicketStatus.CLOSED, TicketStatus.CANCELLED]) {
        mockStoredTicket({ ...openPqr, status });
        await expect(
          service.correctPqrReceivedAt(openPqr.id, validBody, adminActor),
        ).rejects.toMatchObject({
          status: 409,
          response: expect.objectContaining({ code: 'TICKET_CLOSED_READ_ONLY' }),
        });
      }

      mockStoredTicket({ ...openPqr, type: TicketType.CUSTOMER_INCIDENT, pqrReceivedAt: null });
      await expect(service.correctPqrReceivedAt(openPqr.id, validBody, adminActor)).rejects.toThrow(
        /PQR/u,
      );

      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schemaName, fn) =>
        fn({ manager: { findOne: jest.fn().mockResolvedValue(null) } } as never),
      );
      await expect(service.correctPqrReceivedAt(openPqr.id, validBody, adminActor)).rejects.toThrow(
        /no encontrado/u,
      );

      expect(pqrService.moveInitialDeadline).not.toHaveBeenCalled();
      expect(timelineService.recordWithManager).not.toHaveBeenCalled();
    });

    it('no corrige a una fecha posterior al registro ni a la misma fecha vigente', async () => {
      const stored = {
        ...openPqr,
        createdAt: new Date('2026-11-30T15:00:00Z'),
        pqrReceivedAt: new Date('2026-11-27T15:00:00Z'),
      };

      mockStoredTicket(stored);
      await expect(
        service.correctPqrReceivedAt(
          openPqr.id,
          { receivedAt: '2026-11-30T15:00:01Z', reason: 'Fecha del radicado físico' },
          adminActor,
        ),
      ).rejects.toThrow('La fecha de presentación no puede ser posterior al registro.');

      mockStoredTicket(stored);
      await expect(
        service.correctPqrReceivedAt(
          openPqr.id,
          { receivedAt: '2026-11-27T15:00:00Z', reason: 'Fecha del radicado físico' },
          adminActor,
        ),
      ).rejects.toThrow('Es la fecha que ya tiene la PQR.');

      // Sin presentación guardada vale el registro: corregir a esa misma fecha tampoco cambia nada.
      mockStoredTicket({ ...stored, pqrReceivedAt: null });
      await expect(
        service.correctPqrReceivedAt(
          openPqr.id,
          { receivedAt: '2026-11-30T15:00:00Z', reason: 'Fecha del radicado físico' },
          adminActor,
        ),
      ).rejects.toThrow('Es la fecha que ya tiene la PQR.');

      expect(pqrService.moveInitialDeadline).not.toHaveBeenCalled();
      expect(timelineService.recordWithManager).not.toHaveBeenCalled();
    });

    it('transitionStatus lee el ticket con bloqueo de fila: no compite con una corrección', async () => {
      const { manager } = mockStoredTicket({ ...openPqr, assignedUserId: actor.sub });

      await service.transitionStatus(
        openPqr.id,
        { status: TicketStatus.PENDING_CUSTOMER },
        actor,
        'ALL',
      );

      expect(manager.findOne).toHaveBeenCalledWith(expect.anything(), {
        where: { id: openPqr.id, tenantId: 'tenant-001' },
        lock: { mode: 'pessimistic_write' },
      });
    });

    it('una fecha de presentación con formato inválido responde en español', async () => {
      await expect(
        service.create(
          pqrInput({ pqrReceivedAt: '27/11/2026', pqrReceivedAtReason: 'Radicado físico' }),
          actor,
        ),
      ).rejects.toThrow('Fecha de presentación inválida.');
      await expect(
        service.correctPqrReceivedAt(
          openPqr.id,
          { receivedAt: 'ayer', reason: 'Fecha del radicado físico' },
          adminActor,
        ),
      ).rejects.toThrow('Fecha de presentación inválida.');
    });

    it('rechaza la corrección sin justificación o con fecha futura antes de abrir la transacción', async () => {
      await expect(
        service.correctPqrReceivedAt(
          openPqr.id,
          { receivedAt: new Date().toISOString(), reason: '' },
          adminActor,
        ),
      ).rejects.toThrow();
      await expect(
        service.correctPqrReceivedAt(
          openPqr.id,
          {
            receivedAt: new Date(Date.now() + 3_600_000).toISOString(),
            reason: 'Fecha del radicado físico',
          },
          adminActor,
        ),
      ).rejects.toThrow(/futura/u);
      expect(mockRunInTenantSchema).not.toHaveBeenCalled();
    });
  });

  describe('findOrCreateInstallationTicket', () => {
    const dto = {
      expedienteId: 'exp-uuid-0001-0000-000000000001',
      expedienteFullName: 'Juan Pérez López',
    };
    const actorUserId = 'support-001';

    it('debe reutilizar ticket abierto existente', async () => {
      const existingTicket = {
        id: 'ticket-existing-001',
        type: TicketType.OPERATIONAL_TASK,
        subjectType: TicketSubjectType.EXPEDIENTE,
        subjectRefId: dto.expedienteId,
        status: TicketStatus.OPEN,
      };

      const findOneMock = jest.fn().mockResolvedValue(existingTicket);
      const createMock = jest.fn();
      const saveMock = jest.fn();

      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schemaName, fn) => {
        const mockQr = {
          manager: {
            findOne: findOneMock,
            create: createMock,
            save: saveMock,
          },
        };
        return fn(mockQr as any);
      });

      const result = await service.findOrCreateInstallationTicket(dto, actorUserId);

      expect(result).toEqual({ ticket: existingTicket, created: false });
      expect(findOneMock).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          where: expect.objectContaining({
            subjectRefId: dto.expedienteId,
            type: TicketType.OPERATIONAL_TASK,
            subjectType: TicketSubjectType.EXPEDIENTE,
          }),
        }),
      );
      expect(createMock).not.toHaveBeenCalled();
      expect(saveMock).not.toHaveBeenCalled();
    });

    it('debe crear ticket nuevo si no existe ninguno abierto', async () => {
      const generatedTicketNumber = 'TK-20250101-001';
      const savedTicket = {
        id: 'ticket-new-001',
        ticketNumber: generatedTicketNumber,
        type: TicketType.OPERATIONAL_TASK,
        subjectType: TicketSubjectType.EXPEDIENTE,
        subjectRefId: dto.expedienteId,
        status: TicketStatus.OPEN,
        subject: `Instalación — ${dto.expedienteFullName}`,
        queueName: TicketQueue.OPERATIONS,
        requesterType: TicketRequesterType.INTERNAL_USER,
        source: TicketSource.INTERNAL,
        priority: TicketPriority.NORMAL,
        createdByUserId: actorUserId,
      };

      const findOneMock = jest.fn().mockResolvedValue(null);
      const createMock = jest.fn((_entity, payload) => payload);
      const saveMock = jest.fn().mockResolvedValue(savedTicket);

      // Mock de createQueryBuilder para generateTicketNumber
      const getRawOneMock = jest.fn().mockResolvedValue({ count: '0' });
      const qbMock = {
        select: jest.fn().mockReturnThis(),
        from: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getRawOne: getRawOneMock,
      };
      const createQueryBuilderMock = jest.fn().mockReturnValue(qbMock);

      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schemaName, fn) => {
        const mockQr = {
          manager: {
            findOne: findOneMock,
            create: createMock,
            save: saveMock,
            createQueryBuilder: createQueryBuilderMock,
          },
        };
        return fn(mockQr as any);
      });

      const result = await service.findOrCreateInstallationTicket(dto, actorUserId);

      expect(result).toEqual({ ticket: savedTicket, created: true });
      expect(createMock).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          type: TicketType.OPERATIONAL_TASK,
          subjectType: TicketSubjectType.EXPEDIENTE,
          subjectRefId: dto.expedienteId,
          ticketNumber: expect.stringMatching(/^TK-\d{8}-\d{3}$/),
          queueName: TicketQueue.OPERATIONS,
          requesterType: TicketRequesterType.INTERNAL_USER,
          source: TicketSource.INTERNAL,
          status: TicketStatus.OPEN,
          priority: TicketPriority.NORMAL,
          createdByUserId: actorUserId,
        }),
      );
      expect(saveMock).toHaveBeenCalled();
    });
  });
  it('D-BT-7 rechaza el ticket antes de escribir si CRM informa titular anonimizado', async () => {
    const conflict = new Error('titular anonimizado');
    crmSubscriberReadPort.assertWritableReferences.mockRejectedValueOnce(conflict);
    mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) =>
      fn({ manager: {} } as never),
    );
    await expect(
      service.create(
        {
          type: TicketType.CUSTOMER_INCIDENT,
          source: TicketSource.MANUAL,
          subject: 'Sonda',
          requesterType: TicketRequesterType.SUBSCRIBER,
          requesterRefId: 'subscriber',
        } as never,
        actor,
      ),
    ).rejects.toBe(conflict);
    expect(crmSubscriberReadPort.assertWritableReferences).toHaveBeenCalled();
  });
  it('D-BT-7 el creador automático de instalación también consulta CRM antes de escribir', async () => {
    const conflict = new Error('titular anonimizado');
    crmSubscriberReadPort.assertWritableReferences.mockRejectedValueOnce(conflict);
    mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) =>
      fn({ manager: { findOne: jest.fn().mockResolvedValue(null) } } as never),
    );
    await expect(
      service.findOrCreateInstallationTicket(
        { expedienteId: 'expediente', expedienteFullName: 'Sonda titular' },
        actor.sub,
      ),
    ).rejects.toBe(conflict);
    expect(crmSubscriberReadPort.assertWritableReferences).toHaveBeenCalledWith(
      [{ type: 'EXPEDIENTE', id: 'expediente' }],
      expect.anything(),
    );
  });

  describe('D-BT-7 ampliado (B5-R): escrituras sobre ticket existente', () => {
    const storedTicket = {
      id: 'ticket-b5r-001',
      type: TicketType.CUSTOMER_INCIDENT,
      status: TicketStatus.IN_PROGRESS,
      requesterType: TicketRequesterType.SUBSCRIBER,
      requesterRefId: 'subscriber-b5r-001',
      subjectType: TicketSubjectType.SUBSCRIBER,
      subjectRefId: 'subscriber-b5r-001',
      assignedUserId: 'support-001',
    };
    const expectedRefs = [
      { type: 'SUBSCRIBER', id: 'subscriber-b5r-001' },
      { type: 'SUBSCRIBER', id: 'subscriber-b5r-001' },
    ];

    it('update rechaza asunto y descripción contra titular suprimido sin escribir', async () => {
      const conflict = new Error('titular anonimizado');
      crmSubscriberReadPort.assertWritableReferences.mockRejectedValueOnce(conflict);
      const updateMock = jest.fn();
      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) =>
        fn({
          manager: {
            findOne: jest.fn().mockResolvedValue(storedTicket),
            update: updateMock,
            findOneByOrFail: jest.fn(),
          },
        } as never),
      );
      await expect(
        service.update(
          'ticket-b5r-001',
          { subject: 'Asunto tardío', description: 'Texto tardío' } as never,
          actor,
          'ALL',
        ),
      ).rejects.toBe(conflict);
      expect(crmSubscriberReadPort.assertWritableReferences).toHaveBeenCalledWith(
        expectedRefs,
        expect.anything(),
      );
      expect(updateMock).not.toHaveBeenCalled();
    });

    it('update valida el titular anterior y el nuevo en una sola llamada, antes de escribir', async () => {
      const conflict = new Error('titular anonimizado');
      crmSubscriberReadPort.assertWritableReferences.mockRejectedValueOnce(conflict);
      const updateMock = jest.fn();
      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) =>
        fn({
          manager: {
            findOne: jest.fn().mockResolvedValue(storedTicket),
            update: updateMock,
            findOneByOrFail: jest.fn(),
          },
        } as never),
      );
      await expect(
        service.update(
          'ticket-b5r-001',
          {
            requesterRefId: 'subscriber-b5r-002',
            subjectType: TicketSubjectType.EXPEDIENTE,
            subjectRefId: 'expediente-b5r-001',
          } as never,
          actor,
          'ALL',
        ),
      ).rejects.toBe(conflict);
      expect(crmSubscriberReadPort.assertWritableReferences).toHaveBeenCalledTimes(1);
      expect(crmSubscriberReadPort.assertWritableReferences).toHaveBeenCalledWith(
        [
          ...expectedRefs,
          { type: 'SUBSCRIBER', id: 'subscriber-b5r-002' },
          { type: 'EXPEDIENTE', id: 'expediente-b5r-001' },
        ],
        expect.anything(),
      );
      expect(updateMock).not.toHaveBeenCalled();
    });

    it('assign sin cambiar titulares valida solo el titular actual, en una llamada', async () => {
      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) =>
        fn({
          manager: {
            findOne: jest.fn().mockResolvedValue(storedTicket),
            update: jest.fn(),
            findOneByOrFail: jest.fn().mockResolvedValue(storedTicket),
          },
        } as never),
      );
      await service.assign(
        'ticket-b5r-001',
        { assignedUserId: '22222222-2222-4222-8222-222222222222' },
        actor,
      );
      expect(crmSubscriberReadPort.assertWritableReferences).toHaveBeenCalledTimes(1);
      expect(crmSubscriberReadPort.assertWritableReferences).toHaveBeenCalledWith(
        expectedRefs,
        expect.anything(),
      );
    });

    it('requestFieldService rechaza contra titular suprimido y no encola nada', async () => {
      const conflict = new Error('titular anonimizado');
      crmSubscriberReadPort.assertWritableReferences.mockRejectedValueOnce(conflict);
      const saveMock = jest.fn();
      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) =>
        fn({
          manager: {
            findOne: jest.fn().mockResolvedValue(storedTicket),
            create: jest.fn(),
            save: saveMock,
            update: jest.fn(),
          },
        } as never),
      );
      await expect(
        service.requestFieldService('ticket-b5r-001', {} as never, actor, 'ALL'),
      ).rejects.toBe(conflict);
      expect(crmSubscriberReadPort.assertWritableReferences).toHaveBeenCalledWith(
        expectedRefs,
        expect.anything(),
      );
      expect(saveMock).not.toHaveBeenCalled();
      expect(fieldServicePort.requestFieldService).not.toHaveBeenCalled();
    });

    it('linkWorkOrder rechaza las notas del vínculo contra titular suprimido', async () => {
      const conflict = new Error('titular anonimizado');
      crmSubscriberReadPort.assertWritableReferences.mockRejectedValueOnce(conflict);
      const saveMock = jest.fn();
      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) =>
        fn({
          manager: {
            findOne: jest.fn().mockResolvedValue(storedTicket),
            create: jest.fn(),
            save: saveMock,
            update: jest.fn(),
          },
        } as never),
      );
      await expect(
        service.linkWorkOrder(
          'ticket-b5r-001',
          { workOrderId: '00000000-0000-4000-8000-000000000001', notes: 'Nota tardía' } as never,
          actor,
        ),
      ).rejects.toBe(conflict);
      expect(crmSubscriberReadPort.assertWritableReferences).toHaveBeenCalledWith(
        expectedRefs,
        expect.anything(),
      );
      expect(saveMock).not.toHaveBeenCalled();
    });

    it('D-BT-7 transitionStatus con nota pasa a RESOLVED y luego a CLOSED con titular suprimido', async () => {
      crmSubscriberReadPort.assertWritableReferences.mockRejectedValue(
        new Error('no debe llamarse'),
      );
      const updateMock = jest.fn().mockResolvedValue(undefined);
      const resolvedTicket = { ...storedTicket, status: TicketStatus.RESOLVED };
      const closedTicket = { ...storedTicket, status: TicketStatus.CLOSED };
      mockRunInTenantSchema
        .mockImplementationOnce(async (_ds, _schema, fn) =>
          fn({
            manager: {
              findOne: jest.fn().mockResolvedValue(storedTicket),
              update: updateMock,
              findOneByOrFail: jest.fn().mockResolvedValue(resolvedTicket),
            },
          } as never),
        )
        .mockImplementationOnce(async (_ds, _schema, fn) =>
          fn({
            manager: {
              findOne: jest.fn().mockResolvedValue(resolvedTicket),
              update: updateMock,
              findOneByOrFail: jest.fn().mockResolvedValue(closedTicket),
            },
          } as never),
        );

      const resolved = await service.transitionStatus(
        'ticket-b5r-001',
        { status: TicketStatus.RESOLVED, notes: 'Servicio restablecido' } as never,
        actor,
        'ALL',
      );
      expect(resolved).toEqual(resolvedTicket);
      expect(updateMock).toHaveBeenNthCalledWith(
        1,
        expect.anything(),
        expect.anything(),
        expect.objectContaining({ status: TicketStatus.RESOLVED }),
      );

      const closed = await service.transitionStatus(
        'ticket-b5r-001',
        { status: TicketStatus.CLOSED } as never,
        actor,
        'ALL',
      );
      expect(closed).toEqual(closedTicket);
      expect(updateMock).toHaveBeenCalledTimes(2);
      expect(crmSubscriberReadPort.assertWritableReferences).not.toHaveBeenCalled();
    });

    it('transitionStatus sigue pudiendo cerrar el ticket de un titular suprimido', async () => {
      crmSubscriberReadPort.assertWritableReferences.mockRejectedValue(
        new Error('no debe llamarse'),
      );
      const updateMock = jest.fn().mockResolvedValue(undefined);
      const closedTicket = { ...storedTicket, status: TicketStatus.CLOSED };
      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) =>
        fn({
          manager: {
            findOne: jest
              .fn()
              .mockResolvedValue({ ...storedTicket, status: TicketStatus.RESOLVED }),
            update: updateMock,
            findOneByOrFail: jest.fn().mockResolvedValue(closedTicket),
          },
        } as never),
      );
      const result = await service.transitionStatus(
        'ticket-b5r-001',
        { status: TicketStatus.CLOSED } as never,
        actor,
        'ALL',
      );
      expect(result).toEqual(closedTicket);
      expect(updateMock).toHaveBeenCalled();
      expect(crmSubscriberReadPort.assertWritableReferences).not.toHaveBeenCalled();
    });
  });
  describe('assign() payload del historial (ASSIGNED / REASSIGNED)', () => {
    const NEW_USER = '22222222-2222-4222-8222-222222222222';

    function mockTicket(assignedUserId: string | null) {
      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schemaName, fn) => {
        const mockQr = {
          manager: {
            findOne: jest.fn().mockResolvedValue({
              id: 'ticket-010',
              tenantId: 'tenant-001',
              type: TicketType.CUSTOMER_INCIDENT,
              assignedUserId,
              status: TicketStatus.IN_PROGRESS,
              priority: TicketPriority.NORMAL,
              createdAt: new Date('2026-05-09T12:00:00Z'),
              firstRespondedAt: null,
              resolvedAt: null,
              slaFirstResponseAt: null,
              slaResolveByAt: null,
            }),
            update: jest.fn().mockResolvedValue({ affected: 1 }),
            findOneByOrFail: jest.fn().mockResolvedValue({ id: 'ticket-010' }),
          },
        };
        return fn(mockQr as any);
      });
    }

    function assignmentCall() {
      return timelineService.recordWithManager.mock.calls.find(([, event]: any[]) =>
        [TicketTimelineEventType.ASSIGNED, TicketTimelineEventType.REASSIGNED].includes(
          event.eventType,
        ),
      )?.[1];
    }

    it('records ASSIGNED with previous and new responsable only (sin nota)', async () => {
      mockTicket(null);
      await service.assign('ticket-010', { assignedUserId: NEW_USER }, adminActor);
      expect(assignmentCall()).toEqual({
        ticketId: 'ticket-010',
        tenantId: 'tenant-001',
        eventType: TicketTimelineEventType.ASSIGNED,
        payload: { previousAssignedUserId: null, assignedUserId: NEW_USER },
        actorUserId: adminActor.sub,
      });
    });

    it('records REASSIGNED with previous and new responsable only (sin nota)', async () => {
      mockTicket(actor.sub);
      await service.assign('ticket-010', { assignedUserId: NEW_USER }, actor);
      expect(assignmentCall()).toEqual({
        ticketId: 'ticket-010',
        tenantId: 'tenant-001',
        eventType: TicketTimelineEventType.REASSIGNED,
        payload: { previousAssignedUserId: actor.sub, assignedUserId: NEW_USER },
        actorUserId: actor.sub,
      });
    });

    it.each(['', '   ', null])('omits a blank note (%p) from the payload', async (note) => {
      mockTicket(actor.sub);
      await service.assign('ticket-010', { assignedUserId: NEW_USER, note } as any, actor);
      expect(assignmentCall()?.payload).toEqual({
        previousAssignedUserId: actor.sub,
        assignedUserId: NEW_USER,
      });
    });

    it('stores a trimmed note in the REASSIGNED payload (CA-6)', async () => {
      mockTicket(actor.sub);
      await service.assign(
        'ticket-010',
        { assignedUserId: NEW_USER, note: '  Pasa a NOC por caída del nodo  ' },
        actor,
      );
      expect(assignmentCall()?.payload).toEqual({
        previousAssignedUserId: actor.sub,
        assignedUserId: NEW_USER,
        note: 'Pasa a NOC por caída del nodo',
      });
    });

    it('stores the note in the ASSIGNED payload (CA-6)', async () => {
      mockTicket(null);
      await service.assign(
        'ticket-010',
        { assignedUserId: NEW_USER, note: 'Primer responsable' },
        adminActor,
      );
      expect(assignmentCall()?.payload).toEqual({
        previousAssignedUserId: null,
        assignedUserId: NEW_USER,
        note: 'Primer responsable',
      });
    });

    it('rejects a note over the length cap', async () => {
      await expect(
        service.assign('ticket-010', { assignedUserId: NEW_USER, note: 'x'.repeat(2001) }, actor),
      ).rejects.toThrow();
    });
  });
});
