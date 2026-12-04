import type { ExecutionContext } from '@nestjs/common';
import { AccessPermissionKey, UserRole } from '@iwana/shared';
import { Permissions } from '../decorators/permissions.decorator';
import { SiteScopedPermissions } from '../decorators/site-scoped-permissions.decorator';
import { categoryKeys } from './category-keys';
import { RequestTemplatePermissionsGuard } from './template-permissions-guard';

class Handlers {
  @Permissions(AccessPermissionKey.WFM_SCHEDULE_MANAGE)
  @SiteScopedPermissions({ from: 'body', key: 'organizationSiteId' })
  scoped(): void {}

  @Permissions(AccessPermissionKey.WFM_SCHEDULE_MANAGE)
  plain(): void {}
}

function run(handler: 'scoped' | 'plain', body: Record<string, unknown>) {
  const request: Record<string, unknown> = {
    user: { sub: 'usr-admin', role: UserRole.ADMIN, type: 'tenant' },
    params: {},
    query: {},
    body,
  };
  new RequestTemplatePermissionsGuard().canActivate({
    getHandler: () => Handlers.prototype[handler],
    getClass: () => Handlers,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext);
  return request;
}

/** El doble deja en el request lo mismo que el `PermissionsGuard` real (ADR-120 ola 8, H-01). */
describe('RequestTemplatePermissionsGuard', () => {
  const keys = [...categoryKeys(UserRole.ADMIN)];

  it('handler con sede y sede presente: sin `effectivePermissions`, con los de empresa aparte', () => {
    const request = run('scoped', { organizationSiteId: 'site-a' });
    expect(request['effectivePermissions']).toBeUndefined();
    expect(request['tenantEffectivePermissions']).toEqual(keys);
  });

  it('handler con sede y sin sede: ambos', () => {
    const request = run('scoped', {});
    expect(request['effectivePermissions']).toEqual(keys);
    expect(request['tenantEffectivePermissions']).toEqual(keys);
  });

  it('handler sin sede: solo `effectivePermissions`', () => {
    const request = run('plain', { organizationSiteId: 'site-a' });
    expect(request['effectivePermissions']).toEqual(keys);
    expect(request).not.toHaveProperty('tenantEffectivePermissions');
  });
});
