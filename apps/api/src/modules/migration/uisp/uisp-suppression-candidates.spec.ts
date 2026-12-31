import { ConfigService } from '@nestjs/config';
import { DocumentTypeParty, normalizeDocumentNumber } from '@iwana/shared';
import { hmacPii, resolvePiiHashKey } from '../../../common/crypto/pii-hash-key.util';
import { MigrationCrypto } from '../migration-crypto';
import { suppressionCandidate } from './uisp-suppression-candidates';
import { extractTitularFacts } from './uisp-simulation';
import type { UispClient } from './uisp-parser';

const config = new ConfigService({
  PII_ENCRYPTION_KEY: '9a'.repeat(32),
  MFA_ENCRYPTION_KEY: '8b'.repeat(32),
  PII_HASH_KEY: '7c'.repeat(32),
  NODE_ENV: 'test',
});
const crypto = new MigrationCrypto(config);
const hmacOf = (document: string) => crypto.documentHmac(document);

/** La huella que Privacidad guarda al radicar (`PrivacyRequestsService.create`). */
const requestHmac = (type: DocumentTypeParty, typed: string) =>
  hmacPii(normalizeDocumentNumber(type, typed), resolvePiiHashKey(config));

/** El candidato de la importación, desde lo que trae UISP. */
function imported(clientType: 1 | 2, userIdent: string) {
  const { documentType, documentNumber } = extractTitularFacts({
    id: 1,
    clientType,
    userIdent,
    attributes: [],
  } as unknown as UispClient);
  return suppressionCandidate({ documentType, documentNumber: documentNumber! }, hmacOf);
}

const forms = (candidate: ReturnType<typeof imported>) => [
  candidate.documentHmac,
  ...candidate.variantHmacs,
];

describe('huellas comparables entre una solicitud de supresión y la importación', () => {
  it('CC: con o sin puntos es la misma huella', () => {
    expect(imported(1, '1.020.304.050').documentHmac).toBe(
      requestHmac(DocumentTypeParty.CC, '1020304050'),
    );
    expect(imported(1, '1020304050').documentHmac).toBe(
      requestHmac(DocumentTypeParty.CC, '1.020.304.050'),
    );
  });

  // 900123456 → dígito de verificación 8.
  it.each([
    ['900123456-8', '900123456'],
    ['900123456-8', '900.123.456-8'],
    ['900123456', '900123456-8'],
    ['9001234568', '900123456'],
  ])('NIT: UISP %s coincide con la solicitud %s', (uisp, request) => {
    expect(forms(imported(2, uisp))).toContain(requestHmac(DocumentTypeParty.NIT, request));
  });

  it('una cédula solo gana el dígito: nunca nombra a la cédula más corta', () => {
    const candidate = imported(1, '9001234568');
    expect(forms(candidate)).not.toContain(requestHmac(DocumentTypeParty.CC, '900123456'));
    expect(candidate.variantHmacs).toHaveLength(1);
  });
});
