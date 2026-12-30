import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { DataSource, QueryRunner } from 'typeorm';
import { runInTenantSchema, ScheduleRescheduleLog } from '@iwana/db';
import { AccessPermissionKey, ScheduleEventStatus, UserStatus, WfmWorkType } from '@iwana/shared';
import type { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import type { AuditService } from '../../audit/audit.service';
import type { CrmSubscriberReadPort } from '../../crm/ports/crm-subscriber-read.port';
import type { ExecutionOrderSchedulingPort } from '../../tasks/ports/execution-order-scheduling.port';
import type { UsersService } from '../../users/users.service';
import type { WfmTenantSettingsReadPort } from '../ports/wfm-tenant-settings-read.port';
import type { OperatingWindowResolverService } from '../services/operating-window-resolver.service';
import type { ScheduleConflictService } from '../services/schedule-conflict.service';
import { ScheduleEventsService } from '../services/schedule-events.service';
import type { WorkOrdersService } from '../services/work-orders.service';

jest.mock('@iwana/db', () => ({
  ...jest.requireActual('@iwana/db'),
  TenantContext: {
    getOrThrow: jest.fn().mockReturnValue({ tenantId: 'tenant-001', schemaName: 'tenant_001' }),
  },
  runInTenantSchema: jest.fn(),
}));

const EVENT_ID = '11111111-1111-4111-8111-111111111111';
const OWNER_ID = '22222222-2222-4222-8222-222222222222';
const OTHER_ID = '33333333-3333-4333-8333-333333333333';
const UPDATED_AT = '2026-06-01T07:00:00.123Z';

const actor: JwtPayload = {
  sub: OWNER_ID,
  email: 'hash-sha256-fixture',
  role: 'ADMIN',
  tenantId: 'tenant-001',
  schemaName: 'tenant_001',
  jti: 'jti-fixture',
  type: 'tenant',
};

const input = {
  scheduledStartAt: '2026-06-02T14:00:00.000Z',
  scheduledEndAt: '2026-06-02T16:00:00.000Z',
  reason: 'Solicitud del cliente',
  expectedUpdatedAt: UPDATED_AT,
};

const buildEvent = (overrides: Record<string, unknown> = {}) => ({
  id: EVENT_ID,
  tenantId: 'tenant-001',
  type: WfmWorkType.SUPPORT,
  status: ScheduleEventStatus.SCHEDULED,
  assignedUserId: OWNER_ID,
  organizationSiteId: null,
  executionOrderId: null,
  scheduledStartAt: new Date('2026-06-01T14:00:00.000Z'),
  scheduledEndAt: new Date('2026-06-01T16:00:00.000Z'),
  updatedAt: new Date(UPDATED_AT),
  ...overrides,
});

const rejection = async (promise: Promise<unknown>) =>
  promise.then(
    () => {
      throw new Error('Se esperaba un rechazo');
    },
    (error: unknown) => error as { constructor: unknown; getResponse: () => unknown },
  );

describe('ScheduleEventsService.reschedule (contrato congelado reschedule-visit)', () => {
  const runMock = runInTenantSchema as jest.MockedFunction<typeof runInTenantSchema>;
  let service: ScheduleEventsService;
  let manager: {
    findOne: jest.Mock;
    find: jest.Mock;
    update: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
    query: jest.Mock;
  };
  let conflicts: { findConflictWithManager: jest.Mock };
  let windows: { resolveWithManager: jest.Mock };
  let eoPort: { rescheduleFromSchedulingWithManager: jest.Mock };
  let audit: { logWithin: jest.Mock };
  let users: { findAccountStateWithManager: jest.Mock };
  let getTimezone: jest.Mock;
  /** findOne: 1.ª lectura sin bloqueo, 2.ª con bloqueo; después, el registro y la relectura. */
  let event: ReturnType<typeof buildEvent>;
  let lastLog: Record<string, unknown> | null;

  const wire = () => {
    manager.findOne.mockImplementation(async (entity: unknown) =>
      entity === ScheduleRescheduleLog ? lastLog : event,
    );
  };

  beforeEach(() => {
    jest.useFakeTimers({ advanceTimers: true });
    jest.setSystemTime(new Date('2026-06-01T08:00:00Z'));
    event = buildEvent();
    lastLog = null;
    manager = {
      findOne: jest.fn(),
      find: jest.fn(),
      update: jest.fn().mockResolvedValue(undefined),
      create: jest.fn((_entity: unknown, data: Record<string, unknown>) => ({ ...data })),
      save: jest.fn(async (_entity: unknown, data: Record<string, unknown>) => data),
      query: jest.fn().mockResolvedValue(undefined),
    };
    wire();
    runMock.mockReset();
    runMock.mockImplementation(async (_ds, _schema, fn) =>
      fn({ manager } as unknown as QueryRunner),
    );
    conflicts = { findConflictWithManager: jest.fn().mockResolvedValue(null) };
    windows = {
      resolveWithManager: jest.fn().mockResolvedValue({
        status: 'OPEN',
        source: 'COMPANY_HOURS',
        startTime: '07:00',
        endTime: '18:00',
        reason: null,
      }),
    };
    eoPort = {
      rescheduleFromSchedulingWithManager: jest.fn().mockResolvedValue({ id: 'eo-1' }),
    };
    audit = { logWithin: jest.fn().mockResolvedValue(undefined) };
    users = {
      findAccountStateWithManager: jest.fn().mockResolvedValue({
        status: UserStatus.ACTIVE,
        role: 'TECHNICIAN',
        deletedAt: null,
      }),
    };
    getTimezone = jest.fn().mockResolvedValue('America/Bogota');
    service = new ScheduleEventsService(
      {} as DataSource,
      { getTimezone } as unknown as WfmTenantSettingsReadPort,
      windows as unknown as OperatingWindowResolverService,
      conflicts as unknown as ScheduleConflictService,
      {} as WorkOrdersService,
      { findExpedienteId: jest.fn() } as unknown as CrmSubscriberReadPort,
      audit as unknown as AuditService,
      eoPort as unknown as ExecutionOrderSchedulingPort,
      users as unknown as UsersService,
      {} as never,
    );
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('una visita inexistente responde 404 antes de bloquear nada', async () => {
    manager.findOne.mockResolvedValue(null);

    await expect(service.reschedule(EVENT_ID, input, actor)).rejects.toThrow(NotFoundException);
    expect(manager.query).not.toHaveBeenCalled();
  });

  it('toma el bloqueo de la persona antes de bloquear la visita y de comprobar el choque', async () => {
    await service.reschedule(EVENT_ID, input, actor);

    expect(manager.query).toHaveBeenCalledWith(expect.stringContaining('pg_advisory_xact_lock'), [
      `wfm:assignee:tenant-001:${OWNER_ID}`,
    ]);
    const lockedRead = manager.findOne.mock.calls.findIndex(
      ([, options]) => (options as { lock?: unknown }).lock !== undefined,
    );
    expect(lockedRead).toBeGreaterThan(0);
    const advisoryAt = manager.query.mock.invocationCallOrder[0]!;
    expect(advisoryAt).toBeLessThan(manager.findOne.mock.invocationCallOrder[lockedRead]!);
    expect(advisoryAt).toBeLessThan(conflicts.findConflictWithManager.mock.invocationCallOrder[0]!);
  });

  it('con otro responsable bloquea a la persona de destino y comprueba el choque contra ella', async () => {
    await service.reschedule(EVENT_ID, { ...input, assignedUserId: OTHER_ID }, actor);

    expect(manager.query).toHaveBeenCalledWith(expect.any(String), [
      `wfm:assignee:tenant-001:${OTHER_ID}`,
    ]);
    expect(conflicts.findConflictWithManager).toHaveBeenCalledWith(manager, {
      tenantId: 'tenant-001',
      assignedUserId: OTHER_ID,
      scheduledStartAt: input.scheduledStartAt,
      scheduledEndAt: input.scheduledEndAt,
      excludeEventId: EVENT_ID,
    });
  });

  it('sin cambio de responsable comprueba el choque contra la persona actual, con el argumento completo', async () => {
    await service.reschedule(EVENT_ID, input, actor);

    expect(conflicts.findConflictWithManager).toHaveBeenCalledTimes(1);
    expect(conflicts.findConflictWithManager).toHaveBeenCalledWith(manager, {
      tenantId: 'tenant-001',
      assignedUserId: OWNER_ID,
      scheduledStartAt: input.scheduledStartAt,
      scheduledEndAt: input.scheduledEndAt,
      excludeEventId: EVENT_ID,
    });
  });

  it.each([
    [ScheduleEventStatus.SCHEDULED, ScheduleEventStatus.SCHEDULED],
    [ScheduleEventStatus.DRAFT, ScheduleEventStatus.DRAFT],
    // La heredada Reagendada pasa a Programada (HLD-MOD09 §estados no conflictivos).
    [ScheduleEventStatus.RESCHEDULED, ScheduleEventStatus.SCHEDULED],
  ])('reagendar una visita %s la deja %s', async (from, to) => {
    event = buildEvent({ status: from });

    await service.reschedule(EVENT_ID, input, actor);

    expect(manager.update).toHaveBeenCalledWith(
      expect.anything(),
      { id: EVENT_ID, tenantId: 'tenant-001' },
      expect.objectContaining({ status: to, updatedBy: OWNER_ID }),
    );
    expect(manager.update.mock.calls[0]![2]).not.toHaveProperty('assignedUserId');
  });

  it('guarda el registro con el responsable anterior y el nuevo, sin notas en la auditoría', async () => {
    await service.reschedule(
      EVENT_ID,
      { ...input, assignedUserId: OTHER_ID, notes: 'Dato libre del cliente' },
      actor,
    );

    expect(manager.save).toHaveBeenCalledWith(
      ScheduleRescheduleLog,
      expect.objectContaining({
        scheduleEventId: EVENT_ID,
        fromAssignedUserId: OWNER_ID,
        toAssignedUserId: OTHER_ID,
        reason: 'Solicitud del cliente',
        changedBy: OWNER_ID,
      }),
    );
    expect(manager.update.mock.calls[0]![2]).toMatchObject({ assignedUserId: OTHER_ID });
    // Ni motivo ni notas van a la auditoría general ni a eventos (regla 6).
    expect(audit.logWithin).not.toHaveBeenCalled();
  });

  it('recorta el motivo y rechaza uno de solo espacios', async () => {
    await service.reschedule(EVENT_ID, { ...input, reason: '  Solicitud del cliente  ' }, actor);
    expect(manager.save).toHaveBeenCalledWith(
      ScheduleRescheduleLog,
      expect.objectContaining({ reason: 'Solicitud del cliente' }),
    );
    await expect(
      service.reschedule(EVENT_ID, { ...input, reason: '   ' }, actor),
    ).rejects.toThrow();
  });

  it('una duración menor a 15 minutos se rechaza antes de abrir la transacción', async () => {
    runMock.mockClear();

    await expect(
      service.reschedule(EVENT_ID, { ...input, scheduledEndAt: '2026-06-02T14:10:00.000Z' }, actor),
    ).rejects.toThrow();
    expect(runMock).not.toHaveBeenCalled();
  });

  describe('repetición tras perder la conexión', () => {
    const repeated = () => {
      event = buildEvent({
        scheduledStartAt: new Date(input.scheduledStartAt),
        scheduledEndAt: new Date(input.scheduledEndAt),
        // La primera vez ya cambió el updatedAt: el cliente reenvía el viejo.
        updatedAt: new Date('2026-06-01T07:30:00.000Z'),
      });
      lastLog = {
        changedBy: OWNER_ID,
        toStartAt: new Date(input.scheduledStartAt),
        toEndAt: new Date(input.scheduledEndAt),
        reason: input.reason,
        toAssignedUserId: OWNER_ID,
      };
    };

    it('responde igual que la primera vez, sin otro registro ni otra escritura', async () => {
      repeated();

      const result = await service.reschedule(EVENT_ID, input, actor);

      expect(result).toBe(event);
      expect(manager.save).not.toHaveBeenCalled();
      expect(manager.update).not.toHaveBeenCalled();
      expect(conflicts.findConflictWithManager).not.toHaveBeenCalled();
      expect(eoPort.rescheduleFromSchedulingWithManager).not.toHaveBeenCalled();
    });

    it.each([
      ['otra persona', { changedBy: OTHER_ID }],
      ['otro motivo', { reason: 'Otro motivo' }],
      ['otro horario', { toStartAt: new Date('2026-06-02T13:00:00.000Z') }],
    ])('no es repetición si el último registro es de %s', async (_name, patch) => {
      repeated();
      lastLog = { ...lastLog, ...patch };

      const error = await rejection(service.reschedule(EVENT_ID, input, actor));

      // Con el updatedAt viejo y otro registro, es un cambio ajeno.
      expect(error).toBeInstanceOf(ConflictException);
      expect((error.getResponse() as { code: string }).code).toBe('SCHEDULE_EVENT_CHANGED');
    });

    it('cambiar de responsable no es repetición aunque el horario coincida', async () => {
      repeated();

      await expect(
        service.reschedule(EVENT_ID, { ...input, assignedUserId: OTHER_ID }, actor),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'SCHEDULE_EVENT_CHANGED' }),
      });
    });
  });

  it('SCHEDULE_EVENT_CHANGED devuelve la visita vigente cuando otra persona la cambió', async () => {
    event = buildEvent({ updatedAt: new Date('2026-06-01T07:45:00.456Z') });

    const error = await rejection(service.reschedule(EVENT_ID, input, actor));

    expect(error).toBeInstanceOf(ConflictException);
    expect(error.getResponse()).toEqual({
      code: 'SCHEDULE_EVENT_CHANGED',
      message: expect.any(String),
      details: {
        scheduledStartAt: '2026-06-01T14:00:00.000Z',
        scheduledEndAt: '2026-06-01T16:00:00.000Z',
        assignedUserId: OWNER_ID,
        status: ScheduleEventStatus.SCHEDULED,
        updatedAt: '2026-06-01T07:45:00.456Z',
      },
    });
    expect(manager.update).not.toHaveBeenCalled();
  });

  it('compara el updatedAt al milisegundo', async () => {
    await expect(
      service.reschedule(
        EVENT_ID,
        { ...input, expectedUpdatedAt: '2026-06-01T07:00:00.124Z' },
        actor,
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'SCHEDULE_EVENT_CHANGED' }),
    });
  });

  it('si la persona cambió entre la lectura y el bloqueo, es un cambio ajeno', async () => {
    manager.findOne
      .mockResolvedValueOnce(buildEvent())
      .mockResolvedValueOnce(buildEvent({ assignedUserId: OTHER_ID }));

    await expect(service.reschedule(EVENT_ID, input, actor)).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'SCHEDULE_EVENT_CHANGED' }),
    });
  });

  it.each([
    ScheduleEventStatus.EN_ROUTE,
    ScheduleEventStatus.IN_PROGRESS,
    ScheduleEventStatus.EXPIRED,
    ScheduleEventStatus.COMPLETED,
    ScheduleEventStatus.CANCELLED,
    ScheduleEventStatus.NO_SHOW,
  ])('una visita %s responde SCHEDULE_EVENT_NOT_RESCHEDULABLE con su estado', async (status) => {
    event = buildEvent({ status });

    const error = await rejection(service.reschedule(EVENT_ID, input, actor));

    expect(error).toBeInstanceOf(ConflictException);
    expect(error.getResponse()).toMatchObject({
      code: 'SCHEDULE_EVENT_NOT_RESCHEDULABLE',
      details: { status },
    });
    expect(manager.update).not.toHaveBeenCalled();
  });

  describe('orden de las comprobaciones: existe, repetición, cambiada, estado, pasado, persona, ventana, choque, orden', () => {
    const past = {
      scheduledStartAt: '2026-05-31T14:00:00.000Z',
      scheduledEndAt: '2026-05-31T16:00:00.000Z',
    };
    const open = {
      status: 'OPEN',
      source: 'COMPANY_HOURS',
      startTime: '00:00',
      endTime: '23:59',
      reason: null,
    };
    const codeOf = async (patch: Record<string, unknown> = {}) =>
      (
        (await rejection(service.reschedule(EVENT_ID, { ...input, ...patch }, actor))) as {
          getResponse: () => { code?: string };
        }
      ).getResponse();

    beforeEach(() => {
      // Todo roto a la vez: cada prueba arregla lo anterior y comprueba que el siguiente paso responde.
      event = buildEvent({
        type: WfmWorkType.INSTALLATION,
        status: ScheduleEventStatus.IN_PROGRESS,
        executionOrderId: 'eo-1',
      });
      users.findAccountStateWithManager.mockResolvedValue(null);
      windows.resolveWithManager.mockResolvedValue({
        status: 'CLOSED',
        source: 'HOLIDAY_BLACKOUT',
        startTime: null,
        endTime: null,
        reason: 'Festivo',
      });
      conflicts.findConflictWithManager.mockResolvedValue({
        scheduledStartAt: new Date('2026-06-02T15:00:00.000Z'),
        scheduledEndAt: new Date('2026-06-02T17:00:00.000Z'),
      });
      eoPort.rescheduleFromSchedulingWithManager.mockRejectedValue(
        new ConflictException({ code: 'EXECUTION_ORDER_IN_EXECUTION', message: 'En curso' }),
      );
    });

    it('cambiada por otra persona gana al estado', async () => {
      expect((await codeOf({ expectedUpdatedAt: '2026-06-01T06:00:00.000Z' })).code).toBe(
        'SCHEDULE_EVENT_CHANGED',
      );
    });

    it('el estado gana al pasado', async () => {
      expect((await codeOf(past)).code).toBe('SCHEDULE_EVENT_NOT_RESCHEDULABLE');
    });

    it('el pasado gana a la persona', async () => {
      event = { ...event, status: ScheduleEventStatus.SCHEDULED };
      expect((await codeOf(past)).code).toBe('SCHEDULE_START_IN_PAST');
    });

    it('la persona gana a la ventana', async () => {
      event = { ...event, status: ScheduleEventStatus.SCHEDULED };
      expect((await codeOf()).code).toBe('SCHEDULE_ASSIGNEE_NOT_ELIGIBLE');
      expect(windows.resolveWithManager).not.toHaveBeenCalled();
    });

    it('la ventana gana al choque', async () => {
      event = { ...event, status: ScheduleEventStatus.SCHEDULED };
      users.findAccountStateWithManager.mockResolvedValue({
        status: UserStatus.ACTIVE,
        role: 'TECHNICIAN',
        deletedAt: null,
      });
      expect((await codeOf()).code).toBe('INSTALLATION_OUTSIDE_WINDOW');
      expect(conflicts.findConflictWithManager).not.toHaveBeenCalled();
    });

    it('el choque gana a la orden vinculada', async () => {
      event = { ...event, status: ScheduleEventStatus.SCHEDULED };
      users.findAccountStateWithManager.mockResolvedValue({
        status: UserStatus.ACTIVE,
        role: 'TECHNICIAN',
        deletedAt: null,
      });
      windows.resolveWithManager.mockResolvedValue(open);
      expect((await codeOf()).code).toBe('SCHEDULE_EVENT_CONFLICT');
      expect(eoPort.rescheduleFromSchedulingWithManager).not.toHaveBeenCalled();
    });

    it('con todo en regla la orden vinculada es lo último; si rechaza, llega su código', async () => {
      event = { ...event, status: ScheduleEventStatus.SCHEDULED };
      users.findAccountStateWithManager.mockResolvedValue({
        status: UserStatus.ACTIVE,
        role: 'TECHNICIAN',
        deletedAt: null,
      });
      windows.resolveWithManager.mockResolvedValue(open);
      conflicts.findConflictWithManager.mockResolvedValue(null);

      expect((await codeOf()).code).toBe('EXECUTION_ORDER_IN_EXECUTION');
      const order = [
        users.findAccountStateWithManager,
        windows.resolveWithManager,
        conflicts.findConflictWithManager,
        eoPort.rescheduleFromSchedulingWithManager,
      ].map((mock) => mock.mock.invocationCallOrder[0]!);
      expect([...order].sort((a, b) => a - b)).toEqual(order);
    });
  });

  describe('instalación', () => {
    beforeEach(() => {
      event = buildEvent({ type: WfmWorkType.INSTALLATION });
    });

    it('fuera de la ventana responde INSTALLATION_OUTSIDE_WINDOW con la ventana', async () => {
      // 14:00Z son las 09:00 en Bogotá; la ventana del día es 10:00-11:00.
      windows.resolveWithManager.mockResolvedValue({
        status: 'OPEN',
        source: 'COMPANY_HOURS',
        startTime: '10:00',
        endTime: '11:00',
        reason: null,
      });

      const error = await rejection(service.reschedule(EVENT_ID, input, actor));

      expect(error).toBeInstanceOf(BadRequestException);
      expect(error.getResponse()).toMatchObject({
        code: 'INSTALLATION_OUTSIDE_WINDOW',
        details: { window: { startTime: '10:00', endTime: '11:00' } },
      });
      expect(conflicts.findConflictWithManager).not.toHaveBeenCalled();
    });

    it('un día cerrado lleva window null', async () => {
      windows.resolveWithManager.mockResolvedValue({
        status: 'CLOSED',
        source: 'HOLIDAY_BLACKOUT',
        startTime: null,
        endTime: null,
        reason: 'Festivo',
      });

      const error = await rejection(service.reschedule(EVENT_ID, input, actor));

      expect(error.getResponse()).toMatchObject({
        code: 'INSTALLATION_OUTSIDE_WINDOW',
        details: { window: null },
      });
    });

    it('dentro de la ventana valida contra la persona de destino', async () => {
      await service.reschedule(EVENT_ID, { ...input, assignedUserId: OTHER_ID }, actor);

      expect(windows.resolveWithManager).toHaveBeenCalledWith(
        manager,
        expect.objectContaining({ technicianId: OTHER_ID }),
      );
    });

    it('sin ajustes de la empresa también rechaza una visita que no es instalación, antes de abrir la transacción', async () => {
      event = { ...event, type: WfmWorkType.SUPPORT };
      getTimezone.mockRejectedValue(new Error('sin ajustes'));

      const error = await rejection(service.reschedule(EVENT_ID, input, actor));

      expect(error).toBeInstanceOf(ServiceUnavailableException);
      expect(error.getResponse()).toMatchObject({ code: 'TENANT_SETTINGS_UNAVAILABLE' });
      expect(manager.findOne).not.toHaveBeenCalled();
    });

    it('sin ajustes de la empresa responde TENANT_SETTINGS_UNAVAILABLE (503)', async () => {
      getTimezone.mockRejectedValue(new Error('sin ajustes'));

      const error = await rejection(service.reschedule(EVENT_ID, input, actor));

      expect(error).toBeInstanceOf(ServiceUnavailableException);
      expect(error.getResponse()).toMatchObject({ code: 'TENANT_SETTINGS_UNAVAILABLE' });
    });
  });

  it('un choque responde SCHEDULE_EVENT_CONFLICT con solo la franja de la otra visita', async () => {
    conflicts.findConflictWithManager.mockResolvedValue({
      scheduledStartAt: new Date('2026-06-02T15:00:00.000Z'),
      scheduledEndAt: new Date('2026-06-02T17:00:00.000Z'),
    });

    const error = await rejection(service.reschedule(EVENT_ID, input, actor));

    expect(error).toBeInstanceOf(ConflictException);
    expect(error.getResponse()).toEqual({
      code: 'SCHEDULE_EVENT_CONFLICT',
      message: expect.any(String),
      details: {
        scheduledStartAt: '2026-06-02T15:00:00.000Z',
        scheduledEndAt: '2026-06-02T17:00:00.000Z',
      },
    });
    expect(manager.save).not.toHaveBeenCalled();
    expect(manager.update).not.toHaveBeenCalled();
  });

  it('rechaza un responsable que no es una persona activa y agendable', async () => {
    users.findAccountStateWithManager.mockResolvedValue({
      status: UserStatus.INACTIVE,
      role: 'TECHNICIAN',
      deletedAt: null,
    });

    await expect(
      service.reschedule(EVENT_ID, { ...input, assignedUserId: OTHER_ID }, actor),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'SCHEDULE_ASSIGNEE_NOT_ELIGIBLE',
        message: 'La persona asignada debe ser una persona activa y agendable del tenant.',
      }),
    });
    expect(manager.update).not.toHaveBeenCalled();
  });

  it('también rechaza reagendar sin cambio de responsable si la persona actual quedó inactiva', async () => {
    users.findAccountStateWithManager.mockResolvedValue({
      status: UserStatus.INACTIVE,
      role: 'TECHNICIAN',
      deletedAt: null,
    });

    await expect(service.reschedule(EVENT_ID, input, actor)).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'SCHEDULE_ASSIGNEE_NOT_ELIGIBLE' }),
    });
  });

  describe('orden vinculada', () => {
    beforeEach(() => {
      event = buildEvent({ executionOrderId: 'eo-1' });
    });

    it('cambia ventana y responsable por el puerto de MOD11, en la misma transacción', async () => {
      await service.reschedule(EVENT_ID, { ...input, assignedUserId: OTHER_ID }, actor);

      expect(eoPort.rescheduleFromSchedulingWithManager).toHaveBeenCalledWith(
        manager,
        'tenant-001',
        {
          executionOrderId: 'eo-1',
          scheduleEventId: EVENT_ID,
          plannedWindowStartAt: input.scheduledStartAt,
          plannedWindowEndAt: input.scheduledEndAt,
          assignedTechnicianId: OTHER_ID,
        },
        actor,
      );
    });

    it('sin cambio de responsable, el puerto recibe el actual junto con la ventana nueva', async () => {
      await service.reschedule(EVENT_ID, input, actor);

      expect(eoPort.rescheduleFromSchedulingWithManager).toHaveBeenCalledWith(
        manager,
        'tenant-001',
        {
          executionOrderId: 'eo-1',
          scheduleEventId: EVENT_ID,
          plannedWindowStartAt: input.scheduledStartAt,
          plannedWindowEndAt: input.scheduledEndAt,
          assignedTechnicianId: OWNER_ID,
        },
        actor,
      );
    });

    it.each([
      'EXECUTION_ORDER_IN_EXECUTION',
      'TERMINAL_EXECUTION_ORDER',
      'EXECUTION_ORDER_ANNULLED',
    ])(
      'deja pasar %s sin cambiar de código y sin guardar nada fuera de la transacción',
      async (code) => {
        eoPort.rescheduleFromSchedulingWithManager.mockRejectedValue(
          new ConflictException({ code, message: 'Orden no reagendable' }),
        );

        const error = await rejection(service.reschedule(EVENT_ID, input, actor));

        expect(error).toBeInstanceOf(ConflictException);
        expect((error.getResponse() as { code: string }).code).toBe(code);
      },
    );
  });

  it('devuelve la visita releída, con su updatedAt nuevo', async () => {
    const fresh = buildEvent({ updatedAt: new Date('2026-06-01T08:00:00.789Z') });
    manager.findOne
      .mockResolvedValueOnce(event)
      .mockResolvedValueOnce(event)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(fresh);

    const result = await service.reschedule(EVENT_ID, input, actor);

    expect(result.updatedAt.toISOString()).toBe('2026-06-01T08:00:00.789Z');
  });
});

describe('ScheduleEventsService.listReschedules', () => {
  const runMock = runInTenantSchema as jest.MockedFunction<typeof runInTenantSchema>;
  let service: ScheduleEventsService;
  let manager: { findOne: jest.Mock; find: jest.Mock };

  beforeEach(() => {
    manager = { findOne: jest.fn(), find: jest.fn() };
    runMock.mockReset();
    runMock.mockImplementation(async (_ds, _schema, fn) =>
      fn({ manager } as unknown as QueryRunner),
    );
    service = new ScheduleEventsService(
      {} as DataSource,
      {} as WfmTenantSettingsReadPort,
      {} as OperatingWindowResolverService,
      {} as ScheduleConflictService,
      {} as WorkOrdersService,
      {} as CrmSubscriberReadPort,
      {} as AuditService,
      undefined,
      {} as UsersService,
      {} as never,
    );
  });

  const log = (overrides: Record<string, unknown> = {}) => ({
    id: 'log-1',
    tenantId: 'tenant-001',
    scheduleEventId: EVENT_ID,
    createdAt: new Date('2026-06-01T09:00:00.000Z'),
    changedBy: OWNER_ID,
    fromStartAt: new Date('2026-06-01T14:00:00.000Z'),
    fromEndAt: new Date('2026-06-01T16:00:00.000Z'),
    toStartAt: new Date('2026-06-02T14:00:00.000Z'),
    toEndAt: new Date('2026-06-02T16:00:00.000Z'),
    reason: 'Solicitud del cliente',
    notes: 'No debe salir',
    fromAssignedUserId: null,
    toAssignedUserId: OTHER_ID,
    ...overrides,
  });

  it('devuelve el contrato, con null en el responsable de los registros viejos y sin notas', async () => {
    manager.findOne.mockResolvedValue(buildEvent());
    manager.find.mockResolvedValue([log(), log({ id: 'log-0', toAssignedUserId: null })]);

    const result = await service.listReschedules(EVENT_ID, actor, [
      AccessPermissionKey.WFM_DISPATCH_READ,
    ]);

    expect(manager.find).toHaveBeenCalledWith(
      ScheduleRescheduleLog,
      expect.objectContaining({
        where: { tenantId: 'tenant-001', scheduleEventId: EVENT_ID },
        order: { createdAt: 'DESC', id: 'DESC' },
      }),
    );
    expect(result[0]).toEqual({
      id: 'log-1',
      changedAt: '2026-06-01T09:00:00.000Z',
      changedBy: OWNER_ID,
      fromStartAt: '2026-06-01T14:00:00.000Z',
      fromEndAt: '2026-06-01T16:00:00.000Z',
      toStartAt: '2026-06-02T14:00:00.000Z',
      toEndAt: '2026-06-02T16:00:00.000Z',
      reason: 'Solicitud del cliente',
      fromAssignedUserId: null,
      toAssignedUserId: OTHER_ID,
    });
    expect(result[1]!.toAssignedUserId).toBeNull();
    expect(JSON.stringify(result)).not.toContain('No debe salir');
  });

  it('una visita ajena sin wfm.dispatch.read responde el mismo 404 que una inexistente', async () => {
    manager.findOne.mockResolvedValue(buildEvent({ assignedUserId: OTHER_ID }));

    await expect(service.listReschedules(EVENT_ID, actor, [])).rejects.toThrow(NotFoundException);
    await expect(service.listReschedules(EVENT_ID, actor, undefined)).rejects.toThrow(
      `Evento ${EVENT_ID} no encontrado`,
    );
    expect(manager.find).not.toHaveBeenCalled();
  });

  it('sin permiso de lectura total, la visita propia sí se lista', async () => {
    manager.findOne.mockResolvedValue(buildEvent());
    manager.find.mockResolvedValue([]);

    await expect(service.listReschedules(EVENT_ID, actor, [])).resolves.toEqual([]);
  });

  it('una visita inexistente responde 404', async () => {
    manager.findOne.mockResolvedValue(null);

    await expect(
      service.listReschedules(EVENT_ID, actor, [AccessPermissionKey.WFM_DISPATCH_READ]),
    ).rejects.toThrow(NotFoundException);
  });
});
