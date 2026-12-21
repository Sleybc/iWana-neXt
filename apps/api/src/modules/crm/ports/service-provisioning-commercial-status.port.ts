import type { CommercialActivationBlockReason, CommercialActivationStatus } from '@iwana/shared';

export const SERVICE_PROVISIONING_COMMERCIAL_STATUS_PORT = Symbol(
  'SERVICE_PROVISIONING_COMMERCIAL_STATUS_PORT',
);

export type ServiceProvisioningCommercialStatusDetail = CommercialActivationBlockReason | null;

/** Aprovisionamiento activado cuya activación comercial espera a CRM (ADR-027, R2). */
export interface PendingCommercialActivation {
  serviceProvisioningId: string;
  expedienteId: string | null;
  contractId: string | null;
  status: 'PENDING' | 'BLOCKED';
  /** Solo `CONTACT_REQUIRED` o `FISCAL_INCOMPLETE` con `BLOCKED`; `null` con `PENDING`. */
  detail: ServiceProvisioningCommercialStatusDetail;
}

export interface ServiceProvisioningCommercialStatusPort {
  record(
    serviceProvisioningId: string,
    status: CommercialActivationStatus,
    detail: ServiceProvisioningCommercialStatusDetail,
  ): Promise<void>;

  /**
   * Aprovisionamientos activados y no liberados del suscriptor, en el tenant del `TenantContext`,
   * con la activación comercial en `PENDING` o `BLOCKED` por datos del suscriptor.
   */
  listPendingActivation(subscriberId: string): Promise<PendingCommercialActivation[]>;
}
