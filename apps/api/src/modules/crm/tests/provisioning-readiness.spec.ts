import { ExpedienteStatus, SubscriberStatus } from '@iwana/shared';
import type { ConsentRecord } from '../expedientes/entities/consent-record-v2.entity';
import {
  evaluateLegalConsent,
  evaluateProvisioningReadiness,
  isBlockingLegalComplianceStatus,
  PROVISIONING_READINESS_STATUS,
} from '../provisioning-readiness';

describe('provisioning-readiness', () => {
  it('retorna LISTO_PARA_APROVISIONAR cuando cumple requisitos mínimos', () => {
    const result = evaluateProvisioningReadiness({
      expedienteStatus: ExpedienteStatus.INSTALACION_AGENDADA,
      subscriberStatus: SubscriberStatus.PROSPECT,
      hasPartyOrDocument: true,
      hasInstallationAddress: true,
      hasSiteContact: true,
      hasCommercialOffer: true,
      hasTechnologyDefinition: true,
      hasTicketReference: true,
      hasWorkOrderReference: true,
      hasAssignedTechnician: true,
      hasMinimumConsent: true,
      isBlocked: false,
      blockedReason: null,
      hasRetryableError: false,
      retryableErrorMessage: null,
    });

    expect(result.status).toBe(PROVISIONING_READINESS_STATUS.LISTO_PARA_APROVISIONAR);
    expect(result.canProvision).toBe(true);
    expect(result.missingRequirements).toEqual([]);
  });

  it('retorna PENDIENTE_DE_DATOS cuando faltan requisitos', () => {
    const result = evaluateProvisioningReadiness({
      expedienteStatus: ExpedienteStatus.INSTALACION_AGENDADA,
      subscriberStatus: SubscriberStatus.PROSPECT,
      hasPartyOrDocument: false,
      hasInstallationAddress: true,
      hasSiteContact: false,
      hasCommercialOffer: true,
      hasTechnologyDefinition: true,
      hasTicketReference: false,
      hasWorkOrderReference: true,
      hasAssignedTechnician: true,
      hasMinimumConsent: true,
      isBlocked: false,
      blockedReason: null,
      hasRetryableError: false,
      retryableErrorMessage: null,
    });

    expect(result.status).toBe(PROVISIONING_READINESS_STATUS.PENDIENTE_DE_DATOS);
    expect(result.canProvision).toBe(false);
    expect(result.missingRequirements).toEqual(
      expect.arrayContaining([
        'Documento o party del suscriptor',
        'Contacto operativo de instalación',
        'Ticket de instalación',
      ]),
    );
  });

  it('retorna BLOQUEADO cuando hay bloqueo explícito', () => {
    const result = evaluateProvisioningReadiness({
      expedienteStatus: ExpedienteStatus.INSTALACION_AGENDADA,
      subscriberStatus: SubscriberStatus.PROSPECT,
      hasPartyOrDocument: true,
      hasInstallationAddress: true,
      hasSiteContact: true,
      hasCommercialOffer: true,
      hasTechnologyDefinition: true,
      hasTicketReference: true,
      hasWorkOrderReference: true,
      hasAssignedTechnician: true,
      hasMinimumConsent: true,
      isBlocked: true,
      blockedReason: 'Consentimiento revocado',
      hasRetryableError: false,
      retryableErrorMessage: null,
    });

    expect(result.status).toBe(PROVISIONING_READINESS_STATUS.BLOQUEADO);
    expect(result.message).toContain('Consentimiento revocado');
    expect(result.canProvision).toBe(false);
  });

  it('retorna ERROR_REINTENTABLE cuando falla sincronización', () => {
    const result = evaluateProvisioningReadiness({
      expedienteStatus: ExpedienteStatus.INSTALACION_AGENDADA,
      subscriberStatus: SubscriberStatus.PROSPECT,
      hasPartyOrDocument: true,
      hasInstallationAddress: true,
      hasSiteContact: true,
      hasCommercialOffer: true,
      hasTechnologyDefinition: true,
      hasTicketReference: true,
      hasWorkOrderReference: true,
      hasAssignedTechnician: true,
      hasMinimumConsent: true,
      isBlocked: false,
      blockedReason: null,
      hasRetryableError: true,
      retryableErrorMessage: 'Error de integración temporal',
    });

    expect(result.status).toBe(PROVISIONING_READINESS_STATUS.ERROR_REINTENTABLE);
    expect(result.retryable).toBe(true);
    expect(result.message).toContain('Error de integración temporal');
  });

  it('detecta estados legales que deben bloquear', () => {
    expect(isBlockingLegalComplianceStatus('NO_AUTORIZA')).toBe(true);
    expect(isBlockingLegalComplianceStatus('rechazado')).toBe(true);
    expect(isBlockingLegalComplianceStatus('válido')).toBe(false);
    expect(isBlockingLegalComplianceStatus(null)).toBe(false);
    expect(isBlockingLegalComplianceStatus('NOT_AUTHORIZED')).toBe(true);
    expect(isBlockingLegalComplianceStatus('AUTHORIZED')).toBe(false);
  });

  describe('evaluateLegalConsent', () => {
    const authorization = {
      consentType: 'TRATAMIENTO_DATOS',
      status: 'ACEPTADO',
      legacyAccepted: true,
      obtainedAt: new Date('2026-12-01T00:00:00Z'),
      revokedAt: null,
      updatedAt: new Date('2026-12-01T00:00:00Z'),
    } as ConsentRecord;
    const revoked = { ...authorization, revokedAt: new Date('2026-12-02T00:00:00Z') };
    const evaluate = (
      identityVerified: string | null,
      legalComplianceStatus: string | null,
      consents: ConsentRecord[],
      dataConsentRevoked = false,
    ) =>
      evaluateLegalConsent({
        dataConsentRevoked,
        identityVerified,
        legalComplianceStatus,
        consents,
      });

    it('NOT_AUTHORIZED bloquea sin autorización vigente y no con ella', () => {
      expect(evaluate('VERIFIED', 'NOT_AUTHORIZED', [])).toEqual({
        hasMinimumConsent: false,
        isBlockedByLegalStatus: true,
      });
      expect(evaluate('VERIFIED', 'NOT_AUTHORIZED', [revoked])).toEqual({
        hasMinimumConsent: false,
        isBlockedByLegalStatus: true,
      });
      expect(evaluate('VERIFIED', 'NOT_AUTHORIZED', [authorization])).toEqual({
        hasMinimumConsent: true,
        isBlockedByLegalStatus: false,
      });
    });

    it('acepta la autorización registrada o el valor antiguo AUTHORIZED', () => {
      expect(evaluate('VERIFIED', null, [authorization]).hasMinimumConsent).toBe(true);
      expect(evaluate('VERIFIED', 'AUTHORIZED', []).hasMinimumConsent).toBe(true);
      expect(evaluate('VERIFIED', null, []).hasMinimumConsent).toBe(false);
      expect(evaluate('VERIFIED', null, [revoked]).hasMinimumConsent).toBe(false);
    });

    it('exige identidad verificada y que no haya revocación', () => {
      expect(evaluate('NOT_VERIFIED', 'AUTHORIZED', [authorization]).hasMinimumConsent).toBe(false);
      expect(evaluate(null, 'AUTHORIZED', [authorization]).hasMinimumConsent).toBe(false);
      expect(evaluate('VERIFIED', 'AUTHORIZED', [authorization], true).hasMinimumConsent).toBe(
        false,
      );
    });

    it('sin oportunidad no hay consentimiento ni bloqueo legal', () => {
      expect(evaluateLegalConsent(null)).toEqual({
        hasMinimumConsent: false,
        isBlockedByLegalStatus: false,
      });
    });
  });
});
