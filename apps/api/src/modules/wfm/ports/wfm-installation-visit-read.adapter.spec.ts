import type { DataSource, QueryRunner } from 'typeorm';
import { runInTenantSchema } from '@iwana/db';
import { ScheduleEventStatus, WfmWorkType } from '@iwana/shared';
import { WfmInstallationVisitReadAdapter } from './wfm-installation-visit-read.adapter';

jest.mock('@iwana/db', () => ({
  ...jest.requireActual('@iwana/db'),
  TenantContext: {
    getOrThrow: jest.fn().mockReturnValue({ tenantId: 'tenant-001', schemaName: 'tenant_001' }),
  },
  runInTenantSchema: jest.fn(),
}));

const EXPEDIENTE_ID = '33333333-3333-4333-8333-333333333333';

describe('WfmInstallationVisitReadAdapter', () => {
  const runMock = runInTenantSchema as jest.MockedFunction<typeof runInTenantSchema>;
  const query = jest.fn();
  const orders = { hasOpenInstallationOrderForExpediente: jest.fn() };
  const adapter = new WfmInstallationVisitReadAdapter({} as DataSource, orders);

  beforeEach(() => {
    runMock.mockReset();
    runMock.mockImplementation(async (_ds, _schema, fn) => fn({ query } as unknown as QueryRunner));
    query.mockReset().mockResolvedValue([]);
    orders.hasOpenInstallationOrderForExpediente.mockReset().mockResolvedValue(false);
  });

  it('ACTIVE con un evento de agenda de instalación vigente de la oportunidad', async () => {
    query.mockResolvedValue([{ '?column?': 1 }]);

    await expect(adapter.getInstallationVisitState(EXPEDIENTE_ID)).resolves.toEqual({
      state: 'ACTIVE',
    });

    expect(runMock).toHaveBeenCalledWith(expect.anything(), 'tenant_001', expect.any(Function));
    const [sql, params] = query.mock.calls[0];
    expect(sql).toContain('se.tenant_id = $1');
    expect(sql).toContain('se.deleted_at IS NULL');
    // DRAFT y EXPIRED quedan fuera: no son una visita vigente.
    expect(params).toEqual([
      'tenant-001',
      EXPEDIENTE_ID,
      WfmWorkType.INSTALLATION,
      [
        ScheduleEventStatus.SCHEDULED,
        ScheduleEventStatus.RESCHEDULED,
        ScheduleEventStatus.EN_ROUTE,
        ScheduleEventStatus.IN_PROGRESS,
      ],
    ]);
  });

  it('ACTIVE sin evento cuando MOD11 informa una OT de instalación abierta (ADR-091 D5)', async () => {
    orders.hasOpenInstallationOrderForExpediente.mockResolvedValue(true);

    await expect(adapter.getInstallationVisitState(EXPEDIENTE_ID)).resolves.toEqual({
      state: 'ACTIVE',
    });
    expect(orders.hasOpenInstallationOrderForExpediente).toHaveBeenCalledWith(EXPEDIENTE_ID);
  });

  it('NONE sin evento vigente ni OT abierta', async () => {
    await expect(adapter.getInstallationVisitState(EXPEDIENTE_ID)).resolves.toEqual({
      state: 'NONE',
    });
  });
});
