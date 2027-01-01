import { ConflictException, ServiceUnavailableException } from '@nestjs/common';
import { ScheduleEvent, VisitRequest, WorkOrder } from '@iwana/db';
import { ScheduleEventStatus, VisitRequestStatus, WfmWorkType } from '@iwana/shared';
import type { UsersService } from '../../users/users.service';
import type { AuditService } from '../../audit/audit.service';
import type { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import type { WfmTenantSettingsReadPort } from '../ports/wfm-tenant-settings-read.port';
import type { OperatingWindowResolverService } from '../services/operating-window-resolver.service';
import { lockScheduleAssignee } from '../services/schedule-assignee-lock';
import type { ScheduleConflictService } from '../services/schedule-conflict.service';
import { ScheduleEventAssignmentService } from '../services/schedule-event-assignment.service';

const TENANT = 'tenant-001';
const EVENT_ID = '11111111-1111-4111-8111-111111111111';
const ORDER_ID = '44444444-4444-4444-8444-444444444444';
const OLD_ID = '22222222-2222-4222-8222-222222222222';
const NEW_ID = '33333333-3333-4333-8333-333333333333';
const actor = { sub: OLD_ID } as JwtPayload;

const buildEvent = (overrides: Record<string, unknown> = {}) => ({
  id: EVENT_ID,
  tenantId: TENANT,
  type: WfmWorkType.SUPPORT,
  status: ScheduleEventStatus.SCHEDULED,
  assignedUserId: OLD_ID,
  executionOrderId: ORDER_ID,
  organizationSiteId: null,
  scheduledStartAt: new Date('2026-06-02T14:00:00Z'),
  scheduledEndAt: new Date('2026-06-02T16:00:00Z'),
  ...overrides,
});

describe('lockScheduleAssignee', () => {
  it('bloquea por empresa y persona, con la persona en minúsculas', async () => {
    const query = jest.fn().mockResolvedValue(undefined);

    await lockScheduleAssignee({ query }, TENANT, 'ABCDEF00-0000-4000-8000-000000000000');

    expect(query).toHaveBeenCalledWith('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
      'wfm:assignee:tenant-001:abcdef00-0000-4000-8000-000000000000',
    ]);
  });
});

describe('ScheduleEventAssignmentService.reassignLinkedEventWithManager', () => {
  let manager: { query: jest.Mock; findOne: jest.Mock; update: jest.Mock };
  let conflicts: { findConflictWithManager: jest.Mock };
  let windows: { resolveWithManager: jest.Mock };
  let audit: { logWithin: jest.Mock };
  let users: { findAccountStateWithManager: jest.Mock };
  let service: ScheduleEventAssignmentService;

  const input = {
    scheduleEventId: EVENT_ID,
    executionOrderId: ORDER_ID,
    assigneeUserId: NEW_ID,
    technicianChanged: false,
    timezone: 'America/Bogota' as string | null,
  };
  const run = () => service.reassignLinkedEventWithManager(manager as never, TENANT, input, actor);

  beforeEach(() => {
    manager = {
      query: jest.fn().mockResolvedValue(undefined),
      findOne: jest.fn().mockResolvedValue(buildEvent()),
      update: jest.fn().mockResolvedValue(undefined),
    };
    conflicts = { findConflictWithManager: jest.fn().mockResolvedValue(null) };
    windows = {
      resolveWithManager: jest.fn().mockResolvedValue({
        status: 'OPEN',
        source: 'COMPANY_HOURS',
        startTime: '00:00',
        endTime: '23:59',
        reason: null,
      }),
    };
    audit = { logWithin: jest.fn().mockResolvedValue(undefined) };
    users = {
      findAccountStateWithManager: jest
        .fn()
        .mockResolvedValue({ status: 'ACTIVE', role: 'TECHNICIAN', deletedAt: null }),
    };
    service = new ScheduleEventAssignmentService(
      conflicts as unknown as ScheduleConflictService,
      windows as unknown as OperatingWindowResolverService,
      { getTimezone: jest.fn() } as unknown as WfmTenantSettingsReadPort,
      audit as unknown as AuditService,
      users as unknown as UsersService,
    );
  });

  it('bloquea persona antes que visita y mueve la visita a la nueva persona con auditoría', async () => {
    await run();

    expect(manager.query.mock.invocationCallOrder[0]).toBeLessThan(
      manager.findOne.mock.invocationCallOrder[0]!,
    );
    expect(manager.findOne).toHaveBeenCalledWith(
      ScheduleEvent,
      expect.objectContaining({ lock: { mode: 'pessimistic_write' } }),
    );
    expect(conflicts.findConflictWithManager).toHaveBeenCalledWith(
      manager,
      expect.objectContaining({ assignedUserId: NEW_ID, excludeEventId: EVENT_ID }),
    );
    expect(manager.update).toHaveBeenCalledWith(
      ScheduleEvent,
      { id: EVENT_ID, tenantId: TENANT },
      { assignedUserId: NEW_ID, updatedBy: OLD_ID },
    );
    expect(audit.logWithin).toHaveBeenCalledTimes(1);
  });

  it('un choque responde SCHEDULE_EVENT_CONFLICT sin datos de la otra visita y no escribe', async () => {
    conflicts.findConflictWithManager.mockResolvedValue({
      scheduledStartAt: new Date('2026-06-02T15:00:00Z'),
      scheduledEndAt: new Date('2026-06-02T17:00:00Z'),
    });

    const error = await run().catch((e: ConflictException) => e);

    expect(error).toBeInstanceOf(ConflictException);
    const response = (error as ConflictException).getResponse() as Record<string, unknown>;
    expect(response['code']).toBe('SCHEDULE_EVENT_CONFLICT');
    // Quien asigna desde la orden no ve la agenda de otra persona (sec-eng B2).
    expect(response).not.toHaveProperty('details');
    expect(manager.update).not.toHaveBeenCalled();
  });

  it.each([
    ['sin visita', { scheduleEventId: null }],
    ['con la visita borrada', {}],
  ])('si cambia el técnico de la orden valida a la persona %s', async (_name, patch) => {
    manager.findOne.mockResolvedValue(null);
    users.findAccountStateWithManager.mockResolvedValue(null);

    await expect(
      service.reassignLinkedEventWithManager(
        manager as never,
        TENANT,
        { ...input, technicianChanged: true, ...patch },
        actor,
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'SCHEDULE_ASSIGNEE_NOT_ELIGIBLE' }),
    });
  });

  it('sin cambio de técnico y sin visita no consulta a la persona ni toca la agenda', async () => {
    await service.reassignLinkedEventWithManager(
      manager as never,
      TENANT,
      { ...input, scheduleEventId: null },
      actor,
    );

    expect(users.findAccountStateWithManager).not.toHaveBeenCalled();
    expect(manager.findOne).not.toHaveBeenCalled();
  });

  it.each(['inactiva', 'inexistente'])(
    'una persona %s se rechaza con SCHEDULE_ASSIGNEE_NOT_ELIGIBLE antes del cruce',
    async (kind) => {
      users.findAccountStateWithManager.mockResolvedValue(
        kind === 'inexistente' ? null : { status: 'INACTIVE', role: 'TECHNICIAN', deletedAt: null },
      );

      await expect(run()).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'SCHEDULE_ASSIGNEE_NOT_ELIGIBLE' }),
      });
      expect(conflicts.findConflictWithManager).not.toHaveBeenCalled();
      expect(manager.update).not.toHaveBeenCalled();
    },
  );

  it('la misma persona no falla aunque haya un cruce previo', async () => {
    manager.findOne.mockResolvedValue(buildEvent({ assignedUserId: NEW_ID }));
    conflicts.findConflictWithManager.mockResolvedValue({
      scheduledStartAt: new Date(),
      scheduledEndAt: new Date(),
    });

    await expect(run()).resolves.toBeUndefined();
    expect(conflicts.findConflictWithManager).not.toHaveBeenCalled();
    expect(manager.update).not.toHaveBeenCalled();
  });

  it.each([
    ScheduleEventStatus.COMPLETED,
    ScheduleEventStatus.CANCELLED,
    ScheduleEventStatus.NO_SHOW,
    ScheduleEventStatus.EXPIRED,
  ])('una visita %s no se toca ni se reactiva', async (status) => {
    manager.findOne.mockResolvedValue(buildEvent({ status }));

    await run();

    expect(manager.update).not.toHaveBeenCalled();
    expect(conflicts.findConflictWithManager).not.toHaveBeenCalled();
  });

  it('una orden sin visita (visita borrada) no hace nada', async () => {
    manager.findOne.mockResolvedValue(null);

    await expect(run()).resolves.toBeUndefined();
    expect(manager.update).not.toHaveBeenCalled();
  });

  it('en pendientes cambia de persona sin comprobar horario ni agenda, que se comprueban al agendarla', async () => {
    manager.findOne.mockResolvedValue(
      buildEvent({ type: WfmWorkType.INSTALLATION, deletedAt: new Date(), workOrderId: 'wo-1' }),
    );

    await run();

    expect(manager.findOne).toHaveBeenCalledWith(
      ScheduleEvent,
      expect.objectContaining({ withDeleted: true }),
    );
    expect(manager.update).toHaveBeenCalledWith(
      ScheduleEvent,
      { id: EVENT_ID, tenantId: TENANT },
      { assignedUserId: NEW_ID, updatedBy: OLD_ID },
    );
    expect(manager.update).toHaveBeenCalledWith(
      WorkOrder,
      expect.objectContaining({ id: 'wo-1', tenantId: TENANT }),
      { assignedUserId: NEW_ID },
    );
    expect(windows.resolveWithManager).not.toHaveBeenCalled();
    expect(conflicts.findConflictWithManager).not.toHaveBeenCalled();
    expect(audit.logWithin).toHaveBeenCalledTimes(1);
  });

  it('una visita borrada que no está en pendientes no se toca', async () => {
    manager.findOne.mockResolvedValue(
      buildEvent({ status: ScheduleEventStatus.IN_PROGRESS, deletedAt: new Date() }),
    );

    await run();

    expect(manager.update).not.toHaveBeenCalled();
  });

  it('una visita de otra orden responde EXECUTION_ORDER_EVENT_MISMATCH', async () => {
    manager.findOne.mockResolvedValue(buildEvent({ executionOrderId: 'otra-orden' }));

    await expect(run()).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'EXECUTION_ORDER_EVENT_MISMATCH' }),
    });
  });

  describe('instalación', () => {
    beforeEach(() => {
      manager.findOne.mockResolvedValue(buildEvent({ type: WfmWorkType.INSTALLATION }));
    });

    it('sin zona horaria responde TENANT_SETTINGS_UNAVAILABLE', async () => {
      input.timezone = null;
      await expect(run()).rejects.toBeInstanceOf(ServiceUnavailableException);
      input.timezone = 'America/Bogota';
    });

    it('fuera de la ventana de la nueva persona se rechaza antes de comprobar el choque', async () => {
      windows.resolveWithManager.mockResolvedValue({
        status: 'CLOSED',
        source: 'HOLIDAY_BLACKOUT',
        startTime: null,
        endTime: null,
        reason: 'Festivo',
      });

      await expect(run()).rejects.toMatchObject({
        response: expect.objectContaining({
          code: 'INSTALLATION_OUTSIDE_WINDOW',
          details: { window: null },
        }),
      });
      expect(conflicts.findConflictWithManager).not.toHaveBeenCalled();
    });
  });
});

describe('ScheduleEventAssignmentService — anular y devolver la visita de una orden', () => {
  let manager: { findOne: jest.Mock; update: jest.Mock; softDelete: jest.Mock };
  let audit: { logWithin: jest.Mock };
  let service: ScheduleEventAssignmentService;
  const cancel = () =>
    service.cancelLinkedEventWithManager(
      manager as never,
      TENANT,
      { scheduleEventId: EVENT_ID, executionOrderId: ORDER_ID },
      actor,
    );

  beforeEach(() => {
    manager = {
      findOne: jest.fn().mockResolvedValue(buildEvent()),
      update: jest.fn().mockResolvedValue(undefined),
      softDelete: jest.fn().mockResolvedValue(undefined),
    };
    audit = { logWithin: jest.fn().mockResolvedValue(undefined) };
    service = new ScheduleEventAssignmentService(
      {} as ScheduleConflictService,
      {} as OperatingWindowResolverService,
      {} as WfmTenantSettingsReadPort,
      audit as unknown as AuditService,
      {} as UsersService,
    );
  });

  it.each([
    ScheduleEventStatus.SCHEDULED,
    ScheduleEventStatus.EN_ROUTE,
    ScheduleEventStatus.IN_PROGRESS,
  ])('cancela y retira la visita %s y devuelve la solicitud sin vínculos', async (status) => {
    manager.findOne.mockResolvedValue(buildEvent({ status }));

    await cancel();

    expect(manager.update).toHaveBeenCalledWith(
      ScheduleEvent,
      { id: EVENT_ID, tenantId: TENANT },
      { status: ScheduleEventStatus.CANCELLED, updatedBy: OLD_ID },
    );
    expect(manager.softDelete).toHaveBeenCalledWith(ScheduleEvent, {
      id: EVENT_ID,
      tenantId: TENANT,
    });
    expect(manager.update).toHaveBeenCalledWith(
      VisitRequest,
      expect.objectContaining({ tenantId: TENANT, scheduleEventId: EVENT_ID }),
      {
        status: VisitRequestStatus.READY_TO_SCHEDULE,
        scheduleEventId: null,
        workOrderId: null,
        executionOrderId: null,
        scheduledByUserId: null,
        scheduledAt: null,
      },
    );
    expect(audit.logWithin).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'DELETE', entityId: EVENT_ID }),
      manager,
    );
  });

  it('en pendientes conserva la fecha en que salió de la agenda', async () => {
    manager.findOne.mockResolvedValue(buildEvent({ deletedAt: new Date() }));

    await cancel();

    expect(manager.softDelete).not.toHaveBeenCalled();
    expect(audit.logWithin).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'UPDATE' }),
      manager,
    );
  });

  it.each([
    ['vencida', buildEvent({ status: ScheduleEventStatus.EXPIRED })],
    ['cerrada', buildEvent({ status: ScheduleEventStatus.COMPLETED })],
    ['ya cancelada', buildEvent({ status: ScheduleEventStatus.CANCELLED, deletedAt: new Date() })],
    ['inexistente', null],
  ])('una visita %s no cambia, ni su solicitud', async (_name, event) => {
    manager.findOne.mockResolvedValue(event);

    await cancel();

    expect(manager.update).not.toHaveBeenCalled();
    expect(audit.logWithin).not.toHaveBeenCalled();
  });

  it('una visita que ya es de otra orden responde 409 sin escribir', async () => {
    manager.findOne.mockResolvedValue(buildEvent({ executionOrderId: 'otra-orden' }));

    await expect(cancel()).rejects.toMatchObject({
      status: 409,
      response: { code: 'EXECUTION_ORDER_EVENT_MISMATCH' },
    });
    expect(manager.update).not.toHaveBeenCalled();
  });

  it('busca la solicitud cerrada de esta orden y empresa, y solo la bloquea si se pide', async () => {
    const where = {
      tenantId: TENANT,
      executionOrderId: ORDER_ID,
      status: VisitRequestStatus.CLOSED,
    };
    manager.findOne.mockResolvedValueOnce({ id: 'vr-1' }).mockResolvedValueOnce(null);

    await expect(
      service.hasClosedVisitRequestWithManager(manager as never, TENANT, ORDER_ID),
    ).resolves.toBe(true);
    await expect(
      service.hasClosedVisitRequestWithManager(manager as never, TENANT, ORDER_ID, { lock: true }),
    ).resolves.toBe(false);

    const [plain, locked] = manager.findOne.mock.calls.map(([, options]) => options);
    expect(plain).toEqual({ select: { id: true }, where });
    expect(locked).toMatchObject({ where, lock: { mode: 'pessimistic_write' } });
  });
});
