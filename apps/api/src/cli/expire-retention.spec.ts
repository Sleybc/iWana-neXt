import { parseExpireRetentionArgs } from './expire-retention';

const TENANT = '11111111-1111-4111-8111-111111111111';

describe('parseExpireRetentionArgs (H-EXP B2, CLI privacy:expire-retention)', () => {
  it('usa dry-run por defecto con solo --tenant', () => {
    expect(parseExpireRetentionArgs(['--tenant', TENANT])).toEqual({
      tenant: TENANT,
      mode: 'dry-run',
      help: false,
    });
  });

  it('acepta --verify-only', () => {
    expect(parseExpireRetentionArgs(['--tenant', TENANT, '--verify-only']).mode).toBe(
      'verify-only',
    );
  });

  it.each([
    ['solo', []],
    ['junto con --verify-only', ['--verify-only']],
  ])('rechaza --apply %s', (_case, others) => {
    expect(() => parseExpireRetentionArgs(['--tenant', TENANT, ...others, '--apply'])).toThrow(
      '--apply se retiró: ningún proceso anonimiza por lote; decide una persona.',
    );
  });

  it('exige --tenant salvo con --help', () => {
    expect(() => parseExpireRetentionArgs([])).toThrow(/tenant/i);
    expect(parseExpireRetentionArgs(['--help']).help).toBe(true);
  });
});
