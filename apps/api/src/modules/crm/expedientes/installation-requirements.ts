import { BadRequestException } from '@nestjs/common';
import { TechnicalViabilityResult } from '@iwana/shared';
import { hasCurrentDataAuthorization } from './data-authorization';
import type { ConsentRecord } from './entities/consent-record-v2.entity';
import type { ExpedienteRecord } from './entities/expediente-record.entity';
import type {
  ExpedienteSensitiveFieldPresence,
  MissingRequirement,
} from './expediente-section-completeness.types';
import { isExpedienteStratumRequired, isValidStratum } from './stratum';

const SECTION_LABELS = {
  identification: 'Identificación',
  address: 'Dirección',
  contact: 'Contacto',
  technicalFeasibility: 'Viabilidad técnica',
  customerInterest: 'Interés del cliente',
  legalCompliance: 'Autorizaciones',
} as const;

function hasText(value: string | null | undefined): boolean {
  return Boolean(value?.trim());
}

/**
 * Requisitos para pasar a «Listo para instalación» (spec MOD05 2026-12-29, §2). Regla única del
 * avance, la sugerencia de etapa y la validación del paso: la lista vacía permite el paso.
 */
export function evaluateInstallationRequirements(
  expediente: ExpedienteRecord,
  consents: readonly ConsentRecord[],
  presence?: ExpedienteSensitiveFieldPresence,
): MissingRequirement[] {
  const missing: MissingRequirement[] = [];
  const check = (
    sectionKey: keyof typeof SECTION_LABELS,
    fieldKey: string,
    fieldLabel: string,
    fulfilled: boolean,
  ) => {
    if (!fulfilled) {
      missing.push({ sectionKey, sectionLabel: SECTION_LABELS[sectionKey], fieldKey, fieldLabel });
    }
  };

  check('identification', 'personType', 'Tipo de persona', hasText(expediente.personType));
  check(
    'identification',
    'fullName',
    'Nombre completo o razón social',
    hasText(expediente.fullName) || (presence?.companyName ?? hasText(expediente.companyName)),
  );
  check('identification', 'documentType', 'Tipo de documento', hasText(expediente.documentType));
  check(
    'identification',
    'documentNumberEncrypted',
    'Documento',
    presence?.documentNumber ?? hasText(expediente.documentNumberEncrypted),
  );
  check(
    'contact',
    'phoneOrEmail',
    'Teléfono o correo',
    (presence?.phonePrimary ?? hasText(expediente.phonePrimaryEncrypted)) ||
      (presence?.emailPrimary ?? hasText(expediente.emailPrimaryEncrypted)),
  );
  check(
    'address',
    'address',
    'Dirección principal',
    presence?.hasAddress ?? hasText(expediente.address),
  );
  check(
    'address',
    'municipality',
    'Municipio',
    presence?.hasMunicipality ?? hasText(expediente.municipality),
  );
  // Un estrato guardado fuera de 1–6 lo rechaza la creación del suscriptor, sea o no obligatorio.
  const invalidStratum =
    presence?.hasInvalidStratum ??
    (expediente.stratum != null && !isValidStratum(expediente.stratum));
  if (
    invalidStratum ||
    isExpedienteStratumRequired(expediente.personType, expediente.customerSegment)
  ) {
    check(
      'address',
      'stratum',
      'Estrato',
      presence?.hasStratum ?? isValidStratum(expediente.stratum),
    );
  }
  check(
    'customerInterest',
    'interestedPlanId',
    'Plan de interés',
    hasText(expediente.interestedPlanId),
  );
  if (expediente.feasibility === TechnicalViabilityResult.NOT_VIABLE) {
    check(
      'technicalFeasibility',
      'feasibilityNotViable',
      'La viabilidad técnica es «No viable»',
      false,
    );
  } else {
    check(
      'technicalFeasibility',
      'feasibility',
      'Resultado de viabilidad',
      expediente.feasibility === TechnicalViabilityResult.VIABLE ||
        expediente.feasibility === TechnicalViabilityResult.VALIDATION_REQUIRED,
    );
  }
  check(
    'legalCompliance',
    'dataTreatment',
    'Autorización de tratamiento de datos',
    hasCurrentDataAuthorization(consents),
  );

  return missing;
}

export function formatMissingFields(requirements: readonly MissingRequirement[]): string[] {
  return requirements.map(
    (requirement) => `${requirement.sectionLabel}: ${requirement.fieldLabel}`,
  );
}

export function invalidStatusTransition(missingFields: string[]): BadRequestException {
  return new BadRequestException({
    code: 'INVALID_STATUS_TRANSITION',
    message:
      missingFields.length > 0
        ? `La transición solicitada no está permitida para el expediente. Faltantes: ${missingFields.join(', ')}.`
        : 'La transición solicitada no está permitida para el expediente.',
    missingFields,
  });
}
