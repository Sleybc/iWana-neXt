import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { AccessPermissionKey } from '@iwana/shared';
import { EffectivePermissionScopePort } from '../../access-control/ports/effective-permission-scope.port';
import { NetworkAuthorizationFacade } from './network-authorization.facade';

describe('NetworkAuthorizationFacade', () => {
  const port = {
    authorizeTenantWide: jest.fn(),
    evaluateSite: jest.fn(),
    listAuthorizedSiteScope: jest.fn(),
  };
  let facade: NetworkAuthorizationFacade;

  beforeEach(() => {
    jest.clearAllMocks();
    facade = new NetworkAuthorizationFacade(port as unknown as EffectivePermissionScopePort);
  });

  it('maps an out-of-scope site to the same not-found response used for missing resources', async () => {
    port.evaluateSite.mockResolvedValue('OUT_OF_SCOPE');

    await expect(
      facade.requireSiteAction('actor-id', 'site-id', AccessPermissionKey.NETWORK_CATALOG_READ),
    ).rejects.toMatchObject({
      status: 404,
      response: {
        code: 'RESOURCE_NOT_FOUND',
        message: 'La referencia no está disponible para esta operación.',
      },
    });
  });

  it('returns a bounded forbidden response when the site is visible but the action is absent', async () => {
    port.evaluateSite.mockResolvedValue('IN_SCOPE_NO_ACTION');

    await expect(
      facade.requireSiteAction('actor-id', 'site-id', AccessPermissionKey.NETWORK_CATALOG_MANAGE),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('uses only the persisted site decision and permits the requested action when allowed', async () => {
    port.evaluateSite.mockResolvedValue('ALLOWED');

    await expect(
      facade.requireSiteAction(
        'actor-id',
        'persisted-site-id',
        AccessPermissionKey.NETWORK_CATALOG_READ,
      ),
    ).resolves.toBeUndefined();

    expect(port.evaluateSite).toHaveBeenCalledWith({
      actorId: 'actor-id',
      siteId: 'persisted-site-id',
      permissionKey: AccessPermissionKey.NETWORK_CATALOG_READ,
    });
  });

  it('requires tenant-wide permission for site-less resources and hides those outside scope', async () => {
    port.authorizeTenantWide.mockResolvedValue(false);

    await expect(
      facade.requireSiteOrTenantWideAction(
        'actor-id',
        null,
        AccessPermissionKey.NETWORK_CATALOG_MANAGE,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(port.authorizeTenantWide).toHaveBeenCalledWith({
      actorId: 'actor-id',
      permissionKey: AccessPermissionKey.NETWORK_CATALOG_MANAGE,
    });
  });

  it('uses tenant-wide authorization for metadata and returns forbidden when absent', async () => {
    port.authorizeTenantWide.mockResolvedValue(false);

    await expect(
      facade.requireTenantWideAction('actor-id', AccessPermissionKey.NETWORK_CATALOG_READ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('reports an action in any scope and propagates non-authorization errors', async () => {
    port.listAuthorizedSiteScope.mockResolvedValueOnce({ tenantWide: false, siteIds: ['s'] });
    await expect(
      facade.hasActionInAnyScope('actor-id', AccessPermissionKey.NETWORK_CATALOG_READ),
    ).resolves.toBe(true);

    port.listAuthorizedSiteScope.mockRejectedValueOnce(new ForbiddenException());
    await expect(
      facade.hasActionInAnyScope('actor-id', AccessPermissionKey.NETWORK_CATALOG_READ),
    ).resolves.toBe(false);

    port.listAuthorizedSiteScope.mockRejectedValueOnce(new Error('db down'));
    await expect(
      facade.hasActionInAnyScope('actor-id', AccessPermissionKey.NETWORK_CATALOG_READ),
    ).rejects.toThrow('db down');
  });

  it('grants a site or tenant-wide action without throwing when absent', async () => {
    port.authorizeTenantWide.mockResolvedValueOnce(true);
    await expect(
      facade.hasSiteOrTenantWideAction(
        'a',
        'site',
        AccessPermissionKey.NETWORK_PROVISIONING_CERTIFY,
      ),
    ).resolves.toBe(true);

    port.authorizeTenantWide.mockResolvedValueOnce(false);
    await expect(
      facade.hasSiteOrTenantWideAction('a', null, AccessPermissionKey.NETWORK_PROVISIONING_CERTIFY),
    ).resolves.toBe(false);
    expect(port.evaluateSite).not.toHaveBeenCalled();

    port.authorizeTenantWide.mockResolvedValueOnce(false);
    port.evaluateSite.mockResolvedValueOnce('ALLOWED');
    await expect(
      facade.hasSiteOrTenantWideAction(
        'a',
        'site',
        AccessPermissionKey.NETWORK_PROVISIONING_CERTIFY,
      ),
    ).resolves.toBe(true);

    port.authorizeTenantWide.mockResolvedValueOnce(false);
    port.evaluateSite.mockResolvedValueOnce('IN_SCOPE_NO_ACTION');
    await expect(
      facade.hasSiteOrTenantWideAction(
        'a',
        'site',
        AccessPermissionKey.NETWORK_PROVISIONING_CERTIFY,
      ),
    ).resolves.toBe(false);
  });

  it('resolves order context access from the reservation site and the company execution key', async () => {
    port.authorizeTenantWide.mockImplementation(
      ({ permissionKey }: { permissionKey: AccessPermissionKey }) =>
        Promise.resolve(permissionKey === AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ),
    );
    port.evaluateSite.mockResolvedValue('OUT_OF_SCOPE');

    await expect(facade.orderContextAccess('a', 'site')).resolves.toEqual({
      provisioningRead: false,
      executionRead: true,
    });
    expect(port.evaluateSite).toHaveBeenCalledWith({
      actorId: 'a',
      siteId: 'site',
      permissionKey: AccessPermissionKey.NETWORK_PROVISIONING_READ,
    });
  });
  it.each([
    [AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ, true],
    [AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ_ASSIGNED, true],
    [AccessPermissionKey.NETWORK_PROVISIONING_READ, false],
  ])('SR4-03: con solo %s la lectura de órdenes es %s', async (granted, executionRead) => {
    port.authorizeTenantWide.mockImplementation(
      ({ permissionKey }: { permissionKey: AccessPermissionKey }) =>
        Promise.resolve(permissionKey === granted),
    );
    port.evaluateSite.mockResolvedValue('OUT_OF_SCOPE');

    const access = await facade.orderContextAccess('a', 'site');
    expect(access.executionRead).toBe(executionRead);
  });
});
