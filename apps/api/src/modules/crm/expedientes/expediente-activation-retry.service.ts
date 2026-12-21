import {
  ConflictException,
  HttpException,
  Inject,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { AuditAction, ExpedienteStatus, SubscriberStatus } from '@iwana/shared';
import { runInTenantSchema, summarizeErrorForLog, TenantContext } from '@iwana/db';
import { AuditService } from '../../audit/audit.service';
import { ExpedienteActivationRetryPort } from '../ports/expediente-activation-retry.port';
import {
  SERVICE_PROVISIONING_COMMERCIAL_STATUS_PORT,
  type PendingCommercialActivation,
  type ServiceProvisioningCommercialStatusPort,
} from '../ports/service-provisioning-commercial-status.port';
import { ContractPendingSignatureService } from '../pending-signature/contract-pending-signature.service';
import { SubscribersService } from '../subscribers/subscribers.service';
import { activationBlockReason } from '../subscribers/subscriber-activation-requirements';
import { ExpedienteService } from './expediente.service';
import { EXPEDIENTE_ACTIVATED_EVENT } from './events/expediente-pipeline.events';

/** Actor de la etapa 2 automática; el mismo del listener de MOD13. */
export const ACTIVATION_SYSTEM_ACTOR = 'network-worker';

type RetryOutcome =
  | 'NOTHING_PENDING'
  | 'DATA_MISSING'
  | 'EXPEDIENTE_CLOSED'
  | 'SUBSCRIBER_ACTIVATED'
  | 'COMMERCIAL_STATUS_SYNCED'
  | 'NOT_ACTIVATED';

/**
 * Cierra el expediente a CLIENTE_ACTIVO. Si otra escritura lo movió entre la lectura y el bloqueo
 * (`EXPEDIENTE_CHANGED`), relee: ya cerrado no es error; si no, reintenta una vez (F3).
 */
export async function closeExpedienteForActivation(
  expedienteService: Pick<ExpedienteService, 'transitionStatus' | 'findById'>,
  expedienteId: string,
  actorUserId: string,
): Promise<void> {
  const close = () =>
    expedienteService.transitionStatus(
      expedienteId,
      { targetStatus: ExpedienteStatus.CLIENTE_ACTIVO },
      actorUserId,
    );
  try {
    await close();
  } catch (error) {
    if (!(error instanceof ConflictException) || errorCode(error) !== 'EXPEDIENTE_CHANGED') {
      throw error;
    }
    const current = await expedienteService.findById(expedienteId);
    if (current.status !== ExpedienteStatus.CLIENTE_ACTIVO) await close();
  }
}

function errorCode(error: HttpException): unknown {
  const response = error.getResponse();
  return typeof response === 'object' && response !== null
    ? (response as { code?: unknown }).code
    : undefined;
}

/** Estado comercial de un servicio activado cuyo suscriptor ya está activo (ADR-109 D3). */
export async function recordActivatedCommercialStatus(
  port: ServiceProvisioningCommercialStatusPort,
  pendingSignature: ContractPendingSignatureService | undefined,
  serviceProvisioningId: string,
  contractId: string | null,
): Promise<void> {
  if (contractId && pendingSignature && (await pendingSignature.isContractUnsigned(contractId))) {
    await port.record(serviceProvisioningId, 'BLOCKED', 'CONTRACT_UNSIGNED');
    return;
  }
  await port.record(serviceProvisioningId, 'DONE', null);
}

/**
 * Etapa 2 de ADR-027 sin intervención (enmienda del 2026-12-21, R2): al completar los datos del
 * suscriptor, cierra el expediente cuyo servicio quedó con activación comercial pendiente, o
 * reintenta el fallo heredado de `crm.expediente.activated`. Idempotente y nunca lanza.
 */
@Injectable()
export class ExpedienteActivationRetryService implements ExpedienteActivationRetryPort {
  private readonly logger = new Logger(ExpedienteActivationRetryService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly expedienteService: ExpedienteService,
    private readonly subscribersService: SubscribersService,
    private readonly auditService: AuditService,
    @Inject(SERVICE_PROVISIONING_COMMERCIAL_STATUS_PORT)
    private readonly commercialStatusPort: ServiceProvisioningCommercialStatusPort,
    @Optional() private readonly pendingSignature?: ContractPendingSignatureService,
  ) {}

  async retryPendingActivation(expedienteId: string, actorUserId: string): Promise<void> {
    try {
      const outcome = await this.retry(expedienteId, actorUserId);
      if (outcome === 'NOTHING_PENDING' || outcome === 'DATA_MISSING') return;
      await this.auditService.log({
        // audit_logs.action es VARCHAR en el esquema tenant, igual que CONVERSION_RETRY.
        action: 'ACTIVATION_RETRY' as AuditAction,
        entityType: 'Expediente',
        entityId: expedienteId,
        userId: actorUserId,
        newValue: { outcome },
      });
    } catch (error) {
      this.logger.warn(
        `[activation-retry] Reintento sin completar expediente=${expedienteId} ${summarizeErrorForLog(error)}`,
      );
    }
  }

  /**
   * `actorUserId` es la persona que disparó el reintento (guardar datos, activar desde la ficha o
   * `retry-conversion`): el cambio de etapa y la activación quedan a su nombre (F7).
   */
  private async retry(expedienteId: string, actorUserId: string): Promise<RetryOutcome> {
    const subscriber = await this.subscribersService.findByExpedienteId(expedienteId);
    if (!subscriber) return 'NOTHING_PENDING';
    const status = await this.expedienteStatus(expedienteId);
    if (!status || status === ExpedienteStatus.DESCARTADO) return 'NOTHING_PENDING';
    const provisionings = await this.pendingProvisionings(subscriber.id, expedienteId);
    const blocked = provisionings.some((row) => row.status === 'BLOCKED');
    const closed = status === ExpedienteStatus.CLIENTE_ACTIVO;
    const active = subscriber.status === SubscriberStatus.ACTIVE;
    if (!active && subscriber.status !== SubscriberStatus.PROSPECT) return 'NOTHING_PENDING';
    // Pendiente 1: servicio activo bloqueado con el expediente abierto (también si el suscriptor
    // se activó desde su ficha). Pendiente 2: expediente cerrado con el suscriptor sin activar.
    const pending = active
      ? provisionings.length > 0
      : closed
        ? blocked || (await this.hasPendingActivatedFailure(expedienteId))
        : blocked;
    if (!pending) return 'NOTHING_PENDING';
    const mustClose = !closed && blocked;
    if (mustClose || !active) {
      const reason = activationBlockReason(subscriber);
      if (reason) {
        // La bandeja de aprovisionamiento muestra la causa vigente (R4).
        for (const row of provisionings) {
          if (row.status === 'BLOCKED' && row.detail !== reason) {
            await this.commercialStatusPort.record(row.serviceProvisioningId, 'BLOCKED', reason);
          }
        }
        return 'DATA_MISSING';
      }
    }
    let outcome: RetryOutcome = 'COMMERCIAL_STATUS_SYNCED';
    if (mustClose) {
      await closeExpedienteForActivation(this.expedienteService, expedienteId, actorUserId);
      outcome = 'EXPEDIENTE_CLOSED';
    } else if (!active) {
      // Activa y, dentro de la misma transacción, resuelve el fallo pendiente (R2, H10).
      await this.subscribersService.activateFromExpediente(expedienteId, actorUserId);
      outcome = 'SUBSCRIBER_ACTIVATED';
    }
    if (!active) {
      const current = await this.subscribersService.findByExpedienteId(expedienteId);
      if (current?.status !== SubscriberStatus.ACTIVE) return 'NOT_ACTIVATED';
    }

    for (const row of provisionings) {
      await recordActivatedCommercialStatus(
        this.commercialStatusPort,
        this.pendingSignature,
        row.serviceProvisioningId,
        row.contractId,
      );
    }
    return outcome;
  }

  /** Servicios del suscriptor con activación pendiente que pertenecen a este expediente. */
  private async pendingProvisionings(
    subscriberId: string,
    expedienteId: string,
  ): Promise<PendingCommercialActivation[]> {
    const rows = await this.commercialStatusPort.listPendingActivation(subscriberId);
    return rows.filter((row) => row.expedienteId === expedienteId);
  }

  private async expedienteStatus(expedienteId: string): Promise<ExpedienteStatus | null> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const rows = (await runInTenantSchema(this.dataSource, schemaName, (qr) =>
      qr.query(
        `SELECT status FROM expediente_records
          WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL`,
        [tenantId, expedienteId],
      ),
    )) as Array<{ status: ExpedienteStatus }>;
    return rows[0]?.status ?? null;
  }

  private async hasPendingActivatedFailure(expedienteId: string): Promise<boolean> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const rows = (await runInTenantSchema(this.dataSource, schemaName, (qr) =>
      qr.query(
        `SELECT 1 FROM crm_conversion_failures
          WHERE tenant_id = $1 AND expediente_id = $2 AND event_name = $3 AND resolved_at IS NULL
          LIMIT 1`,
        [tenantId, expedienteId, EXPEDIENTE_ACTIVATED_EVENT],
      ),
    )) as unknown[];
    return rows.length > 0;
  }
}
