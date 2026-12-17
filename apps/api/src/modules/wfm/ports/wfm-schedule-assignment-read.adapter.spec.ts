import type { DataSource, QueryRunner } from 'typeorm';
import { runInTenantSchema } from '@iwana/db';
import { ScheduleEventStatus } from '@iwana/shared';
import { WfmScheduleAssignmentReadAdapter } from './wfm-schedule-assignment-read.adapter';

jest.mock('@iwana/db', () => ({
  ...jest.requireActual('@iwana/db'),
  TenantContext: {
    getOrThrow: jest.fn().mockReturnValue({ tenantId: 'tenant-001', schemaName: 'tenant_001' }),
  },
  runInTenantSchema: jest.fn(),
}));

const USER_ID = '11111111-1111-4111-8111-111111111111';
const SUBSCRIBER_ID = '22222222-2222-4222-8222-222222222222';
const EXPEDIENTE_ID = '33333333-3333-4333-8333-333333333333';

describe('WfmScheduleAssignmentReadAdapter', () => {
  const runMock = runInTenantSchema as jest.MockedFunction<typeof runInTenantSchema>;
  let query: jest.Mock;
  let adapter: WfmScheduleAssignmentReadAdapter;

  beforeEach(() => {
    query = jest.fn();
    runMock.mockReset();
    runMock.mockImplementation(async (_ds, _schema, fn) => fn({ query } as unknown as QueryRunner));
    adapter = new WfmScheduleAssignmentReadAdapter({} as DataSource);
  });

  it('hay evento activo cuando la consulta devuelve una fila', async () => {
    query.mockResolvedValue([{ '?column?': 1 }]);

    await expect(
      adapter.hasActiveEvent({
        userId: USER_ID,
        subscriberId: SUBSCRIBER_ID,
        expedienteId: EXPEDIENTE_ID,
        windowHours: 24,
      }),
    ).resolves.toBe(true);
  });

  it('no hay evento activo cuando la consulta no devuelve filas', async () => {
    query.mockResolvedValue([]);

    await expect(
      adapter.hasActiveEvent({
        userId: USER_ID,
        subscriberId: SUBSCRIBER_ID,
        expedienteId: null,
        windowHours: 24,
      }),
    ).resolves.toBe(false);
  });

  it('acota por el tenant y el schema del contexto, el usuario, los estados activos y la ventana', async () => {
    query.mockResolvedValue([]);

    await adapter.hasActiveEvent({
      userId: USER_ID,
      subscriberId: SUBSCRIBER_ID,
      expedienteId: null,
      windowHours: 6,
    });

    expect(runMock).toHaveBeenCalledWith(expect.anything(), 'tenant_001', expect.any(Function));
    const [sql, params] = query.mock.calls[0];
    expect(sql).toContain('se.tenant_id = $1');
    expect(sql).toContain('se.deleted_at IS NULL');
    expect(params).toEqual([
      'tenant-001',
      USER_ID,
      [
        ScheduleEventStatus.SCHEDULED,
        // N4: la heredada Reagendada sigue dando acceso al técnico asignado.
        ScheduleEventStatus.RESCHEDULED,
        ScheduleEventStatus.EN_ROUTE,
        ScheduleEventStatus.IN_PROGRESS,
      ],
      SUBSCRIBER_ID,
      null,
      6,
    ]);
  });
});
