import { SubscriberStatus } from '@iwana/shared';
import type { SubscriberActivationRequirements } from '../ports/crm-subscriber-read.port';
import type { Subscriber } from './entities/subscriber.entity';
import { hasRealContact } from './subscriber-contact.util';
import {
  evaluateSubscriberFiscalCompleteness,
  type SubscriberFiscalData,
} from './subscriber-fiscal-completeness.service';

type ActivationGuardData = SubscriberFiscalData &
  Partial<Pick<Subscriber, 'emailEncrypted' | 'phoneEncrypted' | 'status'>>;

/** Guardas de la etapa 2 de ADR-027: contacto real y completitud fiscal. */
export function evaluateActivationRequirements(
  subscriber: ActivationGuardData,
): SubscriberActivationRequirements {
  return {
    fiscalMissing: evaluateSubscriberFiscalCompleteness(subscriber).missing,
    contactMissing: !hasRealContact(subscriber),
  };
}

/**
 * Causa de «activación comercial pendiente»; `null` si el expediente puede cerrarse. Un suscriptor
 * ya activo solo exige contacto: la guarda fiscal protege su activación, igual que en
 * `ExpedienteService` (ADR-027, enmienda 2026-12-21, F1).
 */
export function activationBlockReason(
  subscriber: ActivationGuardData | null,
): 'CONTACT_REQUIRED' | 'FISCAL_INCOMPLETE' | null {
  if (!subscriber) return 'CONTACT_REQUIRED';
  const { contactMissing, fiscalMissing } = evaluateActivationRequirements(subscriber);
  if (contactMissing) return 'CONTACT_REQUIRED';
  if (subscriber.status === SubscriberStatus.ACTIVE) return null;
  return fiscalMissing.length > 0 ? 'FISCAL_INCOMPLETE' : null;
}
