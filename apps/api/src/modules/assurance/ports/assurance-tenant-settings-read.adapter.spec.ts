import { AssuranceTenantSettingsReadAdapter } from './assurance-tenant-settings-read.adapter';

function adapterWith(code: string | null) {
  const tenantService = {
    getTenantSelfSettings: jest.fn().mockResolvedValue({ pqrOperatorCode: code }),
  };
  return new AssuranceTenantSettingsReadAdapter(tenantService as never);
}

describe('AssuranceTenantSettingsReadAdapter.getPqrOperatorCode', () => {
  it('devuelve el IO configurado', async () => {
    await expect(adapterWith('0042').getPqrOperatorCode('tenant-1')).resolves.toBe('0042');
  });

  it.each([null, '', '42', '00420', '12a4'])(
    'un IO ausente o con formato inválido (%p) deja el CUN pendiente en vez de fallar',
    async (code) => {
      await expect(adapterWith(code).getPqrOperatorCode('tenant-1')).resolves.toBeNull();
    },
  );
});
