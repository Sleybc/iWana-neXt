import { AccessPermissionKey } from '@iwana/shared';
import { PermissionInSiteReadAdapter } from './permission-in-site-read.adapter';

describe('PermissionInSiteReadAdapter', () => {
  const input = {
    tenantId: 't',
    userId: 'u',
    siteId: 's',
    permission: AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_SUPERVISE,
  };

  it('consulta parametrizada: usuario activo, perfil de empresa o de la sede, y la clave', async () => {
    const query = jest.fn().mockResolvedValue([{ found: 1 }]);

    await expect(
      new PermissionInSiteReadAdapter().holdsInSite({ query } as never, input),
    ).resolves.toBe(true);

    const [text, params] = query.mock.calls[0] as [string, unknown[]];
    expect(text).toContain('profile.scope_site_id IS NULL OR profile.scope_site_id = $5');
    expect(params[0]).toBe('t');
    expect(params[1]).toBe('u');
    expect(params[2]).toBe('ACTIVE');
    expect(params[4]).toBe('s');
    expect(params[5]).toBe('operations.execution_orders.supervise');
  });

  it('sin filas niega', async () => {
    const query = jest.fn().mockResolvedValue([]);
    await expect(
      new PermissionInSiteReadAdapter().holdsInSite({ query } as never, input),
    ).resolves.toBe(false);
  });
});
