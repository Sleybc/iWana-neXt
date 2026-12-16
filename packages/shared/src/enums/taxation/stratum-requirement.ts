import { CustomerSegment } from '../customer-segment.enum';
import { PersonType } from '../person-type.enum';
import { ServiceUsage } from './service-usage.enum';

/**
 * Uso del servicio que decide el estrato y el IVA del suscriptor (ADR-093 D1-D2): RESIDENTIAL
 * solo si la persona es NATURAL y el segmento RESIDENTIAL. Un segmento ausente en persona
 * natural cuenta como residencial (falla cerrado: se exige el estrato). «Comercial» es
 * `stratum = null` con un segmento no residencial; el 0 del recibo nunca se guarda.
 */
export function deriveSubscriberServiceUsage(
  personType: string | null | undefined,
  segment: string | null | undefined,
): ServiceUsage {
  if (personType === PersonType.JURIDICA) return ServiceUsage.NON_RESIDENTIAL;
  return !segment || segment === CustomerSegment.RESIDENTIAL
    ? ServiceUsage.RESIDENTIAL
    : ServiceUsage.NON_RESIDENTIAL;
}

/** El estrato 1–6 es obligatorio solo con uso residencial; con otro uso es opcional. */
export function isStratumRequired(
  personType: string | null | undefined,
  segment: string | null | undefined,
): boolean {
  return deriveSubscriberServiceUsage(personType, segment) === ServiceUsage.RESIDENTIAL;
}
