import { Injectable } from '@nestjs/common';
import { TechnicalViabilityResult } from '@iwana/shared';
import { CoverageCheck } from './entities/coverage-check.entity';
import { ConsentRecord } from './entities/consent-record-v2.entity';
import { ExpedienteRecord } from './entities/expediente-record.entity';
import { type CrmQuoteSnapshot } from '../ports/crm-quote-read.port';
import {
  getDocumentDefinitionsByPersonType,
  type StoredDocumentSupportMap,
} from './document-support.types';
import { hasCurrentDataAuthorization, isIdentityVerified } from './data-authorization';
import {
  INSTALLATION_READINESS_STATUS,
  type InstallationReadinessSummary,
  type MissingRequirement,
  type ExpedienteSensitiveFieldPresence,
  type SectionCompletenessItem,
  type SectionCompletenessSummary,
} from './expediente-section-completeness.types';
import { evaluateInstallationRequirements } from './installation-requirements';
import { isExpedienteStratumRequired, isValidStratum } from './stratum';

interface SectionRequirement {
  fieldKey: string;
  fieldLabel: string;
  fulfilled: boolean;
}

@Injectable()
export class ExpedienteSectionCompletenessService {
  calculateSummary(params: {
    expediente: ExpedienteRecord;
    consents: ConsentRecord[];
    quotes: CrmQuoteSnapshot[];
    coverageChecks: CoverageCheck[];
    sensitiveFieldPresence?: ExpedienteSensitiveFieldPresence | undefined;
  }): SectionCompletenessSummary {
    const { expediente, consents, quotes, coverageChecks, sensitiveFieldPresence } = params;
    const sections = [
      this.buildIdentificationSection(expediente, sensitiveFieldPresence),
      this.buildAddressSection(expediente, sensitiveFieldPresence),
      this.buildContactSection(expediente, sensitiveFieldPresence),
      this.buildTechnicalSection(expediente, coverageChecks),
      this.buildCustomerInterestSection(expediente, quotes),
      this.buildLegalComplianceSection(consents),
      this.buildDocumentSupportSection(expediente, sensitiveFieldPresence),
    ];

    const overallPercentage =
      sections.length === 0
        ? 0
        : Math.round(
            sections.reduce((total, section) => total + section.percentage, 0) / sections.length,
          );
    const missingRequirements = sections.flatMap((section) => section.missingFields);

    return {
      sections,
      overallPercentage,
      installationReadiness: this.buildInstallationReadiness(
        expediente,
        evaluateInstallationRequirements(expediente, consents, sensitiveFieldPresence),
        missingRequirements,
      ),
      missingRequirements,
    };
  }

  private buildIdentificationSection(
    expediente: ExpedienteRecord,
    sensitiveFieldPresence?: ExpedienteSensitiveFieldPresence,
  ): SectionCompletenessItem {
    return this.buildSection('identification', 'Identificación', [
      {
        fieldKey: 'fullName',
        fieldLabel: 'Nombre completo o razón social',
        fulfilled:
          this.hasText(expediente.fullName) ||
          (sensitiveFieldPresence?.companyName ?? this.hasText(expediente.companyName)),
      },
      {
        fieldKey: 'personType',
        fieldLabel: 'Tipo de persona',
        fulfilled: this.hasText(expediente.personType),
      },
      {
        fieldKey: 'documentType',
        fieldLabel: 'Tipo de documento',
        fulfilled: this.hasText(expediente.documentType),
      },
      {
        fieldKey: 'documentNumberEncrypted',
        fieldLabel: 'Documento',
        fulfilled:
          sensitiveFieldPresence?.documentNumber ??
          this.hasText(expediente.documentNumberEncrypted),
      },
      {
        fieldKey: 'identityVerified',
        fieldLabel: 'Verificación de identidad',
        fulfilled: isIdentityVerified(expediente.identityVerified),
      },
    ]);
  }

  private buildAddressSection(
    expediente: ExpedienteRecord,
    sensitiveFieldPresence?: ExpedienteSensitiveFieldPresence,
  ): SectionCompletenessItem {
    const hasCoordinates =
      (sensitiveFieldPresence?.hasLatitude ?? expediente.latitude != null) &&
      (sensitiveFieldPresence?.hasLongitude ?? expediente.longitude != null);

    return this.buildSection('address', 'Dirección', [
      {
        fieldKey: 'address',
        fieldLabel: 'Dirección principal',
        fulfilled: sensitiveFieldPresence?.hasAddress ?? this.hasText(expediente.address),
      },
      {
        fieldKey: 'municipality',
        fieldLabel: 'Municipio',
        fulfilled: sensitiveFieldPresence?.hasMunicipality ?? this.hasText(expediente.municipality),
      },
      {
        fieldKey: 'department',
        fieldLabel: 'Departamento',
        fulfilled: sensitiveFieldPresence?.hasDepartment ?? this.hasText(expediente.department),
      },
      {
        fieldKey: 'postalCode',
        fieldLabel: 'Código postal',
        fulfilled: sensitiveFieldPresence?.hasPostalCode ?? this.hasText(expediente.postalCode),
      },
      // El estrato es opcional con uso no residencial (jurídica o segmento no residencial).
      ...(isExpedienteStratumRequired(expediente.personType, expediente.customerSegment)
        ? [
            {
              fieldKey: 'stratum',
              fieldLabel: 'Estrato',
              fulfilled: sensitiveFieldPresence?.hasStratum ?? isValidStratum(expediente.stratum),
            },
          ]
        : []),
      {
        fieldKey: 'neighborhood',
        fieldLabel: 'Sector / barrio',
        fulfilled: sensitiveFieldPresence?.hasNeighborhood ?? this.hasText(expediente.neighborhood),
      },
      {
        fieldKey: 'coordinates',
        fieldLabel: 'Coordenadas',
        fulfilled: hasCoordinates,
      },
    ]);
  }

  private buildContactSection(
    expediente: ExpedienteRecord,
    sensitiveFieldPresence?: ExpedienteSensitiveFieldPresence,
  ): SectionCompletenessItem {
    // Cuatro campos del formulario del portal: phonePrimary, emailPrimary, altContactName, altContactPhone.
    // contactPreference y bestContactTime no tienen campo en el formulario y no se evalúan.
    return this.buildSection('contact', 'Contacto', [
      {
        fieldKey: 'phonePrimaryEncrypted',
        fieldLabel: 'Teléfono principal',
        fulfilled:
          sensitiveFieldPresence?.phonePrimary ?? this.hasText(expediente.phonePrimaryEncrypted),
      },
      {
        fieldKey: 'emailPrimaryEncrypted',
        fieldLabel: 'Correo principal',
        fulfilled:
          sensitiveFieldPresence?.emailPrimary ?? this.hasText(expediente.emailPrimaryEncrypted),
      },
      {
        fieldKey: 'altContactName',
        fieldLabel: 'Nombre contacto alternativo',
        fulfilled:
          sensitiveFieldPresence?.altContactName ?? this.hasText(expediente.altContactName),
      },
      {
        fieldKey: 'altContactPhoneEncrypted',
        fieldLabel: 'Teléfono contacto alternativo',
        fulfilled:
          sensitiveFieldPresence?.altContactPhone ??
          this.hasText(expediente.altContactPhoneEncrypted),
      },
    ]);
  }

  private buildTechnicalSection(
    expediente: ExpedienteRecord,
    _coverageChecks: CoverageCheck[],
  ): SectionCompletenessItem {
    // coverageResult no tiene campo propio en el formulario; se evalúa feasibility directamente.
    return this.buildSection('technicalFeasibility', 'Viabilidad técnica', [
      {
        fieldKey: 'feasibility',
        fieldLabel: 'Resultado de viabilidad',
        fulfilled: this.hasText(expediente.feasibility),
      },
      {
        fieldKey: 'candidateTechnologies',
        fieldLabel: 'Opciones viables',
        fulfilled: (expediente.candidateTechnologies?.length ?? 0) > 0,
      },
      {
        fieldKey: 'evaluationSource',
        fieldLabel: 'Fuente de evaluación',
        fulfilled: this.hasText(expediente.evaluationSource),
      },
      {
        fieldKey: 'technicalConfidence',
        fieldLabel: 'Nivel de certeza',
        fulfilled: this.hasText(expediente.technicalConfidence),
      },
    ]);
  }

  private buildCustomerInterestSection(
    expediente: ExpedienteRecord,
    _quotes: CrmQuoteSnapshot[],
  ): SectionCompletenessItem {
    // El formulario de Interés del cliente expone: interestedPlanId y acquisitionChannel.
    // casePriority y quotes no tienen campo en esta sección del formulario.
    // Seleccionar un plan + tener canal de adquisición = 100%.
    return this.buildSection('customerInterest', 'Interés del cliente', [
      {
        fieldKey: 'acquisitionChannel',
        fieldLabel: 'Canal u origen de la oportunidad',
        fulfilled: this.hasText(expediente.acquisitionChannel) || this.hasText(expediente.source),
      },
      {
        fieldKey: 'interestedPlanId',
        fieldLabel: 'Plan de interés',
        fulfilled: this.hasText(expediente.interestedPlanId),
      },
    ]);
  }

  private buildLegalComplianceSection(consents: ConsentRecord[]): SectionCompletenessItem {
    return this.buildSection('legalCompliance', 'Autorizaciones', [
      {
        fieldKey: 'dataTreatment',
        fieldLabel: 'Autorización de tratamiento de datos',
        fulfilled: hasCurrentDataAuthorization(consents),
      },
    ]);
  }

  private buildDocumentSupportSection(
    expediente: ExpedienteRecord,
    sensitiveFieldPresence?: ExpedienteSensitiveFieldPresence,
  ): SectionCompletenessItem {
    const definitions = getDocumentDefinitionsByPersonType(expediente.personType);
    const supports =
      expediente.documentSupports && typeof expediente.documentSupports === 'object'
        ? (expediente.documentSupports as StoredDocumentSupportMap)
        : {};

    const requirements =
      definitions.length > 0
        ? definitions.map((definition) => ({
            fieldKey: definition.key,
            fieldLabel: definition.label,
            fulfilled:
              sensitiveFieldPresence?.documentSupportUploaded?.[definition.key] ??
              Boolean(supports[definition.key]?.versions?.[0]),
          }))
        : [
            {
              fieldKey: 'documentSupport',
              fieldLabel: 'Soportes documentales',
              fulfilled: false,
            },
          ];

    return this.buildSection('documentSupport', 'Soportes documentales', requirements);
  }

  private buildSection(
    key: string,
    label: string,
    requirements: SectionRequirement[],
  ): SectionCompletenessItem {
    const completedFields = requirements.filter((requirement) => requirement.fulfilled).length;
    const totalFields = requirements.length;
    const missingFields: MissingRequirement[] = requirements
      .filter((requirement) => !requirement.fulfilled)
      .map((requirement) => ({
        sectionKey: key,
        sectionLabel: label,
        fieldKey: requirement.fieldKey,
        fieldLabel: requirement.fieldLabel,
      }));

    return {
      key,
      label,
      percentage: totalFields === 0 ? 0 : Math.round((completedFields / totalFields) * 100),
      completedFields,
      totalFields,
      missingFields,
    };
  }

  private buildInstallationReadiness(
    expediente: ExpedienteRecord,
    blockingRequirements: MissingRequirement[],
    missingRequirements: MissingRequirement[],
  ): InstallationReadinessSummary {
    if (blockingRequirements.length > 0) {
      return {
        status: INSTALLATION_READINESS_STATUS.NOT_READY,
        canTransition: false,
        title: 'Faltan datos para pasar a Listo para instalación',
        message: this.buildBlockedMessage(blockingRequirements),
        blockingRequirements,
      };
    }

    const pendingSiteValidation =
      expediente.feasibility === TechnicalViabilityResult.VALIDATION_REQUIRED;

    if (missingRequirements.length === 0 && !pendingSiteValidation) {
      return {
        status: INSTALLATION_READINESS_STATUS.READY_COMPLETE,
        canTransition: true,
        title: 'Oportunidad completa para instalación',
        message: 'La oportunidad tiene todos los datos y puede avanzar sin pendientes.',
        blockingRequirements,
      };
    }

    const notices = ['Ya cumple para pasar a Listo para instalación.'];
    if (pendingSiteValidation) notices.push('La viabilidad está por validar en sitio.');
    if (missingRequirements.length > 0) {
      notices.push('Completa los datos pendientes para evitar reprocesos en la instalación.');
    }

    return {
      status: INSTALLATION_READINESS_STATUS.READY_WITH_PENDING,
      canTransition: true,
      title: 'Puedes continuar a instalación con información pendiente',
      message: notices.join(' '),
      blockingRequirements,
    };
  }

  /** «No viable» no es un dato que falte: va como frase propia, delante de los faltantes. */
  private buildBlockedMessage(blockingRequirements: MissingRequirement[]): string {
    const missing = blockingRequirements
      .filter((requirement) => requirement.fieldKey !== 'feasibilityNotViable')
      .map((requirement) => requirement.fieldLabel)
      .join(', ');
    if (!blockingRequirements.some((item) => item.fieldKey === 'feasibilityNotViable')) {
      return `Para pasar a Listo para instalación falta: ${missing}.`;
    }
    const notViable =
      'La viabilidad técnica es «No viable». Corrige la evaluación o descarta la oportunidad.';
    return missing ? `${notViable} Además falta: ${missing}.` : notViable;
  }

  private hasText(value: string | null | undefined): boolean {
    return Boolean(value?.trim());
  }
}
