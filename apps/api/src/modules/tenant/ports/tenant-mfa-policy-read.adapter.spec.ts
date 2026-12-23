import type { Repository } from 'typeorm';
import type { Tenant } from '@iwana/db';
import { TenantMfaPolicyReadAdapter } from './tenant-mfa-policy-read.adapter';

describe('TenantMfaPolicyReadAdapter', () => {
  const adapterFor = (tenant: Partial<Tenant> | null) =>
    new TenantMfaPolicyReadAdapter({
      findOne: jest.fn().mockResolvedValue(tenant),
    } as unknown as Repository<Tenant>);

  it.each([
    [{ features: { mfa_required_all: true } }, true],
    [{ features: { mfa_required_all: false } }, false],
    [{ features: { mfa_required_all: 'true' } }, true],
    [{ features: { mfa_required_all: 'false' } }, true],
    [{ features: { mfa_required_all: 1 } }, true],
    [{ features: { mfa_required_all: null } }, true],
    [{ features: { mfa_required_all: {} } }, true],
    [{ features: 'mfa_required_all' }, true],
    [{ features: [] }, true],
    [{ features: null }, true],
    [{ features: {} }, false],
    [{}, false],
    [undefined, false],
  ])('settings %j → %s', async (settings, expected) => {
    await expect(
      adapterFor({ settings } as Partial<Tenant>).isMfaRequiredForAll('t'),
    ).resolves.toBe(expected);
  });

  it('propaga el error de lectura del repositorio', async () => {
    const adapter = new TenantMfaPolicyReadAdapter({
      findOne: jest.fn().mockRejectedValue(new Error('lectura fallida')),
    } as unknown as Repository<Tenant>);

    await expect(adapter.isMfaRequiredForAll('t')).rejects.toThrow('lectura fallida');
  });

  it('sin empresa exige MFA (cierre por defecto)', async () => {
    await expect(adapterFor(null).isMfaRequiredForAll('t')).resolves.toBe(true);
  });
});
