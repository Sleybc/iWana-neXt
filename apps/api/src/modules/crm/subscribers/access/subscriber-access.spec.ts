import {
  type ExecutionContext,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { lastValueFrom, of } from 'rxjs';
import { TenantContext } from '@iwana/db';
import { AccessPermissionKey, AuditAction } from '@iwana/shared';
import { subscriberNotFound } from '../subscribers.service';
import { SubscriberAccessMonitor } from './subscriber-access-monitor.service';
import { resolveSubscriberAccessSetting } from './subscriber-access.config';
import {
  ASSIGNED_SUBSCRIBER_SCOPE_KEY,
  type AssignedSubscriberScopeOptions,
  SubscriberAssignedScopeInterceptor,
  type SubscriberScopedRequest,
} from './subscriber-assigned-scope.interceptor';
import { SubscriberAssignmentScopeService } from './subscriber-assignment-scope.service';

const K = AccessPermissionKey;
const SUBSCRIBER_ID = '00000000-0000-4000-A000-0000000000F1';
const TENANT = { tenantId: '00000000-0000-4000-a000-0000000000f2', schemaName: 'tenant_scope' };
const OPTIONS: AssignedSubscriberScopeOptions = {
  param: 'id',
  notFound: subscriberNotFound,
  projectsGroups: true,
  resource: 'Subscriber',
};

function harness(request: SubscriberScopedRequest, assigned: boolean) {
  const scope = { isAssigned: jest.fn().mockResolvedValue(assigned) };
  const audit = { log: jest.fn().mockResolvedValue(undefined) };
  const reflector = { get: jest.fn(() => OPTIONS) } as unknown as Reflector;
  const interceptor = new SubscriberAssignedScopeInterceptor(
    reflector,
    audit as never,
    scope as never,
  );
  const context = {
    getHandler: () => ({}),
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  const handler = { handle: jest.fn(() => of('ficha')) };
  const run = async () => lastValueFrom(await interceptor.intercept(context, handler));
  return { scope, audit, handler, run };
}

function request(
  permissions: AccessPermissionKey[],
  scope?: 'ALL' | 'ASSIGNED',
): SubscriberScopedRequest {
  return {
    user: { sub: 'tecnico-1', role: 'TECHNICIAN', type: 'tenant' } as never,
    params: { id: SUBSCRIBER_ID },
    effectivePermissions: permissions,
    ...(scope ? { readAccessScope: scope } : {}),
  };
}

describe('SubscriberAssignedScopeInterceptor (SR-03)', () => {
  it('con «asignados» y sin asignación responde el mismo 404 de un id inexistente y lo audita', async () => {
    const req = request([K.CRM_SUBSCRIBERS_READ_ASSIGNED], 'ASSIGNED');
    const { scope, audit, handler, run } = harness(req, false);

    const error = await run().catch((caught: unknown) => caught);
    const missing = subscriberNotFound(SUBSCRIBER_ID);

    expect(error).toBeInstanceOf(NotFoundException);
    expect((error as NotFoundException).getResponse()).toEqual(missing.getResponse());
    expect((error as NotFoundException).message).toBe(missing.message);
    expect(scope.isAssigned).toHaveBeenCalledWith('tecnico-1', SUBSCRIBER_ID);
    expect(handler.handle).not.toHaveBeenCalled();
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: AuditAction.RECORD_ACCESS,
        entityId: SUBSCRIBER_ID,
        newValue: { role: 'TECHNICIAN', scope: 'ASSIGNED', outcome: 'NOT_ASSIGNED' },
      }),
    );
  });

  it('con «asignados» y OT o visita activa deja pasar y marca la asignación', async () => {
    const req = request([K.CRM_SUBSCRIBERS_READ_ASSIGNED], 'ASSIGNED');
    const { handler, run } = harness(req, true);

    await expect(run()).resolves.toBe('ficha');
    expect(handler.handle).toHaveBeenCalled();
    expect(req.subscriberAssigned).toBe(true);
  });

  it('con «todos» y los grupos completos no consulta el puerto', async () => {
    const req = request(
      [K.CRM_SUBSCRIBERS_READ, K.CRM_SUBSCRIBERS_CONTACT_READ, K.CRM_SUBSCRIBERS_ADDRESS_READ],
      'ALL',
    );
    const { scope, run } = harness(req, false);

    await run();
    expect(scope.isAssigned).not.toHaveBeenCalled();
    expect(req.subscriberAssigned).toBeUndefined();
  });

  it('con «todos» y un grupo solo en «asignados» consulta el puerto sin rechazar', async () => {
    const req = request([K.CRM_SUBSCRIBERS_READ, K.CRM_SUBSCRIBERS_CONTACT_READ_ASSIGNED], 'ALL');
    const { scope, handler, run } = harness(req, false);

    await run();
    expect(scope.isAssigned).toHaveBeenCalled();
    expect(req.subscriberAssigned).toBe(false);
    expect(handler.handle).toHaveBeenCalled();
  });

  it('la plataforma no pasa por el puerto', async () => {
    const req = { ...request([], 'ASSIGNED'), user: { sub: 'p', type: 'platform' } as never };
    const { scope, run } = harness(req, false);
    await run();
    expect(scope.isAssigned).not.toHaveBeenCalled();
  });

  it('la ruta declara sus opciones con la clave de metadatos', () => {
    expect(ASSIGNED_SUBSCRIBER_SCOPE_KEY).toBe('assignedSubscriberScope');
  });
});

describe('SubscriberAssignmentScopeService (SR-10)', () => {
  const dataSource = {
    createQueryRunner: () => ({
      connect: jest.fn(),
      startTransaction: jest.fn(),
      commitTransaction: jest.fn(),
      rollbackTransaction: jest.fn(),
      release: jest.fn(),
      isTransactionActive: true,
      query: jest.fn(async (sql: string) =>
        sql.includes('FROM subscribers') ? [{ expediente_id: 'exp-1' }] : undefined,
      ),
      manager: {},
    }),
  };
  const inTenant = <T>(run: () => Promise<T>) =>
    TenantContext.run({ ...TENANT, tenantSlug: 'scope' }, run);

  it('con OT activa no consulta la agenda; compara por uuid canónico', async () => {
    const tasks = { hasActiveAssignment: jest.fn().mockResolvedValue(true) };
    const wfm = { hasActiveEvent: jest.fn() };
    const service = new SubscriberAssignmentScopeService(
      dataSource as never,
      tasks as never,
      wfm as never,
    );

    await expect(inTenant(() => service.isAssigned('tecnico-1', SUBSCRIBER_ID))).resolves.toBe(
      true,
    );
    expect(tasks.hasActiveAssignment).toHaveBeenCalledWith({
      userId: 'tecnico-1',
      subscriberId: SUBSCRIBER_ID.toLowerCase(),
      blockedMaxAgeHours: 72,
    });
    expect(wfm.hasActiveEvent).not.toHaveBeenCalled();
  });

  it('sin OT consulta la agenda con el expediente del suscriptor y la ventana', async () => {
    const tasks = { hasActiveAssignment: jest.fn().mockResolvedValue(false) };
    const wfm = { hasActiveEvent: jest.fn().mockResolvedValue(true) };
    const config = { get: jest.fn((key: string) => (key.includes('WINDOW') ? '6' : undefined)) };
    const service = new SubscriberAssignmentScopeService(
      dataSource as never,
      tasks as never,
      wfm as never,
      config as never,
    );

    await expect(inTenant(() => service.isAssigned('tecnico-1', SUBSCRIBER_ID))).resolves.toBe(
      true,
    );
    expect(wfm.hasActiveEvent).toHaveBeenCalledWith({
      userId: 'tecnico-1',
      subscriberId: SUBSCRIBER_ID.toLowerCase(),
      expedienteId: 'exp-1',
      windowHours: 6,
    });
  });

  it('sin los puertos falla cerrado', async () => {
    const service = new SubscriberAssignmentScopeService(dataSource as never);
    await expect(
      inTenant(() => service.isAssigned('tecnico-1', SUBSCRIBER_ID)),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});

describe('SubscriberAccessMonitor (SR-13)', () => {
  const inTenant = <T>(run: () => Promise<T>) =>
    TenantContext.run({ ...TENANT, tenantSlug: 'scope' }, run);

  function monitorWith(evalResult: () => Promise<unknown>, env: Record<string, string> = {}) {
    const redis = { eval: jest.fn(evalResult), get: jest.fn(), set: jest.fn() };
    const audit = { log: jest.fn().mockResolvedValue(undefined) };
    const config = { get: jest.fn((key: string) => env[key]) };
    const monitor = new SubscriberAccessMonitor(audit as never, redis as never, config as never);
    return { monitor, redis, audit };
  }

  it('al superar el umbral avisa una vez con auditoría sin datos personales, y no bloquea', async () => {
    const { monitor, redis, audit } = monitorWith(async () => 301);
    const warn = jest.spyOn(monitor['logger'], 'warn').mockImplementation(() => undefined);

    await expect(inTenant(() => monitor.recordAccess('actor-1', SUBSCRIBER_ID))).resolves.toBe(
      undefined,
    );

    const [script, keys, counter, alerted, member, windowMs, threshold, distinct] = redis.eval.mock
      .calls[0] as unknown[];
    expect(String(script)).toContain('SADD');
    expect(keys).toBe(2);
    expect(String(counter)).toContain(`RECORD_ACCESS:${TENANT.tenantId}:actor-1:`);
    expect(alerted).toBe(`${String(counter)}:alerted`);
    expect([member, windowMs, threshold, distinct]).toEqual([SUBSCRIBER_ID, '3600000', '300', '1']);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({
        entityType: 'SubscriberAccessAlert',
        userId: 'actor-1',
        newValue: expect.objectContaining({ kind: 'RECORD_ACCESS', count: 301, threshold: 300 }),
      }),
    );
    expect(JSON.stringify(audit.log.mock.calls)).not.toContain(SUBSCRIBER_ID);
  });

  it('dentro del umbral (o ya avisado en la ventana) no avisa', async () => {
    const { monitor, audit } = monitorWith(async () => 0);
    await inTenant(() => monitor.listRows('actor-1', 20));
    await inTenant(() => monitor.lookup('actor-1'));
    expect(audit.log).not.toHaveBeenCalled();
  });

  it('si Redis falla, la lectura sigue (falla abierto)', async () => {
    const { monitor, audit } = monitorWith(async () => {
      throw new Error('Redis caído');
    });
    await expect(inTenant(() => monitor.recordAccess('actor-1', SUBSCRIBER_ID))).resolves.toBe(
      undefined,
    );
    expect(audit.log).not.toHaveBeenCalled();
  });

  it('el umbral es configurable dentro de su mínimo y máximo', () => {
    const { monitor } = monitorWith(async () => 0, {
      CRM_RECORD_ACCESS_ALERT_PER_HOUR: '500',
      CRM_LIST_ACCESS_ROWS_ALERT_PER_HOUR: '1',
      CRM_LOOKUP_ALERT_PER_HOUR: '9999',
    });
    expect(monitor.thresholds()).toEqual({ RECORD_ACCESS: 500, LIST_ROWS: 2000, LOOKUP: 60 });
    expect(resolveSubscriberAccessSetting('recordAccessPerHour', '19')).toBe(300);
    expect(resolveSubscriberAccessSetting('recordAccessPerHour', '20')).toBe(20);
  });

  it('al arrancar deja en el log los umbrales efectivos, sin datos personales, también sin Redis', async () => {
    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const monitor = new SubscriberAccessMonitor({ log: jest.fn() } as never, undefined, {
      get: jest.fn(() => '500'),
    } as never);

    await monitor.onModuleInit();

    expect(log).toHaveBeenCalledWith(
      'Umbrales de aviso de acceso a suscriptores por actor y hora: fichas=500 filas=500 búsquedas por identificador=60',
    );
    log.mockRestore();
  });

  it('cada cambio de umbral queda en la auditoría de plataforma al arrancar', async () => {
    const redis = {
      get: jest.fn().mockResolvedValue(JSON.stringify({ RECORD_ACCESS: 300 })),
      set: jest.fn().mockResolvedValue('OK'),
    };
    const platformAudit = { log: jest.fn().mockResolvedValue(undefined) };
    const monitor = new SubscriberAccessMonitor(
      { log: jest.fn() } as never,
      redis as never,
      { get: jest.fn(() => undefined) } as never,
      platformAudit as never,
    );

    await monitor.onModuleInit();
    redis.get.mockResolvedValueOnce(redis.set.mock.calls[0]?.[1]);
    await monitor.onModuleInit();

    expect(platformAudit.log).toHaveBeenCalledTimes(1);
    expect(platformAudit.log).toHaveBeenCalledWith(
      expect.objectContaining({
        entityType: 'SubscriberAccessAlertThresholds',
        oldValue: { RECORD_ACCESS: 300 },
        newValue: { RECORD_ACCESS: 300, LIST_ROWS: 2000, LOOKUP: 60 },
      }),
    );
  });
});
