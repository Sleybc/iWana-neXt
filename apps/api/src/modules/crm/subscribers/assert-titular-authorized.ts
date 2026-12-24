import { ServiceUnavailableException, UnprocessableEntityException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import type { IPrivacyAuthorizationReadPort } from '../../privacy/ports/privacy-authorization-read.port';

const MESSAGES = {
  HOLDER_AUTHORIZATION_MISSING:
    'El titular no tiene vigente en Cumplimiento la autorización de tratamiento de datos. Regístrala en Cumplimiento, en la ficha de su suscriptor, y vuelve a intentarlo.',
  REACTIVATION_AUTHORIZATION_MISSING:
    'Para reactivar el suscriptor, el titular debe tener vigente la autorización de tratamiento de datos. Regístrala en Cumplimiento, en la ficha del suscriptor, y vuelve a intentarlo.',
} as const;

/** ADR-094 §D2, reglas 1 y 3: el titular, no solo la oportunidad, autoriza el tratamiento. */
export async function assertTitularAuthorized(
  port: IPrivacyAuthorizationReadPort | undefined,
  partyId: string | null,
  manager: EntityManager,
  reason: keyof typeof MESSAGES,
): Promise<void> {
  if (!port) {
    throw new ServiceUnavailableException('La consulta de autorizaciones no está disponible.');
  }
  if (partyId) {
    const state = await port.hasActive(partyId, 'TRATAMIENTO_CONTRACTUAL', {
      manager,
      lock: true,
    });
    if (state.active) return;
  }
  throw new UnprocessableEntityException({
    code: 'SUBSCRIBER_DATA_AUTHORIZATION_REQUIRED',
    reason,
    message: MESSAGES[reason],
  });
}
