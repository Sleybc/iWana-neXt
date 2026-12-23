import { ConsentStatus, ConsentType } from '@iwana/shared';
import { ConsentRecord } from './entities/consent-record-v2.entity';

type AuthorizationConsent = Pick<
  ConsentRecord,
  'consentType' | 'status' | 'legacyAccepted' | 'obtainedAt' | 'revokedAt' | 'updatedAt'
>;

/** Columnas que las lecturas parciales deben traer para evaluar la autorización. */
export const DATA_AUTHORIZATION_CONSENT_FIELDS: (keyof ConsentRecord)[] = [
  'id',
  'expedienteId',
  'consentType',
  'status',
  'legacyAccepted',
  'obtainedAt',
  'revokedAt',
  'updatedAt',
];

/**
 * Autorización de tratamiento vigente: el último hecho (otorgamiento o revocación) de los
 * consentimientos contractuales y operativos es un otorgamiento. Es la regla del paso a
 * «Listo para instalación», del avance y de la preparación para aprovisionamiento.
 */
export function hasCurrentDataAuthorization(consents: readonly AuthorizationConsent[]): boolean {
  const timeline: Array<{ granted: boolean; at: Date }> = [];

  for (const consent of consents) {
    if (
      consent.consentType !== ConsentType.TRATAMIENTO_DATOS &&
      consent.consentType !== ConsentType.CONTACTO_OPERATIVO
    ) {
      continue;
    }

    const revokedAt =
      consent.revokedAt ?? (consent.status === ConsentStatus.REVOCADO ? consent.updatedAt : null);
    const accepted =
      consent.status === ConsentStatus.ACEPTADO ||
      consent.status === ConsentStatus.REVOCADO ||
      consent.legacyAccepted === true ||
      revokedAt !== null;
    timeline.push({ granted: accepted, at: consent.obtainedAt });
    if (revokedAt) timeline.push({ granted: false, at: revokedAt });
  }

  return (
    timeline.sort((left, right) => right.at.getTime() - left.at.getTime()).at(0)?.granted === true
  );
}

export const IDENTITY_VERIFICATION_VALUES = ['VERIFIED', 'NOT_VERIFIED'] as const;

export function isIdentityVerified(value: string | null | undefined): boolean {
  return value?.trim().toUpperCase() === 'VERIFIED';
}
