import { isStratumRequired, PersonType } from '@iwana/shared';
import { isLegalEntityPersonType } from './document-support.types';

/** Estrato válido: entero 1–6 (mismo rango que `subscribers_stratum_check`). */
export function isValidStratum(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 6;
}

/**
 * El estrato del expediente cuenta como faltante solo con uso residencial (ADR-093). La persona
 * jurídica se reconoce por sus variantes de texto; el resto se trata como natural.
 */
export function isExpedienteStratumRequired(
  personType: string | null | undefined,
  customerSegment: string | null | undefined,
): boolean {
  return isStratumRequired(
    isLegalEntityPersonType(personType) ? PersonType.JURIDICA : PersonType.NATURAL,
    customerSegment,
  );
}
