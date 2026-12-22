import { Inject, Injectable, Optional } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { SUBSCRIBER_FISCAL_DATA_INCOMPLETE, SubscriberStatus } from '@iwana/shared';
import { TenantContext } from '@iwana/db';
import { ExpedienteService } from '../../expedientes/expediente.service';
import { SubscribersService } from '../subscribers.service';
import {
  SERVICE_PROVISIONING_COMMERCIAL_STATUS_PORT,
  type ServiceProvisioningCommercialStatusPort,
} from '../../ports/service-provisioning-commercial-status.port';
import { ServiceProvisioningActivatedEvent } from '../../../network/events/service-provisioning-activated.event';
import { NetworkActivationListenerError } from '../../../network/events/network-activation-listener.error';
import { activationBlockReason } from '../subscriber-activation-requirements';
import {
  closeExpedienteForActivation,
  recordActivatedCommercialStatus,
} from '../../expedientes/expediente-activation-retry.service';
import { ACTIVATION_SYSTEM_ACTOR } from '../../expedientes/crm-system-actor';
import { ContractPendingSignatureService } from '../../pending-signature/contract-pending-signature.service';

@Injectable()
export class ServiceProvisioningActivationListener {
  constructor(
    private readonly expedienteService: ExpedienteService,
    private readonly subscribersService: SubscribersService,
    @Inject(SERVICE_PROVISIONING_COMMERCIAL_STATUS_PORT)
    private readonly commercialStatusPort: ServiceProvisioningCommercialStatusPort,
    // Opcional para conservar el armado de 3 dependencias del inventario W0; en la app
    // siempre lo provee ContractPendingSignatureReadModule.
    @Optional()
    private readonly pendingSignature?: ContractPendingSignatureService,
  ) {}

  @OnEvent('network.service-provisioning.activated', { suppressErrors: false })
  async handle(event: ServiceProvisioningActivatedEvent): Promise<void> {
    try {
      const context = TenantContext.getOrThrow();
      if (context.tenantId !== event.tenantId || context.schemaName !== event.schemaName) {
        throw new Error('El evento de activación no coincide con el contexto tenant.');
      }

      if (!event.expedienteId) {
        await this.commercialStatusPort.record(
          event.serviceProvisioningId,
          'BLOCKED',
          'NO_EXPEDIENTE',
        );
        return;
      }

      // ADR-027 (enmienda 2026-12-21): sin contacto o datos fiscales el expediente no se mueve;
      // la activación comercial queda pendiente y se reintenta al completar los datos.
      const before = await this.subscribersService.findByExpedienteId(event.expedienteId);
      const blockReason = activationBlockReason(before);
      if (blockReason) {
        await this.commercialStatusPort.record(event.serviceProvisioningId, 'BLOCKED', blockReason);
        return;
      }

      try {
        await closeExpedienteForActivation(
          this.expedienteService,
          event.expedienteId,
          ACTIVATION_SYSTEM_ACTOR,
        );
      } catch (error) {
        // Carrera: los datos cambiaron entre la lectura y el bloqueo del expediente.
        const raced = this.guardBlockReason(error);
        if (!raced) throw error;
        await this.commercialStatusPort.record(event.serviceProvisioningId, 'BLOCKED', raced);
        return;
      }

      const subscriber = await this.subscribersService.findByExpedienteId(event.expedienteId);
      if (subscriber?.status !== SubscriberStatus.ACTIVE) {
        // La etapa 2 falló por otra causa: queda en crm_conversion_failures para su reintento.
        await this.commercialStatusPort.record(event.serviceProvisioningId, 'PENDING', null);
        return;
      }
      await recordActivatedCommercialStatus(
        this.commercialStatusPort,
        this.pendingSignature,
        event.serviceProvisioningId,
        event.contractId,
      );
    } catch (error) {
      if (error instanceof NetworkActivationListenerError) throw error;
      throw new NetworkActivationListenerError('CRM_LISTENER_FAILED', { cause: error });
    }
  }

  private guardBlockReason(error: unknown): 'CONTACT_REQUIRED' | 'FISCAL_INCOMPLETE' | null {
    if (typeof error !== 'object' || error === null) return null;
    const response = (error as { response?: unknown }).response;
    if (typeof response !== 'object' || response === null) return null;
    const code = (response as { code?: unknown }).code;
    if (code === 'EXPEDIENTE_SUBSCRIBER_CONTACT_REQUIRED') return 'CONTACT_REQUIRED';
    return code === SUBSCRIBER_FISCAL_DATA_INCOMPLETE ? 'FISCAL_INCOMPLETE' : null;
  }
}
