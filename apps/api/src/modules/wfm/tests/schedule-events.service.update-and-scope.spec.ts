import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { DataSource, QueryRunner } from 'typeorm';
import { runInTenantSchema } from '@iwana/db';
import { AccessPermissionKey, ScheduleEventStatus, WfmWorkType } from '@iwana/shared';
import type { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import type { AuditService } from '../../audit/audit.service';
import type { CrmSubscriberReadPort } from '../../crm/ports/crm-subscriber-read.port';
import type { WfmTenantSettingsReadPort } from '../ports/wfm-tenant-settings-read.port';
import type { OperatingWindowResolverService } from '../services/operating-window-resolver.service';
import { ScheduleConflictService } from '../services/schedule-conflict.service';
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
const SITE_ID = '44444444-4444-4444-8444-444444444444';
const LETTERS_ID = 'abcdefab-cdef-4abc-8def-abcdefabcdef';

const actorOf = (sub: string): JwtPayload => ({
  sub,
  email: 'hash-sha256-fixture',
  role: 'TECHNICIAN',
  tenantId: 'tenant-001',
  schemaName: 'tenant_001',
  jti: 'jti-fixture',
  type: 'tenant',
});

type Manager = {
  findOne: jest.Mock;
  update: jest.Mock;
  query: jest.Mock;
};

const buildEvent = (overrides: Record<string, unknown> = {}) => ({
  id: EVENT_ID,
  tenantId: 'tenant-001',
  type: WfmWorkType.SUPPORT,
  status: ScheduleEventStatus.SCHEDULED,
  assignedUserId: OWNER_ID,
  organizationSiteId: SITE_ID,
  scheduledStartAt: new Date('2026-06-01T14:00:00Z'),
  scheduledEndAt: new Date('2026-06-01T16:00:00Z'),
  updatedAt: new Date('2026-06-01T07:00:00.000Z'),
  ...overrides,
});

describe('ScheduleEventsService: update, alcance y lecturas', () => {
  const runMock = runInTenantSchema as jest.MockedFunction<typeof runInTenantSchema>;
  let service: ScheduleEventsService;
  let manager: Manager;
  let conflicts: { hasConflictWithManager: jest.Mock };
  let windowResolver: { resolve: jest.Mock; resolveWithManager: jest.Mock };
  let crmPort: { findExpedienteId: jest.Mock };
  let audit: { logWithin: jest.Mock };
  const users = {
    findAccountStateWithManager: jest
      .fn()
      .mockResolvedValue({ status: 'ACTIVE', role: 'TECHNICIAN', deletedAt: null }),
  };

  beforeEach(() => {
    jest.useFakeTimers({ advanceTimers: true });
    jest.setSystemTime(new Date('2026-06-01T08:00:00Z'));
    manager = {
      findOne: jest.fn(),
      update: jest.fn().mockResolvedValue(undefined),
      // Bloqueo de la persona de destino (pg_advisory_xact_lock).
      query: jest.fn().mockResolvedValue(undefined),
    };
    runMock.mockReset();
    runMock.mockImplementation(async (_ds, _schema, fn) =>
      fn({ manager } as unknown as QueryRunner),
    );
    conflicts = {
      hasConflictWithManager: jest.fn().mockResolvedValue(false),
    };
    windowResolver = {
      resolve: jest.fn(),
      resolveWithManager: jest.fn().mockResolvedValue({
        status: 'OPEN',
        source: 'COMPANY_HOURS',
        startTime: '07:00',
        endTime: '18:00',
        reason: null,
      }),
    };
    crmPort = { findExpedienteId: jest.fn().mockResolvedValue(null) };
    audit = { logWithin: jest.fn().mockResolvedValue(undefined) };
    service = new ScheduleEventsService(
      {} as DataSource,
      {
        getTimezone: jest.fn().mockResolvedValue('America/Bogota'),
      } as unknown as WfmTenantSettingsReadPort,
      windowResolver as unknown as OperatingWindowResolverService,
      conflicts as unknown as ScheduleConflictService,
      {} as WorkOrdersService,
      crmPort as unknown as CrmSubscriberReadPort,
      audit as unknown as AuditService,
      undefined,
      users as never,
      {} as never,
    );
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('update', () => {
    it('responde 404 cuando el evento no existe en el tenant y no escribe nada', async () => {
      manager.findOne.mockResolvedValue(null);

      await expect(service.update(EVENT_ID, { title: 'Nuevo' }, actorOf(OWNER_ID))).rejects.toThrow(
        NotFoundException,
      );
      expect(manager.update).not.toHaveBeenCalled();
    });

    it.each([
      ScheduleEventStatus.COMPLETED,
      ScheduleEventStatus.CANCELLED,
      ScheduleEventStatus.NO_SHOW,
    ])('rechaza editar un evento en estado terminal %s', async (status) => {
      manager.findOne.mockResolvedValue(buildEvent({ status }));

      await expect(service.update(EVENT_ID, { title: 'Nuevo' }, actorOf(OWNER_ID))).rejects.toThrow(
        /terminal/,
      );
      expect(manager.update).not.toHaveBeenCalled();
    });

    it('rechaza un horario de menos de 15 minutos sin consultar conflictos', async () => {
      manager.findOne.mockResolvedValue(buildEvent());

      await expect(
        service.update(
          EVENT_ID,
          {
            scheduledStartAt: '2026-06-01T14:00:00Z',
            scheduledEndAt: '2026-06-01T14:10:00Z',
          },
          actorOf(OWNER_ID),
        ),
      ).rejects.toThrow('La duracion minima del evento es de 15 minutos');
      expect(conflicts.hasConflictWithManager).not.toHaveBeenCalled();
      expect(manager.update).not.toHaveBeenCalled();
    });

    it('rechaza mover el inicio a un momento anterior al actual', async () => {
      manager.findOne.mockResolvedValue(buildEvent());

      await expect(
        service.update(
          EVENT_ID,
          {
            scheduledStartAt: '2026-06-01T07:00:00Z',
            scheduledEndAt: '2026-06-01T09:00:00Z',
          },
          actorOf(OWNER_ID),
        ),
      ).rejects.toThrow(/anterior al momento actual/);
      expect(manager.update).not.toHaveBeenCalled();
    });

    it('rechaza con 400 cuando la persona asignada ya tiene otro evento, excluyendo el actual del cruce', async () => {
      manager.findOne.mockResolvedValue(buildEvent());
      conflicts.hasConflictWithManager.mockResolvedValue(true);

      await expect(
        service.update(
          EVENT_ID,
          {
            scheduledStartAt: '2026-06-01T14:00:00Z',
            scheduledEndAt: '2026-06-01T15:00:00Z',
            assignedUserId: OTHER_ID,
          },
          actorOf(OWNER_ID),
        ),
      ).rejects.toThrow(BadRequestException);

      expect(conflicts.hasConflictWithManager).toHaveBeenCalledWith(manager, {
        tenantId: 'tenant-001',
        assignedUserId: OTHER_ID,
        scheduledStartAt: '2026-06-01T14:00:00Z',
        scheduledEndAt: '2026-06-01T15:00:00Z',
        excludeEventId: EVENT_ID,
      });
      expect(manager.update).not.toHaveBeenCalled();
    });

    it('mantiene la persona asignada del evento cuando solo cambia una de las dos horas', async () => {
      manager.findOne.mockResolvedValue(buildEvent());

      await service.update(EVENT_ID, { scheduledEndAt: '2026-06-01T17:00:00Z' }, actorOf(OWNER_ID));

      expect(conflicts.hasConflictWithManager).toHaveBeenCalledWith(
        manager,
        expect.objectContaining({
          assignedUserId: OWNER_ID,
          scheduledStartAt: '2026-06-01T14:00:00.000Z',
          scheduledEndAt: '2026-06-01T17:00:00Z',
        }),
      );
    });

    it('una instalación fuera del horario operativo se rechaza y valida con el manager de la transacción', async () => {
      manager.findOne.mockResolvedValue(buildEvent({ type: WfmWorkType.INSTALLATION }));
      windowResolver.resolveWithManager.mockResolvedValue({
        status: 'CLOSED',
        source: 'COMPANY_HOURS',
        startTime: null,
        endTime: null,
        reason: 'Dia no habil',
      });

      await expect(
        service.update(
          EVENT_ID,
          {
            scheduledStartAt: '2026-06-01T14:00:00Z',
            scheduledEndAt: '2026-06-01T16:00:00Z',
          },
          actorOf(OWNER_ID),
        ),
      ).rejects.toThrow('La instalación debe quedar dentro del horario operativo configurado.');
      expect(windowResolver.resolveWithManager).toHaveBeenCalledWith(
        manager,
        expect.objectContaining({ organizationSiteId: SITE_ID, technicianId: OWNER_ID }),
      );
      expect(windowResolver.resolve).not.toHaveBeenCalled();
      expect(conflicts.hasConflictWithManager).not.toHaveBeenCalled();
    });

    it('una instalación dentro del horario operativo se actualiza', async () => {
      manager.findOne.mockResolvedValue(buildEvent({ type: WfmWorkType.INSTALLATION }));

      const result = await service.update(
        EVENT_ID,
        { scheduledStartAt: '2026-06-01T14:00:00Z', scheduledEndAt: '2026-06-01T16:00:00Z' },
        actorOf(OWNER_ID),
      );

      expect(result.scheduledEndAt).toEqual(new Date('2026-06-01T16:00:00Z'));
      expect(manager.update).toHaveBeenCalledTimes(1);
    });

    it('sin cambio de horario no consulta conflictos y solo escribe los campos enviados', async () => {
      manager.findOne.mockResolvedValue(buildEvent());

      const result = await service.update(
        EVENT_ID,
        { title: 'Revisión de enlace', description: null },
        actorOf(OWNER_ID),
      );

      expect(conflicts.hasConflictWithManager).not.toHaveBeenCalled();
      expect(manager.update).toHaveBeenCalledWith(
        expect.anything(),
        { id: EVENT_ID, tenantId: 'tenant-001' },
        { updatedBy: OWNER_ID, title: 'Revisión de enlace', description: null },
      );
      expect(result).toMatchObject({ title: 'Revisión de enlace', description: null });
      expect(result.assignedUserId).toBe(OWNER_ID);
    });

    it('persiste todos los campos editables y normaliza coordenadas a texto o a nulo', async () => {
      manager.findOne.mockResolvedValue(buildEvent());

      await service.update(
        EVENT_ID,
        {
          title: 'Visita',
          assignedUserId: OTHER_ID,
          organizationSiteId: OTHER_ID,
          address: 'Calle 1 # 2-3',
          municipality: 'Municipio de prueba',
          sector: 'Sector de prueba',
          latitude: 4.5,
          longitude: null,
          expedienteId: null,
          subscriberId: OTHER_ID,
          ticketId: 'T-1',
          contractId: null,
        },
        actorOf(OWNER_ID),
      );

      expect(manager.update).toHaveBeenCalledWith(
        expect.anything(),
        { id: EVENT_ID, tenantId: 'tenant-001' },
        {
          updatedBy: OWNER_ID,
          title: 'Visita',
          assignedUserId: OTHER_ID,
          organizationSiteId: OTHER_ID,
          address: 'Calle 1 # 2-3',
          municipality: 'Municipio de prueba',
          sector: 'Sector de prueba',
          expedienteId: null,
          subscriberId: OTHER_ID,
          ticketId: 'T-1',
          contractId: null,
          latitude: '4.5',
          longitude: null,
        },
      );
    });

    describe('B-07: sede del evento', () => {
      it('`organizationSiteId: null` quita la sede y se escribe `null`', async () => {
        manager.findOne.mockResolvedValue(buildEvent());

        const result = await service.update(
          EVENT_ID,
          { organizationSiteId: null },
          actorOf(OWNER_ID),
        );

        expect(result.organizationSiteId).toBeNull();
        expect(manager.update).toHaveBeenCalledWith(
          expect.anything(),
          { id: EVENT_ID, tenantId: 'tenant-001' },
          expect.objectContaining({ organizationSiteId: null }),
        );
      });

      it('sin `organizationSiteId` conserva la sede y no la escribe', async () => {
        manager.findOne.mockResolvedValue(buildEvent());

        const result = await service.update(EVENT_ID, { title: 'Otro' }, actorOf(OWNER_ID));

        expect(result.organizationSiteId).toBe(SITE_ID);
        expect(manager.update.mock.calls[0]?.[2]).not.toHaveProperty('organizationSiteId');
      });

      it('al quitar la sede, la ventana de una instalación se valida sin sede', async () => {
        manager.findOne.mockResolvedValue(buildEvent({ type: WfmWorkType.INSTALLATION }));

        await service.update(
          EVENT_ID,
          {
            organizationSiteId: null,
            scheduledStartAt: '2026-06-01T14:00:00Z',
            scheduledEndAt: '2026-06-01T16:00:00Z',
          },
          actorOf(OWNER_ID),
        );

        expect(windowResolver.resolveWithManager).toHaveBeenCalledWith(
          manager,
          expect.objectContaining({ organizationSiteId: null }),
        );
      });
    });

    describe('B-08: auditoría', () => {
      it('audita UPDATE con los nombres de los campos, sin sus valores', async () => {
        manager.findOne.mockResolvedValue(buildEvent());

        await service.update(
          EVENT_ID,
          { address: 'Calle 1 # 2-3', subscriberId: OTHER_ID, title: 'Visita' },
          actorOf(OWNER_ID),
        );

        expect(audit.logWithin).toHaveBeenCalledTimes(1);
        const [entry, auditManager] = audit.logWithin.mock.calls[0] as [
          Record<string, unknown>,
          unknown,
        ];
        expect(auditManager).toBe(manager);
        expect(entry).toMatchObject({
          action: 'UPDATE',
          entityType: 'ScheduleEvent',
          entityId: EVENT_ID,
          userId: OWNER_ID,
          newValue: expect.objectContaining({
            fields: ['title', 'address', 'subscriberId'],
          }),
        });
        const serialized = JSON.stringify(entry);
        expect(serialized).not.toContain('Calle 1');
        expect(serialized).not.toContain(OTHER_ID);
      });

      it('no audita si la actualización se rechaza', async () => {
        manager.findOne.mockResolvedValue(buildEvent({ status: ScheduleEventStatus.COMPLETED }));

        await expect(service.update(EVENT_ID, { title: 'x' }, actorOf(OWNER_ID))).rejects.toThrow();
        expect(audit.logWithin).not.toHaveBeenCalled();
      });
    });

    it('convierte la latitud y la longitud numéricas a texto', async () => {
      manager.findOne.mockResolvedValue(buildEvent());

      const result = await service.update(
        EVENT_ID,
        { latitude: null, longitude: -74.07 },
        actorOf(OWNER_ID),
      );

      expect(result.latitude).toBeNull();
      expect(result.longitude).toBe('-74.07');
    });

    it('rechaza con error de validación una latitud fuera de rango antes de abrir la transacción', async () => {
      await expect(
        service.update(EVENT_ID, { latitude: 120 }, actorOf(OWNER_ID)),
      ).rejects.toThrow();
      expect(runMock).not.toHaveBeenCalled();
    });
  });

  describe('visita con orden vinculada: sede y persona (sec-eng H1 y M1)', () => {
    const withOrder = (overrides: Record<string, unknown> = {}) =>
      buildEvent({ executionOrderId: 'eo-1', ...overrides });

    it.each([
      ['otra sede', '55555555-5555-4555-8555-555555555555'],
      ['quitar la sede', null],
    ])(
      'cambiar la sede (%s) se rechaza con EXECUTION_ORDER_SITE_MISMATCH y no escribe',
      async (_name, next) => {
        manager.findOne.mockResolvedValue(withOrder());

        await expect(
          service.update(EVENT_ID, { organizationSiteId: next }, actorOf(OWNER_ID)),
        ).rejects.toMatchObject({
          response: expect.objectContaining({ code: 'EXECUTION_ORDER_SITE_MISMATCH' }),
        });
        expect(manager.update).not.toHaveBeenCalled();
      },
    );

    describe('lo que se envía a la orden al editar', () => {
      const port = { rescheduleFromSchedulingWithManager: jest.fn().mockResolvedValue(undefined) };
      beforeEach(() => {
        port.rescheduleFromSchedulingWithManager.mockClear();
        (service as unknown as { executionOrdersService: unknown }).executionOrdersService = port;
        manager.findOne.mockResolvedValue(withOrder());
      });

      it('solo la hora: la orden recibe la ventana y no el técnico de la visita', async () => {
        await service.update(
          EVENT_ID,
          {
            scheduledStartAt: '2099-06-02T15:00:00.000Z',
            scheduledEndAt: '2099-06-02T16:00:00.000Z',
          },
          actorOf(OWNER_ID),
        );

        const [, , input] = port.rescheduleFromSchedulingWithManager.mock.calls[0]!;
        expect(input).not.toHaveProperty('assignedTechnicianId');
        expect(input).toMatchObject({ executionOrderId: 'eo-1', scheduleEventId: EVENT_ID });
      });

      it('cambia la persona: la orden recibe al técnico nuevo', async () => {
        await service.update(EVENT_ID, { assignedUserId: OTHER_ID }, actorOf(OWNER_ID));

        const [, , input] = port.rescheduleFromSchedulingWithManager.mock.calls[0]!;
        expect(input).toMatchObject({ assignedTechnicianId: OTHER_ID });
      });
    });

    it('reenviar la misma sede (aunque cambie la mayúscula) no es un cambio', async () => {
      manager.findOne.mockResolvedValue(withOrder({ organizationSiteId: SITE_ID }));

      await expect(
        service.update(
          EVENT_ID,
          { organizationSiteId: SITE_ID.toUpperCase(), title: 'Mismo sitio' },
          actorOf(OWNER_ID),
        ),
      ).resolves.toBeDefined();
      expect(manager.update).toHaveBeenCalledTimes(1);
    });

    it('sin orden vinculada la sede sí se puede cambiar', async () => {
      manager.findOne.mockResolvedValue(buildEvent());

      await expect(
        service.update(
          EVENT_ID,
          { organizationSiteId: '55555555-5555-4555-8555-555555555555' },
          actorOf(OWNER_ID),
        ),
      ).resolves.toBeDefined();
    });

    it.each(['inexistente', 'inactiva'])(
      'pasar la visita a una persona %s se rechaza con SCHEDULE_ASSIGNEE_NOT_ELIGIBLE',
      async (kind) => {
        manager.findOne.mockResolvedValue(buildEvent());
        users.findAccountStateWithManager.mockResolvedValueOnce(
          kind === 'inexistente'
            ? null
            : { status: 'INACTIVE', role: 'TECHNICIAN', deletedAt: null },
        );

        await expect(
          service.update(EVENT_ID, { assignedUserId: OTHER_ID }, actorOf(OWNER_ID)),
        ).rejects.toMatchObject({
          response: expect.objectContaining({ code: 'SCHEDULE_ASSIGNEE_NOT_ELIGIBLE' }),
        });
        expect(manager.update).not.toHaveBeenCalled();
      },
    );

    it('editar un campo ajeno a la persona no consulta ni rechaza por la persona actual', async () => {
      users.findAccountStateWithManager.mockClear();
      manager.findOne.mockResolvedValue(buildEvent());

      await expect(
        service.update(EVENT_ID, { title: 'Solo el título' }, actorOf(OWNER_ID)),
      ).resolves.toBeDefined();
      expect(users.findAccountStateWithManager).not.toHaveBeenCalled();
    });
  });

  describe('cambiar solo la persona o la sede', () => {
    const CONFLICT = 'La persona asignada ya tiene un evento activo en ese rango horario';
    const OUTSIDE = 'La instalación debe quedar dentro del horario operativo configurado.';
    /** Ya empezado respecto del reloj de la suite (08:00Z) y sin terminar. */
    const started = {
      scheduledStartAt: new Date('2026-06-01T07:00:00Z'),
      scheduledEndAt: new Date('2026-06-01T09:00:00Z'),
    };
    const closeWindow = () =>
      windowResolver.resolveWithManager.mockResolvedValue({
        status: 'CLOSED',
        source: 'SITE_HOURS',
        startTime: null,
        endTime: null,
        reason: 'Sede cerrada',
      });
    const expectNothingWritten = () => {
      expect(manager.update).not.toHaveBeenCalled();
      expect(audit.logWithin).not.toHaveBeenCalled();
    };

    it('con cruce se rechaza, excluye el propio evento y no escribe ni audita', async () => {
      manager.findOne.mockResolvedValue(buildEvent());
      conflicts.hasConflictWithManager.mockResolvedValue(true);

      await expect(
        service.update(EVENT_ID, { assignedUserId: OTHER_ID }, actorOf(OWNER_ID)),
      ).rejects.toThrow(new BadRequestException(CONFLICT));

      expect(conflicts.hasConflictWithManager).toHaveBeenCalledWith(manager, {
        tenantId: 'tenant-001',
        assignedUserId: OTHER_ID,
        scheduledStartAt: '2026-06-01T14:00:00.000Z',
        scheduledEndAt: '2026-06-01T16:00:00.000Z',
        excludeEventId: EVENT_ID,
      });
      expectNothingWritten();
    });

    it('sin cruce reasigna; un soporte no consulta la ventana', async () => {
      manager.findOne.mockResolvedValue(buildEvent());

      const result = await service.update(
        EVENT_ID,
        { assignedUserId: OTHER_ID },
        actorOf(OWNER_ID),
      );

      expect(result.assignedUserId).toBe(OTHER_ID);
      expect(conflicts.hasConflictWithManager).toHaveBeenCalledTimes(1);
      expect(windowResolver.resolveWithManager).not.toHaveBeenCalled();
    });

    it.each([
      ['la persona', { assignedUserId: OTHER_ID }, SITE_ID, OTHER_ID],
      ['la sede', { organizationSiteId: OTHER_ID }, OTHER_ID, OWNER_ID],
      ['la sede, al quitarla', { organizationSiteId: null }, null, OWNER_ID],
    ])(
      'una instalación fuera de ventana se rechaza al cambiar %s',
      async (_case, input, organizationSiteId, technicianId) => {
        manager.findOne.mockResolvedValue(buildEvent({ type: WfmWorkType.INSTALLATION }));
        closeWindow();

        await expect(service.update(EVENT_ID, input, actorOf(OWNER_ID))).rejects.toThrow(
          new BadRequestException(OUTSIDE),
        );

        expect(windowResolver.resolveWithManager).toHaveBeenCalledWith(
          manager,
          expect.objectContaining({ organizationSiteId, technicianId, dateLocal: '2026-06-01' }),
        );
        expectNothingWritten();
      },
    );

    it('quitar la sede dentro de la ventana y sin cruce se acepta', async () => {
      manager.findOne.mockResolvedValue(buildEvent({ type: WfmWorkType.INSTALLATION }));

      const result = await service.update(
        EVENT_ID,
        { organizationSiteId: null },
        actorOf(OWNER_ID),
      );

      expect(result.organizationSiteId).toBeNull();
      expect(windowResolver.resolveWithManager).toHaveBeenCalledTimes(1);
      expect(conflicts.hasConflictWithManager).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['sin reenviar persona ni sede', SITE_ID, {}],
      [
        'reenviando la misma persona y sede',
        SITE_ID,
        { assignedUserId: OWNER_ID, organizationSiteId: SITE_ID },
      ],
      [
        'reenviándolas en mayúsculas',
        LETTERS_ID,
        {
          assignedUserId: LETTERS_ID.toUpperCase(),
          organizationSiteId: LETTERS_ID.toUpperCase(),
        },
      ],
      ['reenviando la sede nula de un evento sin sede', null, { organizationSiteId: null }],
    ])(
      'editar título y dirección de una instalación ya empezada, %s, no valida',
      async (_case, siteId, resent) => {
        manager.findOne.mockResolvedValue(
          buildEvent({
            ...started,
            type: WfmWorkType.INSTALLATION,
            organizationSiteId: siteId,
            assignedUserId: siteId === LETTERS_ID ? LETTERS_ID : OWNER_ID,
          }),
        );
        closeWindow();
        conflicts.hasConflictWithManager.mockResolvedValue(true);

        await service.update(
          EVENT_ID,
          { title: 'Visita', address: 'Calle 1 # 2-3', ...resent },
          actorOf(OWNER_ID),
        );

        expect(windowResolver.resolveWithManager).not.toHaveBeenCalled();
        expect(conflicts.hasConflictWithManager).not.toHaveBeenCalled();
        expect(manager.update).toHaveBeenCalledTimes(1);
      },
    );

    it('un evento ya empezado se puede reasignar, pero sigue comprobando el cruce', async () => {
      manager.findOne.mockResolvedValue(buildEvent(started));

      await service.update(EVENT_ID, { assignedUserId: OTHER_ID }, actorOf(OWNER_ID));
      expect(manager.update).toHaveBeenCalledTimes(1);

      conflicts.hasConflictWithManager.mockResolvedValue(true);
      await expect(
        service.update(EVENT_ID, { assignedUserId: OTHER_ID }, actorOf(OWNER_ID)),
      ).rejects.toThrow(CONFLICT);
      expect(manager.update).toHaveBeenCalledTimes(1);
    });
  });

  describe('editar y reprogramar: una sola conexión a la vez', () => {
    const range = {
      scheduledStartAt: '2026-06-01T14:00:00Z',
      scheduledEndAt: '2026-06-01T16:00:00Z',
    };

    /** Cuenta las conexiones abiertas a la vez; leer la zona horaria abre una, como sin caché. */
    function setup(type: WfmWorkType) {
      let open = 0;
      const connections = { max: 0 };
      const withConnection = async <T>(work: () => Promise<T>): Promise<T> => {
        open += 1;
        connections.max = Math.max(connections.max, open);
        try {
          return await work();
        } finally {
          open -= 1;
        }
      };
      const getRawOne = jest.fn().mockResolvedValue(undefined);
      const queryBuilder: Record<string, jest.Mock> = { getRawOne };
      for (const step of ['select', 'from', 'where', 'andWhere']) {
        queryBuilder[step] = jest.fn().mockReturnValue(queryBuilder);
      }
      Object.assign(manager, {
        create: jest.fn((_entity, data) => data),
        save: jest.fn(async (_entity, data) => data),
        createQueryBuilder: jest.fn().mockReturnValue(queryBuilder),
      });
      manager.findOne.mockResolvedValue(buildEvent({ type }));
      runMock.mockImplementation((_ds, _schema, fn) =>
        withConnection(() => fn({ manager } as unknown as QueryRunner)),
      );
      const getTimezone = jest.fn(() => withConnection(async () => 'America/Bogota'));
      const target = new ScheduleEventsService(
        {} as DataSource,
        { getTimezone } as unknown as WfmTenantSettingsReadPort,
        windowResolver as unknown as OperatingWindowResolverService,
        new ScheduleConflictService({} as DataSource),
        {} as WorkOrdersService,
        crmPort as unknown as CrmSubscriberReadPort,
        audit as unknown as AuditService,
        undefined,
        users as never,
        {} as never,
      );
      return { connections, getRawOne, getTimezone, target };
    }

    const edit = (target: ScheduleEventsService) =>
      target.update(EVENT_ID, range, actorOf(OWNER_ID));
    const reschedule = (target: ScheduleEventsService) =>
      target.reschedule(
        EVENT_ID,
        { ...range, reason: 'Cambio de cita', expectedUpdatedAt: '2026-06-01T07:00:00.000Z' },
        actorOf(OWNER_ID),
      );
    const reassign = (target: ScheduleEventsService) =>
      target.update(EVENT_ID, { assignedUserId: OTHER_ID }, actorOf(OWNER_ID));
    const changeSite = (target: ScheduleEventsService) =>
      target.update(EVENT_ID, { organizationSiteId: OTHER_ID }, actorOf(OWNER_ID));

    it.each([
      ['editar el horario de', 'una instalación', WfmWorkType.INSTALLATION, edit],
      ['editar el horario de', 'un soporte', WfmWorkType.SUPPORT, edit],
      ['reprogramar', 'una instalación', WfmWorkType.INSTALLATION, reschedule],
      ['reprogramar', 'un soporte', WfmWorkType.SUPPORT, reschedule],
      ['cambiar solo la persona de', 'una instalación', WfmWorkType.INSTALLATION, reassign],
      ['cambiar solo la persona de', 'un soporte', WfmWorkType.SUPPORT, reassign],
      ['cambiar solo la sede de', 'una instalación', WfmWorkType.INSTALLATION, changeSite],
    ])('%s %s', async (_action, _event, type, run) => {
      const { connections, getRawOne, target } = setup(type);

      await run(target);

      expect(getRawOne).toHaveBeenCalledTimes(1);
      expect(windowResolver.resolveWithManager).toHaveBeenCalledTimes(
        type === WfmWorkType.INSTALLATION ? 1 : 0,
      );
      expect(connections.max).toBe(1);
    });

    it('editar sin horario, persona ni sede no lee la zona horaria', async () => {
      const { getTimezone, target } = setup(WfmWorkType.INSTALLATION);

      await target.update(EVENT_ID, { title: 'Revisión de enlace' }, actorOf(OWNER_ID));

      expect(getTimezone).not.toHaveBeenCalled();
      expect(manager.update).toHaveBeenCalledTimes(1);
    });
  });

  describe('transitionStatus: alcance por permiso (SR8-09)', () => {
    const input = { status: ScheduleEventStatus.IN_PROGRESS };

    it('RESCHEDULED ya no es destino: reagendar tiene su acción y no se abre la transacción', async () => {
      runMock.mockClear();

      await expect(
        service.transitionStatus(
          EVENT_ID,
          { status: ScheduleEventStatus.RESCHEDULED },
          actorOf(OWNER_ID),
          [AccessPermissionKey.WFM_DISPATCH_MANAGE],
        ),
      ).rejects.toThrow('Para reagendar una visita usa la acción Reagendar.');
      expect(runMock).not.toHaveBeenCalled();
    });

    it('un id inexistente responde 404', async () => {
      manager.findOne.mockResolvedValue(null);

      await expect(
        service.transitionStatus(EVENT_ID, input, actorOf(OWNER_ID), [
          AccessPermissionKey.WFM_DISPATCH_MANAGE,
        ]),
      ).rejects.toThrow(NotFoundException);
    });

    it('sin wfm.dispatch.manage, un evento ajeno responde el mismo 404 que uno inexistente', async () => {
      manager.findOne.mockResolvedValue(buildEvent({ assignedUserId: OTHER_ID }));

      await expect(
        service.transitionStatus(EVENT_ID, input, actorOf(OWNER_ID), [
          AccessPermissionKey.WFM_DISPATCH_READ,
        ]),
      ).rejects.toThrow(`Evento ${EVENT_ID} no encontrado`);
      expect(manager.update).not.toHaveBeenCalled();
    });

    it('sin permisos en el request cuenta como alcance mínimo: tampoco transiciona lo ajeno', async () => {
      manager.findOne.mockResolvedValue(buildEvent({ assignedUserId: OTHER_ID }));

      await expect(
        service.transitionStatus(EVENT_ID, input, actorOf(OWNER_ID), undefined),
      ).rejects.toThrow(NotFoundException);
    });

    it('con wfm.dispatch.manage transiciona un evento ajeno', async () => {
      manager.findOne.mockResolvedValue(buildEvent({ assignedUserId: OTHER_ID }));

      const result = await service.transitionStatus(EVENT_ID, input, actorOf(OWNER_ID), [
        AccessPermissionKey.WFM_DISPATCH_MANAGE,
      ]);

      expect(result.status).toBe(ScheduleEventStatus.IN_PROGRESS);
      expect(manager.update).toHaveBeenCalledWith(
        expect.anything(),
        { id: EVENT_ID, tenantId: 'tenant-001' },
        { status: ScheduleEventStatus.IN_PROGRESS, updatedBy: OWNER_ID },
      );
    });

    it('sin el permiso, el asignado sí transiciona su propio evento', async () => {
      manager.findOne.mockResolvedValue(buildEvent());

      const result = await service.transitionStatus(EVENT_ID, input, actorOf(OWNER_ID), []);

      expect(result.status).toBe(ScheduleEventStatus.IN_PROGRESS);
    });

    it('un evento terminal no admite transición ni siquiera con wfm.dispatch.manage', async () => {
      manager.findOne.mockResolvedValue(buildEvent({ status: ScheduleEventStatus.COMPLETED }));

      await expect(
        service.transitionStatus(EVENT_ID, input, actorOf(OWNER_ID), [
          AccessPermissionKey.WFM_DISPATCH_MANAGE,
        ]),
      ).rejects.toThrow(/terminal/);
      expect(manager.update).not.toHaveBeenCalled();
    });
  });

  describe('getById: alcance por permiso (CA-9)', () => {
    it('un id inexistente responde 404', async () => {
      manager.findOne.mockResolvedValue(null);

      await expect(
        service.getById(EVENT_ID, actorOf(OWNER_ID), [AccessPermissionKey.WFM_DISPATCH_READ]),
      ).rejects.toThrow(NotFoundException);
    });

    it('con wfm.dispatch.read lee un evento ajeno', async () => {
      const event = buildEvent({ assignedUserId: OTHER_ID });
      manager.findOne.mockResolvedValue(event);

      await expect(
        service.getById(EVENT_ID, actorOf(OWNER_ID), [AccessPermissionKey.WFM_DISPATCH_READ]),
      ).resolves.toBe(event);
    });

    it('sin el permiso, el asignado lee el suyo', async () => {
      const event = buildEvent();
      manager.findOne.mockResolvedValue(event);

      await expect(service.getById(EVENT_ID, actorOf(OWNER_ID), [])).resolves.toBe(event);
    });

    it('sin el permiso, uno ajeno responde 404 y no revela que existe', async () => {
      manager.findOne.mockResolvedValue(buildEvent({ assignedUserId: OTHER_ID }));

      await expect(service.getById(EVENT_ID, actorOf(OWNER_ID), undefined)).rejects.toThrow(
        `Evento ${EVENT_ID} no encontrado`,
      );
    });
  });

  describe('list: filtros', () => {
    type QueryBuilderDouble = {
      where: jest.Mock;
      andWhere: jest.Mock;
      orderBy: jest.Mock;
      addOrderBy: jest.Mock;
      skip: jest.Mock;
      take: jest.Mock;
      getManyAndCount: jest.Mock;
    };
    let qb: QueryBuilderDouble;

    beforeEach(() => {
      qb = {
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getManyAndCount: jest.fn().mockResolvedValue([[buildEvent()], 1]),
      };
      runMock.mockImplementation(async (_ds, _schema, fn) =>
        fn({ manager: { createQueryBuilder: () => qb } } as unknown as QueryRunner),
      );
    });

    it('con todos los filtros agrega una condición por cada uno y acota por tenant', async () => {
      const result = await service.list(
        {
          assignedUserId: OTHER_ID,
          expedienteId: SITE_ID,
          type: WfmWorkType.SUPPORT,
          status: ScheduleEventStatus.SCHEDULED,
          municipality: 'Municipio',
          sector: 'Sector',
          from: '2026-06-01T00:00:00Z',
          to: '2026-06-02T00:00:00Z',
        } as Parameters<ScheduleEventsService['list']>[0],
        actorOf(OWNER_ID),
        [AccessPermissionKey.WFM_DISPATCH_READ],
      );

      expect(qb.where).toHaveBeenCalledWith('se.tenant_id = :tenantId', { tenantId: 'tenant-001' });
      const conditions = qb.andWhere.mock.calls.map(([sql]: [string]) => sql);
      expect(conditions).toEqual(
        expect.arrayContaining([
          'se.scheduled_start_at < :to AND se.scheduled_end_at > :from',
          'se.assigned_user_id = :assignedUserId',
          'se.expediente_id = :expedienteId',
          'se.type = :type',
          'se.status = :status',
          'se.municipality ILIKE :mun',
          'se.sector ILIKE :sector',
        ]),
      );
      expect(conditions).not.toContain('se.assigned_user_id = :uid');
      expect(result.data).toHaveLength(1);
      expect(result.meta.total).toBe(1);
    });

    it('un filtro solo con «desde» o solo con «hasta» acota un único extremo', async () => {
      await service.list(
        { from: '2026-06-01T00:00:00Z' } as Parameters<ScheduleEventsService['list']>[0],
        actorOf(OWNER_ID),
        [AccessPermissionKey.WFM_DISPATCH_READ],
      );
      await service.list(
        { to: '2026-06-02T00:00:00Z' } as Parameters<ScheduleEventsService['list']>[0],
        actorOf(OWNER_ID),
        [AccessPermissionKey.WFM_DISPATCH_READ],
      );

      const conditions = qb.andWhere.mock.calls.map(([sql]: [string]) => sql);
      expect(conditions.filter((sql) => sql.startsWith('se.scheduled_'))).toEqual([
        'se.scheduled_end_at > :from',
        'se.scheduled_start_at < :to',
      ]);
    });

    it('el filtro por suscriptor sin expediente usa solo el suscriptor y excluye eventos de ticket', async () => {
      await service.list(
        { subscriberId: OTHER_ID } as Parameters<ScheduleEventsService['list']>[0],
        actorOf(OWNER_ID),
        [AccessPermissionKey.WFM_DISPATCH_READ],
      );

      expect(qb.andWhere).toHaveBeenCalledWith('se.subscriber_id = :subscriberId', {
        subscriberId: OTHER_ID,
      });
      expect(qb.andWhere).toHaveBeenCalledWith('se.ticket_id IS NULL');
    });

    it('el filtro por suscriptor con expediente cubre también los eventos de su expediente', async () => {
      crmPort.findExpedienteId.mockResolvedValue(SITE_ID);

      await service.list(
        { subscriberId: OTHER_ID } as Parameters<ScheduleEventsService['list']>[0],
        actorOf(OWNER_ID),
        [AccessPermissionKey.WFM_DISPATCH_READ],
      );

      expect(crmPort.findExpedienteId).toHaveBeenCalledWith('tenant-001', 'tenant_001', OTHER_ID);
      expect(qb.andWhere).toHaveBeenCalledWith(
        '(se.subscriber_id = :subscriberId OR se.expediente_id = :subscriberExpedienteId)',
        { subscriberId: OTHER_ID, subscriberExpedienteId: SITE_ID },
      );
    });
  });
});
