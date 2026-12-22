import type { QueryRunner } from 'typeorm';
import { WfmScheduleEventTitularReadAdapter } from './wfm-schedule-event-titular-read.adapter';

jest.mock('@iwana/db', () => ({
  ...jest.requireActual('@iwana/db'),
  TenantContext: {
    getOrThrow: jest.fn().mockReturnValue({ tenantId: 'tenant-001', schemaName: 'tenant_001' }),
  },
}));

const EVENT_A = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
const EVENT_B = '22222222-2222-4222-8222-222222222222';
const SUBSCRIBER_ID = '33333333-3333-4333-8333-333333333333';
const CONTRACT_ID = '44444444-4444-4444-8444-444444444444';
const EXPEDIENTE_ID = '55555555-5555-4555-8555-555555555555';

const row = (overrides: Record<string, unknown> = {}) => ({
  id: EVENT_A,
  subscriber_id: null,
  contract_id: null,
  expediente_id: null,
  ticket_id: null,
  removed: false,
  ...overrides,
});

describe('WfmScheduleEventTitularReadAdapter', () => {
  let query: jest.Mock;
  let qr: QueryRunner;
  let adapter: WfmScheduleEventTitularReadAdapter;

  beforeEach(() => {
    query = jest.fn().mockResolvedValue([]);
    qr = { query } as unknown as QueryRunner;
    adapter = new WfmScheduleEventTitularReadAdapter();
  });

  it('descarta ids que no son UUID y, si no queda ninguno, no consulta la base', async () => {
    const result = await adapter.findLinks(['no-es-uuid', "1'; DROP TABLE schedule_events;--"], qr);

    expect(result.size).toBe(0);
    expect(query).not.toHaveBeenCalled();
  });

  it('consulta una vez, solo ids válidos sin repetir, filtra por tenant e incluye borrados', async () => {
    await adapter.findLinks([EVENT_A, EVENT_A, EVENT_B, 'basura'], qr);

    expect(query).toHaveBeenCalledTimes(1);
    const [sql, params] = query.mock.calls[0];
    expect(sql).toContain('tenant_id = $1');
    // Los borrados se marcan, no se filtran.
    expect(sql).toContain('deleted_at IS NOT NULL AS removed');
    expect(sql).not.toMatch(/WHERE[\s\S]*deleted_at/u);
    expect(params).toEqual(['tenant-001', [EVENT_A, EVENT_B]]);
  });

  it('un evento con suscriptor, contrato y expediente publica las tres referencias y su ticket', async () => {
    query.mockResolvedValue([
      row({
        subscriber_id: SUBSCRIBER_ID,
        contract_id: CONTRACT_ID,
        expediente_id: EXPEDIENTE_ID,
        ticket_id: 'ticket-fixture-1',
      }),
    ]);

    const links = (await adapter.findLinks([EVENT_A], qr)).get(EVENT_A);

    expect(links).toEqual({
      references: [
        { type: 'SUBSCRIBER', id: SUBSCRIBER_ID },
        { type: 'CONTRACT', id: CONTRACT_ID },
        { type: 'EXPEDIENTE', id: EXPEDIENTE_ID },
      ],
      ticketId: 'ticket-fixture-1',
      removed: false,
    });
  });

  it('un evento sin enlaces aparece con referencias vacías; un ticket en blanco es ausente', async () => {
    query.mockResolvedValue([row({ ticket_id: '   ', removed: true })]);

    expect((await adapter.findLinks([EVENT_A], qr)).get(EVENT_A)).toEqual({
      references: [],
      ticketId: null,
      removed: true,
    });
  });

  it('un evento inexistente no aparece en el resultado', async () => {
    query.mockResolvedValue([row()]);

    const result = await adapter.findLinks([EVENT_A, EVENT_B], qr);

    expect([...result.keys()]).toEqual([EVENT_A]);
  });
});
