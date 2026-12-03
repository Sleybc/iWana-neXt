import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AccessPermissionKey } from '@iwana/shared';
import { PERMISSIONS_KEY } from '../../access-control/decorators/permissions.decorator';
import type { NetworkAuthorizationFacade } from './network-authorization.facade';
import {
  SERVICE_AUTHORIZED_PERMISSIONS_KEY,
  ServiceAuthorizedPermissions,
  ServiceAuthorizedPermissionsGuard,
  type ServiceAuthorizedPermissionsInput,
} from './service-authorized-permissions.decorator';

const READ = AccessPermissionKey.NETWORK_PROVISIONING_READ;
const EXEC = AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ;

class Target {
  @ServiceAuthorizedPermissions({ keys: [READ, EXEC], mode: 'anyOf', reason: 'prueba' })
  anyOf(): void {}

  @ServiceAuthorizedPermissions({ keys: [READ, EXEC], mode: 'allOf', reason: 'prueba' })
  allOf(): void {}

  unmarked(): void {}
}

function contextFor(
  handler: keyof Target,
  user: Record<string, unknown> | undefined,
): ExecutionContext {
  return {
    getHandler: () => Target.prototype[handler],
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as unknown as ExecutionContext;
}

describe('ServiceAuthorizedPermissions', () => {
  const facade = {
    hasActionInAnyScope: jest.fn<Promise<boolean>, [string, AccessPermissionKey]>(),
  };
  const guard = new ServiceAuthorizedPermissionsGuard(
    new Reflector(),
    facade as unknown as NetworkAuthorizationFacade,
  );
  const tenantUser = { sub: 'actor-id', type: 'tenant' };

  beforeEach(() => facade.hasActionInAnyScope.mockReset());

  it('declares the keys for the snapshot and OpenAPI along with the marker', () => {
    const reflector = new Reflector();
    expect(reflector.get(PERMISSIONS_KEY, Target.prototype.anyOf)).toEqual([READ, EXEC]);
    expect(
      reflector.get<ServiceAuthorizedPermissionsInput>(
        SERVICE_AUTHORIZED_PERMISSIONS_KEY,
        Target.prototype.anyOf,
      ).mode,
    ).toBe('anyOf');
  });

  it('anyOf admits with one key in any scope', async () => {
    facade.hasActionInAnyScope.mockImplementation((_a, key) => Promise.resolve(key === EXEC));
    await expect(guard.canActivate(contextFor('anyOf', tenantUser))).resolves.toBe(true);
  });

  it('anyOf denies with no key', async () => {
    facade.hasActionInAnyScope.mockResolvedValue(false);
    await expect(guard.canActivate(contextFor('anyOf', tenantUser))).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('allOf denies when one key is missing and admits with all', async () => {
    facade.hasActionInAnyScope.mockImplementation((_a, key) => Promise.resolve(key === READ));
    await expect(guard.canActivate(contextFor('allOf', tenantUser))).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    facade.hasActionInAnyScope.mockResolvedValue(true);
    await expect(guard.canActivate(contextFor('allOf', tenantUser))).resolves.toBe(true);
  });

  it('denies an unmarked handler, a platform user and a missing user without asking the facade', async () => {
    await expect(guard.canActivate(contextFor('unmarked', tenantUser))).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(
      guard.canActivate(contextFor('anyOf', { sub: 'p', type: 'platform' })),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(guard.canActivate(contextFor('anyOf', undefined))).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(facade.hasActionInAnyScope).not.toHaveBeenCalled();
  });
});
