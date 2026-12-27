import {
  RETENTION_MAX_YEARS,
  retentionPolicySchema,
  updateRetentionPolicySchema,
} from './retention';

const policy = {
  category: 'LOGS_IP_CONEXION',
  years: 0,
  startEvent: 'PENDIENTE_DICTAMEN_JURIDICO',
  legalBasis: 'ADR-094 D7',
  isLegalMinimum: false,
};

describe('plazos de conservación', () => {
  it('la lectura acepta 0 (sin plazo definido) y rechaza negativos', () => {
    expect(retentionPolicySchema.safeParse(policy).success).toBe(true);
    expect(retentionPolicySchema.safeParse({ ...policy, years: -1 }).success).toBe(false);
  });

  it.each([
    [0, false],
    [1, true],
    [RETENTION_MAX_YEARS, true],
    [RETENTION_MAX_YEARS + 1, false],
    [5000, false],
  ])('el cambio a %i años es válido: %s', (years, valid) => {
    expect(updateRetentionPolicySchema.safeParse({ category: 'X', years }).success).toBe(valid);
  });
});
