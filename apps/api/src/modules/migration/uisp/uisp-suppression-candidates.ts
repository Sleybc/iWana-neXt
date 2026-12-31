import { calculateNitVerificationDigit } from '@iwana/shared';
import type { MigrationSuppressionCandidate } from '../ports/migration-titular-lookup.port';
import type { TitularFacts } from './uisp-simulation';

/** El número con su dígito de verificación calculado y, si ya lo trae, sin él. */
function digitVariants(number: string): string[] {
  if (!/^\d{2,15}$/u.test(number)) return [];
  const base = number.slice(0, -1);
  return [
    `${number}${calculateNitVerificationDigit(number)}`,
    ...(calculateNitVerificationDigit(base) === number.slice(-1) ? [base] : []),
  ];
}

/**
 * Huellas con las que un documento de la importación se coteja contra las supresiones: la
 * solicitud pudo radicarse con el NIT con o sin dígito de verificación, o con la cédula de quien
 * UISP trae como NIT. Una cédula solo gana el dígito (para un NIT radicado), nunca lo pierde.
 */
export function suppressionCandidate(
  titular: Pick<TitularFacts, 'documentType'> & { documentNumber: string },
  hmacOf: (normalizedDocument: string) => string,
): MigrationSuppressionCandidate {
  const { documentType, documentNumber } = titular;
  const variants = digitVariants(documentNumber);
  return {
    documentHmac: hmacOf(documentNumber),
    documentType,
    variantHmacs: (documentType === 'NIT' ? variants : variants.slice(0, 1)).map(hmacOf),
  };
}
