import type { QueryRunner } from 'typeorm';
import { TenantContext } from '@iwana/db';
import { AssuranceTicketTitularReadAdapter } from './assurance-ticket-titular-read.adapter';

const TENANT = '11111111-1111-4111-8111-111111111111';
const IDS = {
  linked: '00000000-0000-4000-8000-000000000001',
  noRef: '00000000-0000-4000-8000-000000000002',
  blankRef: '00000000-0000-4000-8000-000000000003',
  external: '00000000-0000-4000-8000-000000000004',
  anonymous: '00000000-0000-4000-8000-000000000005',
  subjectOnly: '00000000-0000-4000-8000-000000000006',
  noRefWithSubject: '00000000-0000-4000-8000-000000000007',
};
const SUBSCRIBER = '00000000-0000-4000-8000-0000000000aa';

const row = (
  id: string,
  requesterType: string,
  requesterRefId: string | null,
  subjectType: string | null = null,
  subjectRefId: string | null = null,
) => ({
  id,
  requester_type: requesterType,
  requester_ref_id: requesterRefId,
  subject_type: subjectType,
  subject_ref_id: subjectRefId,
});

async function findWith(rows: unknown[], ticketIds: string[]) {
  const qr = { query: jest.fn().mockResolvedValue(rows) } as unknown as QueryRunner;
  return TenantContext.run({ tenantId: TENANT, schemaName: 'tenant_x', tenantSlug: 'x' }, () =>
    new AssuranceTicketTitularReadAdapter().findTitularReferences(ticketIds, qr),
  );
}

describe('AssuranceTicketTitularReadAdapter', () => {
  const rows = [
    row(IDS.linked, 'SUBSCRIBER', SUBSCRIBER),
    row(IDS.noRef, 'SUBSCRIBER', null),
    row(IDS.blankRef, 'SUBSCRIBER', ' \t '),
    row(IDS.external, 'EXTERNAL', null),
    row(IDS.anonymous, 'ANONYMOUS', null),
    row(IDS.subjectOnly, 'EXTERNAL', null, 'CONTRACT', SUBSCRIBER),
    row(IDS.noRefWithSubject, 'SUBSCRIBER', null, 'CONTRACT', SUBSCRIBER),
  ];

  it('un ticket con solicitante suscriptor sin referencia (nula o en blanco) no se devuelve', async () => {
    const map = await findWith(rows, Object.values(IDS));

    expect(map.has(IDS.noRef)).toBe(false);
    expect(map.has(IDS.blankRef)).toBe(false);
    // Aunque el asunto sí tenga titular: el solicitante no se puede comprobar.
    expect(map.has(IDS.noRefWithSubject)).toBe(false);
  });

  it('el ticket de solicitante externo o anónimo sin referencia se devuelve sin titulares', async () => {
    const map = await findWith(rows, Object.values(IDS));

    expect(map.get(IDS.external)).toEqual([]);
    expect(map.get(IDS.anonymous)).toEqual([]);
  });

  it('los tickets con referencias las siguen devolviendo', async () => {
    const map = await findWith(rows, Object.values(IDS));

    expect(map.get(IDS.linked)).toEqual([{ type: 'SUBSCRIBER', id: SUBSCRIBER }]);
    expect(map.get(IDS.subjectOnly)).toEqual([{ type: 'CONTRACT', id: SUBSCRIBER }]);
  });
});
