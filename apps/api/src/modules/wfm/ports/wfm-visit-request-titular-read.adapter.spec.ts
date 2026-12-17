import type { QueryRunner } from 'typeorm';
import { WorkOrderSourceContext } from '@iwana/shared';
import { WfmVisitRequestTitularReadAdapter } from './wfm-visit-request-titular-read.adapter';

jest.mock('@iwana/db', () => ({
  ...jest.requireActual('@iwana/db'),
  TenantContext: {
    getOrThrow: jest.fn().mockReturnValue({ tenantId: 'tenant-001', schemaName: 'tenant_001' }),
  },
}));

const VISIT_A = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
const VISIT_B = '22222222-2222-4222-8222-222222222222';
const SUBSCRIBER_ID = '33333333-3333-4333-8333-333333333333';
const CONTRACT_ID = '44444444-4444-4444-8444-444444444444';
const EXPEDIENTE_ID = '55555555-5555-4555-8555-555555555555';

const row = (overrides: Record<string, unknown> = {}) => ({
  id: VISIT_A,
  subscriber_id: null,
  contract_id: null,
  expediente_id: null,
  ticket_id: null,
  origin_context: WorkOrderSourceContext.MANUAL,
  origin_ref: null,
  ...overrides,
});

describe('WfmVisitRequestTitularReadAdapter', () => {
  let query: jest.Mock;
  let qr: QueryRunner;
  let adapter: WfmVisitRequestTitularReadAdapter;

  beforeEach(() => {
    query = jest.fn().mockResolvedValue([]);
    qr = { query } as unknown as QueryRunner;
    adapter = new WfmVisitRequestTitularReadAdapter();
  });

  it('descarta ids que no son UUID y, si no queda ninguno, no consulta la base', async () => {
    const result = await adapter.findLinks(['no-es-uuid', "1'; DROP TABLE visit_requests;--"], qr);

    expect(result.size).toBe(0);
    expect(query).not.toHaveBeenCalled();
  });

  it('consulta solo ids válidos, sin repetir, y filtra por el tenant del contexto', async () => {
    await adapter.findLinks([VISIT_A, VISIT_A, VISIT_B, 'basura'], qr);

    expect(query).toHaveBeenCalledTimes(1);
    const [sql, params] = query.mock.calls[0];
    expect(sql).toContain('tenant_id = $1');
    expect(params[0]).toBe('tenant-001');
    expect(params[1]).toEqual([VISIT_A, VISIT_B]);
  });

  it('una visita con suscriptor, contrato y expediente publica las tres referencias', async () => {
    query.mockResolvedValue([
      row({
        subscriber_id: SUBSCRIBER_ID,
        contract_id: CONTRACT_ID,
        expediente_id: EXPEDIENTE_ID,
        ticket_id: 'ticket-fixture-1',
      }),
    ]);

    const links = (await adapter.findLinks([VISIT_A], qr)).get(VISIT_A);

    expect(links?.references).toEqual([
      { type: 'SUBSCRIBER', id: SUBSCRIBER_ID },
      { type: 'CONTRACT', id: CONTRACT_ID },
      { type: 'EXPEDIENTE', id: EXPEDIENTE_ID },
    ]);
    expect(links?.ticketId).toBe('ticket-fixture-1');
  });

  it('en origen CRM sin expediente propio, la referencia de origen UUID es el expediente', async () => {
    query.mockResolvedValue([
      row({ origin_context: WorkOrderSourceContext.CRM, origin_ref: EXPEDIENTE_ID }),
    ]);

    const links = (await adapter.findLinks([VISIT_A], qr)).get(VISIT_A);

    expect(links?.references).toEqual([{ type: 'EXPEDIENTE', id: EXPEDIENTE_ID }]);
    expect(links).toMatchObject({ originContext: 'CRM', originRef: EXPEDIENTE_ID });
  });

  it('enlaza el expediente de origen escrito en mayúsculas o con espacios', async () => {
    query.mockResolvedValue([
      row({
        origin_context: WorkOrderSourceContext.CRM,
        origin_ref: `  ${VISIT_A.toUpperCase()} `,
      }),
    ]);

    const links = (await adapter.findLinks([VISIT_A], qr)).get(VISIT_A);

    expect(links?.references).toEqual([{ type: 'EXPEDIENTE', id: VISIT_A }]);
  });

  it('enlaza el expediente de origen si falta expediente_id, aunque la visita tenga otros vínculos', async () => {
    query.mockResolvedValue([
      row({
        subscriber_id: SUBSCRIBER_ID,
        contract_id: CONTRACT_ID,
        ticket_id: 'ticket-fixture-1',
        origin_context: WorkOrderSourceContext.CRM,
        origin_ref: EXPEDIENTE_ID,
      }),
    ]);

    const links = (await adapter.findLinks([VISIT_A], qr)).get(VISIT_A);

    expect(links?.references).toEqual([
      { type: 'SUBSCRIBER', id: SUBSCRIBER_ID },
      { type: 'CONTRACT', id: CONTRACT_ID },
      { type: 'EXPEDIENTE', id: EXPEDIENTE_ID },
    ]);
  });

  it('en origen CRM con una referencia que no es UUID no inventa un expediente', async () => {
    query.mockResolvedValue([
      row({ origin_context: WorkOrderSourceContext.CRM, origin_ref: 'texto-libre' }),
    ]);

    const links = (await adapter.findLinks([VISIT_A], qr)).get(VISIT_A);

    expect(links?.references).toEqual([]);
  });

  it('un origen distinto de CRM no convierte la referencia de origen en expediente', async () => {
    query.mockResolvedValue([
      row({ origin_context: WorkOrderSourceContext.ASSURANCE, origin_ref: EXPEDIENTE_ID }),
    ]);

    const links = (await adapter.findLinks([VISIT_A], qr)).get(VISIT_A);

    expect(links?.references).toEqual([]);
  });

  it('en origen Mesa de ayuda el ticket sale de la referencia de origen si la visita no lo guarda', async () => {
    query.mockResolvedValue([
      row({ origin_context: WorkOrderSourceContext.ASSURANCE, origin_ref: 'ticket-fixture-9' }),
    ]);

    const links = (await adapter.findLinks([VISIT_A], qr)).get(VISIT_A);

    expect(links?.ticketId).toBe('ticket-fixture-9');
  });

  it.each(['', '   '])('un ticket en blanco («%s») cuenta como ausente', async (ticketId) => {
    query.mockResolvedValue([
      row({
        ticket_id: ticketId,
        origin_context: WorkOrderSourceContext.ASSURANCE,
        origin_ref: VISIT_B,
      }),
    ]);

    const links = (await adapter.findLinks([VISIT_A], qr)).get(VISIT_A);

    expect(links?.ticketId).toBe(VISIT_B);
  });

  it('enlaza el ticket de origen escrito en mayúsculas y con espacios', async () => {
    query.mockResolvedValue([
      row({
        origin_context: WorkOrderSourceContext.ASSURANCE,
        origin_ref: `  ${VISIT_A.toUpperCase()} `,
      }),
    ]);

    const links = (await adapter.findLinks([VISIT_A], qr)).get(VISIT_A);

    expect(links?.ticketId).toBe(VISIT_A);
  });

  it('el ticket propio de la visita prevalece sobre la referencia de origen', async () => {
    query.mockResolvedValue([
      row({
        ticket_id: 'ticket-propio',
        origin_context: WorkOrderSourceContext.ASSURANCE,
        origin_ref: 'ticket-de-origen',
      }),
    ]);

    const links = (await adapter.findLinks([VISIT_A], qr)).get(VISIT_A);

    expect(links?.ticketId).toBe('ticket-propio');
  });

  it('una visita sin ticket ni origen de Mesa de ayuda no tiene ticket', async () => {
    query.mockResolvedValue([row()]);

    const links = (await adapter.findLinks([VISIT_A], qr)).get(VISIT_A);

    expect(links?.ticketId).toBeNull();
  });

  it('una solicitud inexistente no aparece en el resultado', async () => {
    query.mockResolvedValue([row({ id: VISIT_A })]);

    const result = await adapter.findLinks([VISIT_A, VISIT_B], qr);

    expect([...result.keys()]).toEqual([VISIT_A]);
  });
});
