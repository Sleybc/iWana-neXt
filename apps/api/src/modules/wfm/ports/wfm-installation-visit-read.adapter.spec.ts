import type { DataSource, QueryRunner } from 'typeorm';
import { runInTenantSchema } from '@iwana/db';
import { ExecutionOrderStatus, ScheduleEventStatus, WfmWorkType } from '@iwana/shared';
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
  const orders = {
    hasOpenInstallationOrderForExpediente: jest.fn(),
    findLatestInstallationOrderForExpediente: jest.fn(),
  };
  const adapter = new WfmInstallationVisitReadAdapter({} as DataSource, orders);

  beforeEach(() => {
    runMock.mockReset();
    runMock.mockImplementation(async (_ds, _schema, fn) => fn({ query } as unknown as QueryRunner));
    query.mockReset().mockResolvedValue([]);
    orders.hasOpenInstallationOrderForExpediente.mockReset().mockResolvedValue(false);
    orders.findLatestInstallationOrderForExpediente.mockReset().mockResolvedValue(null);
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

  describe('getInstallationVisitProgress', () => {
    it('con una visita vigente no informa el desenlace de una anterior', async () => {
      orders.hasOpenInstallationOrderForExpediente.mockResolvedValue(true);

      await expect(adapter.getInstallationVisitProgress(EXPEDIENTE_ID)).resolves.toEqual({
        state: 'ACTIVE',
        lastOutcome: null,
      });
      expect(orders.findLatestInstallationOrderForExpediente).not.toHaveBeenCalled();
    });

    it('sin ninguna OT de instalación no hay desenlace', async () => {
      await expect(adapter.getInstallationVisitProgress(EXPEDIENTE_ID)).resolves.toEqual({
        state: 'NONE',
        lastOutcome: null,
      });
    });

    it.each([
      [ExecutionOrderStatus.COMPLETED, 'EXECUTED'],
      [ExecutionOrderStatus.COMPLETED_WITH_OBSERVATIONS, 'EXECUTED'],
      [ExecutionOrderStatus.NOT_EXECUTED, 'NOT_PERFORMED'],
      [ExecutionOrderStatus.CANCELLED, 'CANCELLED'],
    ])(
      'una OT %s termina como %s, sin causa si el catálogo no la tiene',
      async (status, result) => {
        orders.findLatestInstallationOrderForExpediente.mockResolvedValue({
          id: 'ot-1',
          status,
          nonRealizationCauseId: null,
        });

        await expect(adapter.getInstallationVisitProgress(EXPEDIENTE_ID)).resolves.toEqual({
          state: 'NONE',
          lastOutcome: { result, causeCode: null, causeLabel: null },
        });
      },
    );

    it('toma la causa del catálogo del evento retirado, con la revisada por delante', async () => {
      orders.findLatestInstallationOrderForExpediente.mockResolvedValue({
        id: 'ot-1',
        status: ExecutionOrderStatus.CANCELLED,
        nonRealizationCauseId: 'causa-de-cierre',
      });
      query
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ code: 'CUSTOMER_ABSENT', label: 'Cliente ausente' }]);

      await expect(adapter.getInstallationVisitProgress(EXPEDIENTE_ID)).resolves.toEqual({
        state: 'NONE',
        lastOutcome: {
          result: 'CANCELLED',
          causeCode: 'CUSTOMER_ABSENT',
          causeLabel: 'Cliente ausente',
        },
      });

      const [sql, params] = query.mock.calls[1];
      expect(sql).toContain('COALESCE(se.reviewed_cause_id, se.non_realization_cause_id)');
      expect(sql).not.toContain('deleted_at');
      expect(sql).not.toMatch(/failure_reason|cancellation_reason|close_notes|reason_code/u);
      expect(params).toEqual(['tenant-001', 'ot-1', 'causa-de-cierre']);
    });
  });
});
