import { ConfigService } from '@nestjs/config';
import type { ImportedContractInput } from '../../migration/ports/migration-import.ports';
import { CrmMigrationImportAdapter } from './crm-migration-import.adapter';

/** B-3: el contrato importado hereda el segmento del titular, no el derivado del lote. */
const config = new ConfigService({
  PII_ENCRYPTION_KEY: '9a'.repeat(32),
  MFA_ENCRYPTION_KEY: '8b'.repeat(32),
  PII_HASH_KEY: '7c'.repeat(32),
  NODE_ENV: 'test',
});
const planId = '22222222-2222-4222-8222-222222222222';
const input: ImportedContractInput = {
  externalId: 'uisp:service:1',
  subscriberId: '11111111-1111-4111-8111-111111111111',
  planId,
  billingCycleDay: null,
  status: 'ACTIVE',
  startDate: '2026-01-01',
  endDate: null,
  individualPrice: null,
  stratum: 3,
  personType: 'NATURAL',
  alias: null,
  installationAddress: null,
};

function setup(holderSegment: string | null | undefined) {
  const calls: Array<{ sql: string; params: unknown[] }> = [];
  const query = jest.fn(async (sql: string, params: unknown[] = []) => {
    calls.push({ sql, params });
    if (sql.includes('FROM subscribers'))
      return holderSegment === undefined ? [] : [{ segment: holderSegment }];
    return [{ id: 'contract-1' }];
  });
  const createSnapshot = jest.fn().mockResolvedValue({
    monthlyPrice: 50000,
    installationFee: 0,
    snapshotAt: new Date('2026-01-01T00:00:00Z'),
  });
  const adapter = new CrmMigrationImportAdapter(
    config,
    {} as never,
    { createSnapshot } as never,
    { activeMarks: async () => ({}) } as never,
    { partyIdsWithRequestNotIn: async () => [] } as never,
  );
  const ctx = {
    manager: { query },
    tenantId: 'tenant-1',
    schemaName: 'tenant_x',
    batchId: 'batch-1',
    actorId: 'actor-1',
  } as never;
  return { adapter, calls, ctx, createSnapshot };
}

describe('CrmMigrationImportAdapter.createContract — segmento del titular (B-3)', () => {
  it('un titular existente PYME hace que el contrato natural herede PYME en la tarifa y el INSERT', async () => {
    const { adapter, calls, ctx, createSnapshot } = setup('PYME');
    await adapter.createContract(ctx, input);
    expect(createSnapshot.mock.calls[0]![3]).toBe('PYME');
    const insert = calls.find((call) => call.sql.includes('INSERT INTO contracts'))!;
    expect(insert.params[9]).toBe('PYME');
  });

  it('lee el titular con FOR SHARE y filtrado por tenant', async () => {
    const { adapter, calls, ctx } = setup('PYME');
    await adapter.createContract(ctx, input);
    const read = calls.find((call) => call.sql.includes('FROM subscribers'))!;
    expect(read.sql).toContain('FOR SHARE');
    expect(read.params).toEqual([input.subscriberId, 'tenant-1']);
  });

  it.each([
    ['titular inexistente', undefined],
    ['titular sin segmento', null],
  ])('%s: rechaza sin derivar del tipo de persona ni insertar', async (_name, segment) => {
    const { adapter, calls, ctx, createSnapshot } = setup(segment);
    const result = await adapter.createContract(ctx, { ...input, personType: 'JURIDICA' });
    expect(result).toEqual({ rejected: 'DEPENDE_DE_TITULAR_RECHAZADO' });
    expect(createSnapshot).not.toHaveBeenCalled();
    expect(calls.some((call) => call.sql.includes('INSERT INTO contracts'))).toBe(false);
  });
});

describe('CrmMigrationImportAdapter.createContract — marca de instalación exenta (N-1)', () => {
  const copyOf = async (status: ImportedContractInput['status']) => {
    const { adapter, calls, ctx } = setup('RESIDENTIAL');
    await adapter.createContract(ctx, { ...input, status });
    const insert = calls.find((call) => call.sql.includes('INSERT INTO contracts'))!;
    return JSON.parse(insert.params[3] as string) as Record<string, unknown>;
  };

  it.each(['ACTIVE', 'SUSPENDED', 'TERMINATED'] as const)(
    'un servicio %s ya instalado queda marcado de UISP',
    async (status) => {
      expect(await copyOf(status)).toMatchObject({ importedFrom: 'UISP' });
    },
  );

  it('un servicio en borrador no se marca: cobra la instalación de su copia', async () => {
    expect(await copyOf('DRAFT')).not.toHaveProperty('importedFrom');
  });
});
