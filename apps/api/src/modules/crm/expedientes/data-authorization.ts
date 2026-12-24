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

/** Aceptación que todavía se puede revocar y que impide registrar otra igual. */
export function isActiveAcceptance(consent: Pick<ConsentRecord, 'status' | 'revokedAt'>): boolean {
  return consent.status === ConsentStatus.ACEPTADO && !consent.revokedAt;
}

/**
 * Lo que dice un registro: si otorgó al capturarse y cuándo se retiró. Un «revocado» sin fecha de
 * retiro no cuenta como otorgado.
 */
export function consentFacts(consent: AuthorizationConsent): {
  granted: boolean;
  revokedAt: Date | null;
} {
  const revokedAt = consent.revokedAt ?? null;
  const granted =
    revokedAt !== null ||
    (consent.status !== ConsentStatus.REVOCADO &&
      (consent.status === ConsentStatus.ACEPTADO || consent.legacyAccepted === true));
  return { granted, revokedAt };
}

/** Del hecho más reciente al más antiguo; a igual fecha gana el retiro. */
export function mostRecentFirst(
  left: { granted: boolean; at: Date },
  right: { granted: boolean; at: Date },
): number {
  return right.at.getTime() - left.at.getTime() || Number(left.granted) - Number(right.granted);
}

/**
 * Autorización de tratamiento vigente: el último hecho (otorgamiento o revocación) de «Tratamiento
 * de datos» es un otorgamiento. «Contacto operativo» es una preferencia de contacto y no cuenta
 * (ADR-094 §D2, regla 5). Es la regla del paso a «Listo para instalación», del avance y de la
 * preparación para aprovisionamiento.
 */
export function hasCurrentDataAuthorization(consents: readonly AuthorizationConsent[]): boolean {
  const timeline: Array<{ granted: boolean; at: Date }> = [];

  for (const consent of consents) {
    if (consent.consentType !== ConsentType.TRATAMIENTO_DATOS) continue;

    const { granted, revokedAt } = consentFacts(consent);
    timeline.push({ granted, at: consent.obtainedAt });
    if (revokedAt) timeline.push({ granted: false, at: revokedAt });
  }

  return timeline.sort(mostRecentFirst).at(0)?.granted === true;
}

export const IDENTITY_VERIFICATION_VALUES = ['VERIFIED', 'NOT_VERIFIED'] as const;

export function isIdentityVerified(value: string | null | undefined): boolean {
  return value?.trim().toUpperCase() === 'VERIFIED';
}
