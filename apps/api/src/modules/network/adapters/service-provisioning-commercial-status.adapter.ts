import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { runInTenantSchema, ServiceProvisioning, TenantContext } from '@iwana/db';
import { AuditAction, type CommercialActivationStatus } from '@iwana/shared';
import { DataSource } from 'typeorm';
import { AuditService } from '../../audit/audit.service';
import type {
  PendingCommercialActivation,
  ServiceProvisioningCommercialStatusDetail,
  ServiceProvisioningCommercialStatusPort,
} from '../../crm/ports/service-provisioning-commercial-status.port';

@Injectable()
export class ServiceProvisioningCommercialStatusAdapter implements ServiceProvisioningCommercialStatusPort {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly auditService: AuditService,
  ) {}

  async record(
    serviceProvisioningId: string,
    status: CommercialActivationStatus,
    detail: ServiceProvisioningCommercialStatusDetail,
  ): Promise<void> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const manager = qr.manager;
      const service = await manager.findOne(ServiceProvisioning, {
        where: { id: serviceProvisioningId, tenantId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!service) throw new Error('No se encontró el aprovisionamiento activado.');
      if (
        service.commercialActivationStatus === status &&
        service.commercialActivationDetail === detail
      ) {
        return;
      }

      service.commercialActivationStatus = status;
      service.commercialActivationDetail = detail;
      service.version += 1;
      await manager.save(ServiceProvisioning, service);
      await this.auditService.logWithin(
        {
          tenantId,
          schemaName,
          userId: null,
          action: AuditAction.UPDATE,
          entityType: 'ServiceProvisioning',
          entityId: service.id,
          newValue: { action: 'COMMERCIAL_STATUS', status, detail },
        },
        manager,
      );
    });
  }

  async listPendingActivation(subscriberId: string): Promise<PendingCommercialActivation[]> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const rows = (await runInTenantSchema(this.dataSource, schemaName, (qr) =>
      qr.query(
        `SELECT id::text AS id, expediente_id::text AS expediente_id,
                contract_id::text AS contract_id, commercial_activation_status AS status,
                commercial_activation_detail AS detail
           FROM service_provisionings
          WHERE tenant_id = $1 AND subscriber_id = $2 AND activated_at IS NOT NULL
            AND status <> 'RELEASED'
            AND (commercial_activation_status = 'PENDING'
                 OR (commercial_activation_status = 'BLOCKED'
                     AND commercial_activation_detail IN ('CONTACT_REQUIRED', 'FISCAL_INCOMPLETE')))
          ORDER BY activated_at, id`,
        [tenantId, subscriberId],
      ),
    )) as Array<{
      id: string;
      expediente_id: string | null;
      contract_id: string | null;
      status: PendingCommercialActivation['status'];
      detail: PendingCommercialActivation['detail'];
    }>;
    return rows.map((row) => ({
      serviceProvisioningId: row.id,
      expedienteId: row.expediente_id,
      contractId: row.contract_id,
      status: row.status,
      detail: row.detail,
    }));
  }
}
