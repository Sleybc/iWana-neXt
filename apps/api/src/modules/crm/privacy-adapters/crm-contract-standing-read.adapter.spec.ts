import { EntityManager } from 'typeorm';
import { TenantContext } from '@iwana/db';
import { DocumentTypeParty } from '@iwana/shared';
import { CrmContractStandingReadAdapter } from './crm-contract-standing-read.adapter';

const tenantContext = {
  tenantId: 'tenant-test',
  schemaName: 'tenant_test',
  tenantSlug: 'tenant-test',
};

describe('CrmContractStandingReadAdapter retention clock', () => {
  it.each([new Date('2020-01-01T00:00:00Z'), '2020-01-01T00:00:00Z'])(
    'serializa el máximo terminal %s',
    async (date) => {
      const query = jest
        .fn()
        .mockResolvedValueOnce([{ id: 'subscriber-test' }])
        .mockResolvedValueOnce([
          {
            contract_ids: ['contract-test'],
            open_contract_ids: ['contract-test'],
            last_terminated_at: date,
          },
        ]);
      const result = await TenantContext.run(tenantContext, () =>
        new CrmContractStandingReadAdapter({} as never).standing('party-test', {
          manager: { query } as unknown as EntityManager,
          document: null,
        }),
      );
      expect(result).toEqual({
        contractIds: ['contract-test'],
        expedienteIds: [],
        subscriberIds: ['subscriber-test'],
        openContractIds: ['contract-test'],
        lastTerminatedAt: '2020-01-01T00:00:00.000Z',
        unreconciledContractClock: false,
      });
      expect(query).toHaveBeenCalledTimes(2);
      expect(query.mock.calls[0][0]).toContain('tenant_id = $2');
      expect(query.mock.calls[0][1]).toEqual(['party-test', 'tenant-test']);
      expect(query.mock.calls[1][0]).toContain('max(c.terminated_at)');
      expect(query.mock.calls[1][1]).toEqual([['subscriber-test'], 'tenant-test']);
      expect(query.mock.calls[1][0]).toContain('c.deleted_at IS NULL');
      expect(query.mock.calls[1][0]).toContain('WHERE s.id = ANY($1::uuid[]) AND s.tenant_id = $2');
    },
  );

  it.each([{ rows: [] }, { rows: [{ open_contract_ids: [], last_terminated_at: null }] }])(
    'no inventa una fecha sin contratos terminales',
    async ({ rows }) => {
      const query = jest
        .fn()
        .mockResolvedValueOnce([{ id: 'subscriber-test' }])
        .mockResolvedValueOnce(rows);
      expect(
        await TenantContext.run(tenantContext, () =>
          new CrmContractStandingReadAdapter({} as never).standing('party-test', {
            manager: { query } as unknown as EntityManager,
            document: null,
          }),
        ),
      ).toEqual({
        contractIds: [],
        expedienteIds: [],
        subscriberIds: ['subscriber-test'],
        openContractIds: [],
        lastTerminatedAt: null,
        unreconciledContractClock: false,
      });
    },
  );

  it('suma los expedientes del número y los suscriptores sin ficha con identidad probada', async () => {
    const query = jest.fn(async (sql: string) => {
      if (sql.includes('FROM expediente_records')) return [{ id: 'exp-a' }, { id: 'exp-b' }];
      return [];
    });
    const document = { type: DocumentTypeParty.CC, hmac: 'hmac-a' };
    const findUnlinkedSubscribers = jest.fn().mockResolvedValue([
      { id: 'sub-propio', expedienteId: 'exp-c', proven: true },
      { id: 'sub-dudoso', expedienteId: 'exp-d', proven: false },
    ]);
    const result = await TenantContext.run(tenantContext, () =>
      new CrmContractStandingReadAdapter({ findUnlinkedSubscribers }).standing(null, {
        manager: { query } as unknown as EntityManager,
        document,
      }),
    );
    expect(result.expedienteIds).toEqual(['exp-a', 'exp-b', 'exp-c']);
    expect(result.subscriberIds).toEqual(['sub-propio']);
    expect(findUnlinkedSubscribers).toHaveBeenCalledWith({ query }, document);
    expect(query).toHaveBeenCalledWith(expect.stringContaining('FROM expediente_records'), [
      'hmac-a',
      'tenant-test',
    ]);
  });

  it.each([
    [[{ reconciled: true }], true],
    [[{ reconciled: false }], false],
    [[], false],
  ])('concilia el alcance dentro de la empresa y falla cerrado (%j)', async (rows, expected) => {
    const query = jest.fn().mockResolvedValue(rows);
    const result = await TenantContext.run(tenantContext, () =>
      new CrmContractStandingReadAdapter({} as never).isErasureScopeReconciled(
        'party-test',
        ['exp-a'],
        {
          manager: { query } as unknown as EntityManager,
        },
      ),
    );
    expect(result).toBe(expected);
    expect(query.mock.calls[0][1]).toEqual([['party-test'], ['exp-a'], 'tenant-test']);
  });
});
