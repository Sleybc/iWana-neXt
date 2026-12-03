import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AccessPermissionKey, UserRole } from '@iwana/shared';
import { isFieldExecutor, restrictsTaskTargets } from '../services/execution-orders.service';
import { ExecutionOrderAccessGuard } from './execution-order-access.guard';
import { EXECUTION_ORDER_TENANT_SCOPED_KEY } from './execution-order-tenant-scoped.decorator';

describe('ExecutionOrderAccessGuard', () => {
  const actor = {
    sub: 'admin-001',
    role: UserRole.ADMIN,
    type: 'tenant',
  } as never;

  const makeContext = (
    method: string,
    params: Record<string, string> = { id: 'order-001' },
    effectivePermissions: AccessPermissionKey[] = [],
  ): ExecutionContext =>
    ({
      getHandler: jest.fn(),
      getClass: jest.fn(),
      switchToHttp: () => ({
        getRequest: () => ({
          method,
          params,
          user: actor,
          effectivePermissions,
        }),
      }),
    }) as unknown as ExecutionContext;

  it('marks execute routes as technical execution', async () => {
    const service = { assertActorAccess: jest.fn().mockResolvedValue(undefined) };
    const reflector = {
      getAllAndOverride: jest
        .fn()
        .mockReturnValue([AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_EXECUTE]),
    } as unknown as Reflector;
    const guard = new ExecutionOrderAccessGuard(service as never, reflector);

    const granted = [
      AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_EXECUTE,
      AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ_ASSIGNED,
    ];
    await expect(guard.canActivate(makeContext('POST', undefined, granted))).resolves.toBe(true);
    // Los permisos efectivos del request llegan al servicio como conjunto (D-7).
    expect(service.assertActorAccess).toHaveBeenCalledWith(
      'order-001',
      actor,
      new Set(granted),
      true,
      true,
      false,
    );
  });

  it('keeps supervise writes distinct from technical execution', async () => {
    const service = { assertActorAccess: jest.fn().mockResolvedValue(undefined) };
    const reflector = {
      getAllAndOverride: jest
        .fn()
        .mockReturnValue([AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_SUPERVISE]),
    } as unknown as Reflector;
    const guard = new ExecutionOrderAccessGuard(service as never, reflector);

    const granted = [AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_SUPERVISE];
    await expect(guard.canActivate(makeContext('POST', undefined, granted))).resolves.toBe(true);
    expect(service.assertActorAccess).toHaveBeenCalledWith(
      'order-001',
      actor,
      new Set(granted),
      true,
      false,
      true,
    );
  });

  it('trata las rutas de conciliación (RECONCILE) como alcance de supervisión', async () => {
    const service = { assertActorAccess: jest.fn().mockResolvedValue(undefined) };
    const reflector = {
      getAllAndOverride: jest
        .fn()
        .mockReturnValue([AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_RECONCILE]),
    } as unknown as Reflector;
    const guard = new ExecutionOrderAccessGuard(service as never, reflector);

    const granted = [AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_RECONCILE];
    await expect(guard.canActivate(makeContext('POST', undefined, granted))).resolves.toBe(true);
    expect(service.assertActorAccess).toHaveBeenCalledWith(
      'order-001',
      actor,
      new Set(granted),
      true,
      false,
      true,
    );
  });

  it('does not classify supervisor reads as technical execution', async () => {
    const service = { assertActorAccess: jest.fn().mockResolvedValue(undefined) };
    const reflector = {
      getAllAndOverride: jest
        .fn()
        .mockReturnValue([AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ]),
    } as unknown as Reflector;
    const guard = new ExecutionOrderAccessGuard(service as never, reflector);

    const granted = [AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ];
    await expect(guard.canActivate(makeContext('GET', undefined, granted))).resolves.toBe(true);
    expect(service.assertActorAccess).toHaveBeenCalledWith(
      'order-001',
      actor,
      new Set(granted),
      false,
      false,
      false,
    );
  });

  it('sin permisos efectivos en el request (sede o ruta sin @Permissions) el servicio recibe undefined y responde 404', async () => {
    const service = { assertActorAccess: jest.fn().mockResolvedValue(undefined) };
    const reflector = {
      getAllAndOverride: jest
        .fn()
        .mockReturnValue([AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ]),
    } as unknown as Reflector;
    const guard = new ExecutionOrderAccessGuard(service as never, reflector);
    const context = {
      getHandler: jest.fn(),
      getClass: jest.fn(),
      switchToHttp: () => ({
        getRequest: () => ({ method: 'GET', params: { id: 'order-001' }, user: actor }),
      }),
    } as unknown as ExecutionContext;
    await guard.canActivate(context);
    expect(service.assertActorAccess).toHaveBeenCalledWith(
      'order-001',
      actor,
      undefined,
      false,
      false,
      false,
    );
  });

  it('revalidates redrive against the resource instead of returning true automatically', async () => {
    const service = {
      assertActorCanRedrive: jest.fn().mockResolvedValue(undefined),
    };
    const reflector = {
      getAllAndOverride: jest
        .fn()
        .mockReturnValue([AccessPermissionKey.OPERATIONS_EXECUTION_EVENTS_REDRIVE]),
    } as unknown as Reflector;
    const guard = new ExecutionOrderAccessGuard(service as never, reflector);
    const context = {
      getHandler: jest.fn(),
      getClass: jest.fn(),
      switchToHttp: () => ({
        getRequest: () => ({
          method: 'POST',
          params: { eventId: 'event-001' },
          user: actor,
        }),
      }),
    } as unknown as ExecutionContext;

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(service.assertActorCanRedrive).toHaveBeenCalledWith('event-001', actor);
  });

  it('deniega sin actor sin consultar el servicio', async () => {
    const service = { assertActorAccess: jest.fn() };
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue(undefined),
    } as unknown as Reflector;
    const guard = new ExecutionOrderAccessGuard(service as never, reflector);
    const context = {
      getHandler: jest.fn(),
      getClass: jest.fn(),
      switchToHttp: () => ({
        getRequest: () => ({ method: 'GET', params: { id: 'order-001' } }),
      }),
    } as unknown as ExecutionContext;

    await expect(guard.canActivate(context)).resolves.toBe(false);
    expect(service.assertActorAccess).not.toHaveBeenCalled();
  });

  it('deniega con 403 rutas sin id ni eventId sin metadata tenant-scoped', async () => {
    const service = { assertActorAccess: jest.fn(), assertActorCanRedrive: jest.fn() };
    const reflector = {
      getAllAndOverride: jest.fn().mockImplementation((key: string) => {
        if (key === EXECUTION_ORDER_TENANT_SCOPED_KEY) return undefined;
        return [AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ];
      }),
    } as unknown as Reflector;
    const guard = new ExecutionOrderAccessGuard(service as never, reflector);

    await expect(guard.canActivate(makeContext('GET', {}))).rejects.toThrow(ForbiddenException);
    expect(service.assertActorAccess).not.toHaveBeenCalled();
    expect(service.assertActorCanRedrive).not.toHaveBeenCalled();
  });

  it('permite rutas sin recurso marcadas con metadata tenant-scoped', async () => {
    const service = { assertActorAccess: jest.fn(), assertActorCanRedrive: jest.fn() };
    const reflector = {
      getAllAndOverride: jest.fn().mockImplementation((key: string) => {
        if (key === EXECUTION_ORDER_TENANT_SCOPED_KEY) return true;
        return [AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ];
      }),
    } as unknown as Reflector;
    const guard = new ExecutionOrderAccessGuard(service as never, reflector);

    await expect(guard.canActivate(makeContext('GET', {}))).resolves.toBe(true);
    expect(reflector.getAllAndOverride).toHaveBeenCalledWith(
      EXECUTION_ORDER_TENANT_SCOPED_KEY,
      expect.anything(),
    );
    expect(service.assertActorAccess).not.toHaveBeenCalled();
    expect(service.assertActorCanRedrive).not.toHaveBeenCalled();
  });

  it('no lanza errores internos al resolver metadata ausente en rutas sin recurso', async () => {
    const service = { assertActorAccess: jest.fn(), assertActorCanRedrive: jest.fn() };
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue(undefined),
    } as unknown as Reflector;
    const guard = new ExecutionOrderAccessGuard(service as never, reflector);

    // La metadata ausente debe traducirse en ForbiddenException controlada,
    // nunca en un TypeError ni otra excepción no mapeada.
    await expect(guard.canActivate(makeContext('GET', {}))).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });
});

describe('isFieldExecutor (D-3, SR4-04)', () => {
  const K = AccessPermissionKey;
  const has = (...keys: AccessPermissionKey[]) => isFieldExecutor(new Set<string>(keys));

  it('es técnico de campo con execute y read_assigned', () => {
    expect(
      has(K.OPERATIONS_EXECUTION_ORDERS_EXECUTE, K.OPERATIONS_EXECUTION_ORDERS_READ_ASSIGNED),
    ).toBe(true);
  });

  it('no lo es sin read_assigned, solo con execute', () => {
    expect(has(K.OPERATIONS_EXECUTION_ORDERS_EXECUTE)).toBe(false);
  });

  it('no lo es con read («todas»), aunque tenga execute y read_assigned', () => {
    expect(
      has(
        K.OPERATIONS_EXECUTION_ORDERS_EXECUTE,
        K.OPERATIONS_EXECUTION_ORDERS_READ_ASSIGNED,
        K.OPERATIONS_EXECUTION_ORDERS_READ,
      ),
    ).toBe(false);
  });

  it('no lo es con supervise, aunque tenga execute y read_assigned', () => {
    expect(
      has(
        K.OPERATIONS_EXECUTION_ORDERS_EXECUTE,
        K.OPERATIONS_EXECUTION_ORDERS_READ_ASSIGNED,
        K.OPERATIONS_EXECUTION_ORDERS_SUPERVISE,
      ),
    ).toBe(false);
  });
});

describe('restrictsTaskTargets (cascada de cierre)', () => {
  const K = AccessPermissionKey;
  it('limita los destinos solo con transition_assigned sin transition, y sin permisos', () => {
    expect(restrictsTaskTargets(undefined)).toBe(true);
    expect(restrictsTaskTargets(new Set<string>([K.OPERATIONS_TASKS_TRANSITION_ASSIGNED]))).toBe(
      true,
    );
    expect(
      restrictsTaskTargets(
        new Set<string>([K.OPERATIONS_TASKS_TRANSITION_ASSIGNED, K.OPERATIONS_TASKS_TRANSITION]),
      ),
    ).toBe(false);
    expect(restrictsTaskTargets(new Set<string>())).toBe(false);
  });
});
