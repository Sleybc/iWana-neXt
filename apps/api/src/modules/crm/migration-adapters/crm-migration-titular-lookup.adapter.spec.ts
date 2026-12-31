import type { DocumentTypeParty } from '@iwana/shared';
import { suppressionCandidate } from '../../migration/uisp/uisp-suppression-candidates';
import type { TitularSuppressionRequest } from '../../privacy/requests/ports/privacy-requests-read.port';
import { CrmMigrationTitularLookupAdapter } from './crm-migration-titular-lookup.adapter';

/** Cotejo del documento importado contra las huellas de las supresiones (ADR-110 D11 v1.8). */
const hmacOf = (document: string) => `h-${document}`;

async function suppressed(
  imported: { documentType: 'CC' | 'NIT'; documentNumber: string },
  requested: { type: string; number: string },
): Promise<boolean> {
  const request: TitularSuppressionRequest = {
    id: 'request-1',
    partyId: null,
    documentHmac: hmacOf(requested.number),
    documentType: requested.type as DocumentTypeParty,
    erased: true,
    deniedForRetention: false,
  };
  const adapter = new CrmMigrationTitularLookupAdapter(
    {} as never,
    {
      titularSuppressionRequests: async (hmacs: string[]) =>
        hmacs.includes(request.documentHmac) ? [request] : [],
    } as never,
  );
  const candidate = suppressionCandidate(imported, hmacOf);
  const facts = await adapter.lookup({ query: async () => [] } as never, {
    tenantId: 'tenant',
    documentHmacs: [],
    externalIds: [],
    suppressionCandidates: [candidate],
  });
  return facts.suppressedHmacs.has(candidate.documentHmac);
}

// 900123456 → dígito de verificación 8.
describe('CrmMigrationTitularLookupAdapter — huellas por variante', () => {
  it.each([
    ['NIT', '9001234568', 'NIT', '900123456'],
    ['NIT', '900123456', 'NIT', '9001234568'],
    ['NIT', '9001234568', 'CC', '900123456'],
    ['CC', '900123456', 'NIT', '9001234568'],
    ['CC', '900123456', 'RUT', '9001234568'],
  ] as const)('UISP %s %s coincide con la solicitud %s %s', async (type, number, other, asked) => {
    await expect(
      suppressed({ documentType: type, documentNumber: number }, { type: other, number: asked }),
    ).resolves.toBe(true);
  });

  it('una cédula con el dígito añadido no nombra a otra cédula', async () => {
    await expect(
      suppressed(
        { documentType: 'CC', documentNumber: '900123456' },
        { type: 'CC', number: '9001234568' },
      ),
    ).resolves.toBe(false);
  });

  it('el mismo número coincide aunque el tipo sea otro', async () => {
    await expect(
      suppressed(
        { documentType: 'CC', documentNumber: '900123456' },
        { type: 'CE', number: '900123456' },
      ),
    ).resolves.toBe(true);
  });
});
