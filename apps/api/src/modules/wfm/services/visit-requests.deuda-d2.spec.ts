import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { AccessPermissionKey, AuditAction, VisitRequestStatus } from '@iwana/shared';
import { WorkOrderSourceContext, WfmWorkType } from '@iwana/shared';
import type { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { VisitRequestsService } from './visit-requests.service';

const mockRunInTenantSchema = jest.fn();

jest.mock('@iwana/db', () => {
  const actual = jest.requireActual('@iwana/db') as Record<string, unknown>;
  return {
    ...actual,
    runInTenantSchema: (...args: Parameters<typeof mockRunInTenantSchema>) =>
      mockRunInTenantSchema(...args),
    TenantContext: {
      getOrThrow: () => ({ tenantId: 'tenant-001', schemaName: 'tenant_test' }),
    },
  };
});

const K = AccessPermissionKey;
const SITE_A = '11111111-1111-4111-8111-111111111111';
const SITE_B = '22222222-2222-4222-8222-222222222222';
const SUBSCRIBER_ID = '33333333-3333-4333-8333-333333333333';
const actor = { sub: 'actor-001', type: 'tenant' } as unknown as JwtPayload;
const COMPANY = [K.WFM_VISIT_REQUESTS_MANAGE];

/** Claves de datos del suscriptor que jamás deben llegar a la auditoría. */
const PII_KEYS = ['address', 'latitude', 'longitude', 'subscriberId', 'title', 'description'];

describe('Deuda ADR-120 D2: solicitudes de visita (B-06, B-08, B-11, B-14)', () => {
  let service: VisitRequestsService;
  let manager: {
    findOne: jest.Mock;
    update: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
    query: jest.Mock;
  };
  let audit: { logWithin: jest.Mock };
  let siteScope: { evaluateSite: jest.Mock };
  let sites: { findReferenceById: jest.Mock };
  let names: { findDisplayNamesByIds: jest.Mock };
  let users: { findAll: jest.Mock };

  const stored = (overrides: Record<string, unknown> = {}) => ({
    id: 'vr-1',
    tenantId: 'tenant-001',
    status: VisitRequestStatus.READY_TO_SCHEDULE,
    originContext: WorkOrderSourceContext.CRM,
    originRef: null,
    originLabel: null,
    workType: WfmWorkType.SUPPORT,
    priority: 'NORMAL',
    title: 'Visita de Juan Pérez',
    description: 'Notas con datos del cliente',
    organizationSiteId: SITE_A,
    address: 'Cra 1 # 2-3',
    municipality: 'Bogotá',
    sector: null,
    latitude: 4.6,
    longitude: -74.1,
    requestedWindowStartAt: null,
    requestedWindowEndAt: null,
    slaDueAt: null,
    expedienteId: null,
    subscriberId: SUBSCRIBER_ID,
    ticketId: null,
    contractId: null,
    retryCount: 0,
    ...overrides,
  });

  const withStored = (visitRequest: Record<string, unknown>) => {
    manager.findOne.mockResolvedValue(visitRequest);
  };

  beforeEach(() => {
    mockRunInTenantSchema.mockReset();
    manager = {
      findOne: jest.fn(),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
      create: jest.fn().mockImplementation((_entity, data) => data),
      save: jest.fn().mockImplementation(async (_entity, entity) => ({ id: 'vr-new', ...entity })),
      query: jest.fn().mockResolvedValue([]),
    };
    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({ manager }),
    );
    audit = { logWithin: jest.fn().mockResolvedValue(undefined) };
    siteScope = { evaluateSite: jest.fn().mockResolvedValue('OUT_OF_SCOPE') };
    sites = { findReferenceById: jest.fn().mockResolvedValue({ id: SITE_B, isActive: true }) };
    names = {
      findDisplayNamesByIds: jest.fn().mockResolvedValue(new Map()),
    };
    users = { findAll: jest.fn() };
    service = new VisitRequestsService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      names as never,
      users as never,
      { findExpedienteId: jest.fn().mockResolvedValue(null) } as never,
      audit as never,
      siteScope as never,
      sites as never,
      {} as never,
    );
  });

  describe('B-06: PATCH context con alcance de sede sobre la actual y la nueva', () => {
    const patch = (input: Record<string, unknown>, permissions = COMPANY) =>
      service.updateVisitRequestContext('vr-1', input, actor, permissions);

    it('con manage de empresa mueve a otra sede activa sin consultar el alcance de sede', async () => {
      withStored(stored());
      const result = await patch({ organizationSiteId: SITE_B });
      expect(result.organizationSiteId).toBe(SITE_B);
      expect(siteScope.evaluateSite).not.toHaveBeenCalled();
      expect(sites.findReferenceById).toHaveBeenCalledWith(SITE_B);
    });

    it('la sede nueva inexistente o inactiva → 400, aun con manage de empresa', async () => {
      withStored(stored());
      sites.findReferenceById.mockResolvedValueOnce(null);
      await expect(patch({ organizationSiteId: SITE_B })).rejects.toBeInstanceOf(
        BadRequestException,
      );
      sites.findReferenceById.mockResolvedValueOnce({ id: SITE_B, isActive: false });
      await expect(patch({ organizationSiteId: SITE_B })).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(manager.update).not.toHaveBeenCalled();
    });

    it('reenviar la misma sede no la revalida (una sede dada de baja no bloquea otras correcciones)', async () => {
      withStored(stored());
      await patch({ organizationSiteId: SITE_A, address: 'Calle nueva' });
      expect(sites.findReferenceById).not.toHaveBeenCalled();
    });

    it('un perfil de sede con alcance sobre la actual y la nueva mueve la solicitud', async () => {
      withStored(stored());
      siteScope.evaluateSite.mockResolvedValue('ALLOWED');
      await patch({ organizationSiteId: SITE_B }, []);
      expect(siteScope.evaluateSite).toHaveBeenCalledWith({
        actorId: 'actor-001',
        siteId: SITE_A,
        permissionKey: K.WFM_VISIT_REQUESTS_MANAGE,
      });
      expect(siteScope.evaluateSite).toHaveBeenCalledWith(
        expect.objectContaining({ siteId: SITE_B }),
      );
      expect(manager.update).toHaveBeenCalled();
    });

    it('un perfil de sede sin alcance sobre la sede actual → 403 y no escribe', async () => {
      withStored(stored());
      siteScope.evaluateSite.mockImplementation(async ({ siteId }: { siteId: string }) =>
        siteId === SITE_B ? 'ALLOWED' : 'OUT_OF_SCOPE',
      );
      await expect(patch({ organizationSiteId: SITE_B }, [])).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      expect(manager.update).not.toHaveBeenCalled();
    });

    it('un perfil de sede sin alcance sobre la sede nueva → 403 y no escribe', async () => {
      withStored(stored());
      siteScope.evaluateSite.mockImplementation(async ({ siteId }: { siteId: string }) =>
        siteId === SITE_A ? 'ALLOWED' : 'IN_SCOPE_NO_ACTION',
      );
      await expect(patch({ organizationSiteId: SITE_B }, [])).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      expect(manager.update).not.toHaveBeenCalled();
    });

    it('un perfil de sede no opera una solicitud sin sede ni la deja sin sede', async () => {
      siteScope.evaluateSite.mockResolvedValue('ALLOWED');
      withStored(stored({ organizationSiteId: null }));
      await expect(patch({ address: 'Otra' }, [])).rejects.toBeInstanceOf(ForbiddenException);
      withStored(stored());
      await expect(patch({ organizationSiteId: null }, [])).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      expect(manager.update).not.toHaveBeenCalled();
    });

    // Defensa en profundidad del servicio: por HTTP el guard ya da 403 a un perfil de sede sin sede en el cuerpo (ola8-access-keys, SECD2-06).
    it('servicio: sin sede en el cuerpo, un perfil de sede con alcance sobre la actual edita el resto', async () => {
      withStored(stored());
      siteScope.evaluateSite.mockResolvedValue('ALLOWED');
      await patch({ address: 'Otra' }, []);
      expect(sites.findReferenceById).not.toHaveBeenCalled();
      expect(manager.update).toHaveBeenCalled();
    });

    it('409 si la solicitud cambió de sede entre la comprobación del alcance y la escritura', async () => {
      siteScope.evaluateSite.mockResolvedValue('ALLOWED');
      manager.findOne
        .mockResolvedValueOnce(stored())
        .mockResolvedValueOnce(stored({ organizationSiteId: SITE_B }));
      await expect(patch({ address: 'Otra' }, [])).rejects.toBeInstanceOf(ConflictException);
      expect(manager.update).not.toHaveBeenCalled();
    });

    it('`null` con manage de empresa quita la sede; `undefined` la conserva', async () => {
      withStored(stored());
      expect((await patch({ organizationSiteId: null })).organizationSiteId).toBeNull();
      withStored(stored());
      expect((await patch({ address: 'x' })).organizationSiteId).toBe(SITE_A);
    });

    it('el origen no CRM sigue decidiéndose con los permisos de empresa', async () => {
      withStored(stored({ originContext: WorkOrderSourceContext.ASSURANCE }));
      await expect(patch({ address: 'x' })).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('cancelar y rechazar solo desde pendientes', () => {
    it.each(
      Object.values(VisitRequestStatus).flatMap((status) =>
        (['cancelar', 'rechazar'] as const).map((action) => [action, status] as const),
      ),
    )('%s una solicitud %s', async (action, status) => {
      withStored(stored({ status }));
      const run = () =>
        action === 'cancelar'
          ? service.cancelVisitRequest('vr-1', { cancelReason: 'x' }, actor, COMPANY)
          : service.rejectVisitRequest('vr-1', { rejectReason: 'x' }, actor, COMPANY);
      const target =
        action === 'cancelar' ? VisitRequestStatus.CANCELLED : VisitRequestStatus.REJECTED;
      const pending: VisitRequestStatus[] = [
        VisitRequestStatus.PENDING,
        VisitRequestStatus.NEEDS_CONTEXT,
        VisitRequestStatus.READY_TO_SCHEDULE,
        VisitRequestStatus.REQUIRES_RESCHEDULE,
      ];

      if (pending.includes(status) || status === target) {
        await expect(run()).resolves.toMatchObject({ status: target });
        return;
      }
      await expect(run()).rejects.toMatchObject({
        status: 409,
        response: {
          code: 'VISIT_REQUEST_NOT_PENDING',
          message: `La solicitud ya no está en pendientes y no se puede ${action}.`,
        },
      });
      expect(manager.update).not.toHaveBeenCalled();
    });
  });

  describe('B-08: auditoría de escrituras sin datos del suscriptor', () => {
    const lastAudit = () => audit.logWithin.mock.calls.at(-1)?.[0] as Record<string, unknown>;
    const noPii = (entry: Record<string, unknown>) => {
      const serialized = JSON.stringify([entry['oldValue'], entry['newValue']]);
      const keys = [entry['oldValue'], entry['newValue']].flatMap((value) =>
        value ? Object.keys(value as object) : [],
      );
      for (const key of PII_KEYS) expect(keys).not.toContain(key);
      expect(serialized).not.toContain('Juan');
      expect(serialized).not.toContain('Cra 1');
    };

    it('crear audita CREATE con el manager de la transacción', async () => {
      await service.createVisitRequest(
        {
          originContext: WorkOrderSourceContext.CRM,
          originRef: null,
          workType: WfmWorkType.SUPPORT,
          title: 'Visita de Juan Pérez',
          address: 'Cra 1 # 2-3',
          subscriberId: SUBSCRIBER_ID,
          organizationSiteId: SITE_A,
        } as never,
        actor,
        [K.WFM_SCHEDULE_MANAGE],
      );
      expect(audit.logWithin).toHaveBeenCalledTimes(1);
      expect(audit.logWithin).toHaveBeenCalledWith(expect.anything(), manager);
      expect(lastAudit()).toMatchObject({
        action: AuditAction.CREATE,
        entityType: 'VisitRequest',
        entityId: 'vr-new',
        userId: 'actor-001',
        oldValue: null,
        newValue: expect.objectContaining({ organizationSiteId: SITE_A }),
      });
      noPii(lastAudit());
    });

    it('corregir el contexto audita UPDATE con los nombres de los campos, no sus valores', async () => {
      withStored(stored());
      await service.updateVisitRequestContext(
        'vr-1',
        { address: 'Cra 9 # 9-9', latitude: 4.7 },
        actor,
        COMPANY,
      );
      expect(lastAudit()).toMatchObject({
        action: AuditAction.UPDATE,
        entityType: 'VisitRequest',
        entityId: 'vr-1',
        newValue: expect.objectContaining({ fields: ['address', 'latitude'] }),
      });
      noPii(lastAudit());
      expect(JSON.stringify(lastAudit())).not.toContain('Cra 9');
    });

    it('cancelar audita el cambio de estado y la longitud del motivo, no el texto', async () => {
      withStored(stored());
      await service.cancelVisitRequest(
        'vr-1',
        { cancelReason: 'El cliente Juan pidió cancelar' },
        actor,
        COMPANY,
      );
      expect(lastAudit()).toMatchObject({
        action: AuditAction.UPDATE,
        oldValue: expect.objectContaining({ status: VisitRequestStatus.READY_TO_SCHEDULE }),
        newValue: expect.objectContaining({
          status: VisitRequestStatus.CANCELLED,
          cancelReasonLength: 'El cliente Juan pidió cancelar'.length,
        }),
      });
      noPii(lastAudit());
      expect(JSON.stringify(lastAudit())).not.toContain('pidió');
    });

    it('rechazar audita la longitud del motivo, no el texto; repetirlo no audita', async () => {
      withStored(stored());
      await service.rejectVisitRequest(
        'vr-1',
        { rejectReason: 'El cliente Ana no contesta' },
        actor,
        COMPANY,
      );
      expect(lastAudit()).toMatchObject({
        action: AuditAction.UPDATE,
        newValue: expect.objectContaining({
          status: VisitRequestStatus.REJECTED,
          cancelReasonLength: 'El cliente Ana no contesta'.length,
        }),
      });
      noPii(lastAudit());
      expect(JSON.stringify(lastAudit())).not.toContain('Ana');
      audit.logWithin.mockClear();
      withStored(stored({ status: VisitRequestStatus.REJECTED }));
      await service.rejectVisitRequest('vr-1', { rejectReason: 'otra vez' }, actor, COMPANY);
      expect(audit.logWithin).not.toHaveBeenCalled();
    });

    it('cancelar una solicitud ya cancelada es idempotente y no audita', async () => {
      withStored(stored({ status: VisitRequestStatus.CANCELLED }));
      await service.cancelVisitRequest('vr-1', { cancelReason: 'otra vez' }, actor, COMPANY);
      expect(audit.logWithin).not.toHaveBeenCalled();
    });

    it('si la auditoría falla, la escritura falla con ella (misma transacción)', async () => {
      withStored(stored());
      audit.logWithin.mockRejectedValueOnce(new Error('audit down'));
      await expect(
        service.cancelVisitRequest('vr-1', { cancelReason: 'x' }, actor, COMPANY),
      ).rejects.toThrow('audit down');
    });
  });

  describe('B-11: nombre del cliente por el puerto de CRM', () => {
    it('resuelve el nombre del expediente con el puerto, no con ExpedienteService', async () => {
      names.findDisplayNamesByIds.mockResolvedValue(
        new Map([['44444444-4444-4444-8444-444444444444', 'Cliente de prueba']]),
      );
      withStored(stored({ expedienteId: '44444444-4444-4444-8444-444444444444' }));
      const result = await service.getVisitRequestById('vr-1', COMPANY);
      expect(result.customerDisplayName).toBe('Cliente de prueba');
      expect(names.findDisplayNamesByIds).toHaveBeenCalledWith(expect.anything(), [
        '44444444-4444-4444-8444-444444444444',
      ]);
    });
  });

  describe('B-14: correo del personal en eligible-assignees', () => {
    const user = {
      id: 'u-1',
      email: 'persona@ejemplo.test',
      firstName: 'Paula',
      lastName: 'Plaza',
      role: 'TECHNICIAN',
      status: 'ACTIVE',
      tenantId: 'tenant-001',
      isOperationalResource: true,
      jobTitle: null,
      deletedAt: null,
    };
    beforeEach(() => {
      users.findAll.mockResolvedValue({ data: [user], meta: { nextCursor: null, total: 1 } });
    });

    it('con users.read incluye el correo', async () => {
      const [item] = await service.listEligibleOperationalAssignees([K.USERS_READ]);
      expect(item?.email).toBe('persona@ejemplo.test');
    });

    it('sin users.read o sin permisos en el request, la respuesta no trae el campo', async () => {
      for (const permissions of [[K.WFM_PLANNING_READ], [], undefined]) {
        const [item] = await service.listEligibleOperationalAssignees(permissions);
        expect(item).not.toHaveProperty('email');
        expect(item).toMatchObject({ id: 'u-1', firstName: 'Paula', lastName: 'Plaza' });
      }
    });
  });
});
