import type { TenantService } from '../../tenant/tenant.service';
import { WfmTenantSettingsReadAdapter } from './wfm-tenant-settings-read.adapter';

describe('WfmTenantSettingsReadAdapter', () => {
  it('devuelve solo la zona horaria de los ajustes del tenant pedido', async () => {
    const getTenantSelfSettings = jest
      .fn()
      .mockResolvedValue({ timezone: 'America/Bogota', name: 'Empresa de prueba' });
    const adapter = new WfmTenantSettingsReadAdapter({
      getTenantSelfSettings,
    } as unknown as TenantService);

    await expect(adapter.getTimezone('tenant-001')).resolves.toBe('America/Bogota');
    expect(getTenantSelfSettings).toHaveBeenCalledWith('tenant-001');
  });
});
