import type { QueryRunner } from 'typeorm';
import type { TitularWriteReference } from '../ports/titular-write-reference';
import { assertTitularWritable } from './guards/assert-titular-writable';
import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { runInTenantSchema, TenantContext } from '@iwana/db';
import { DataSource } from 'typeorm';
import { PlanCatalogReadPort } from '../../commercial/ports/plan-catalog-read.port';
import { Contract } from '../contracts/entities/contract.entity';
import { normalizeContractPlanId } from '../contracts/utils/contract-plan-id.util';
import { ExpedienteRecord } from '../expedientes/entities/expediente-record.entity';
import { Subscriber } from './entities/subscriber.entity';
import {
  SubscriberServiceContextReadPort,
  type SubscriberServiceContext,
  type SubscriberServiceContractRef,
} from '../ports/subscriber-service-context-read.port';

@Injectable()
export class SubscriberServiceContextReadAdapter extends SubscriberServiceContextReadPort {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly planCatalogReadPort: PlanCatalogReadPort,
  ) {
    super();
  }

  assertWritableReferences(references: TitularWriteReference[], qr: QueryRunner): Promise<void> {
    return assertTitularWritable(references, qr);
  }

  async getForSubscriber(subscriberId: string): Promise<SubscriberServiceContext | null> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const base = await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const subscriber = await qr.manager.findOne(Subscriber, {
        where: { id: subscriberId, tenantId },
        select: ['id', 'expedienteId'],
      });
      if (!subscriber) return null;

      const contracts = await qr.manager.find(Contract, {
        where: { tenantId, subscriberId },
        select: ['id', 'alias', 'status', 'planId', 'billingCycleDay', 'createdAt'],
        order: { createdAt: 'DESC' },
      });
      const expediente = subscriber.expedienteId
        ? await qr.manager.findOne(ExpedienteRecord, {
            where: { id: subscriber.expedienteId, tenantId },
            select: ['id', 'interestedPlanId'],
          })
        : null;
      const planId =
        expediente?.interestedPlanId ??
        contracts.find((contract) => contract.status === 'ACTIVE')?.planId ??
        contracts[0]?.planId ??
        null;

      return {
        expedienteId: subscriber.expedienteId,
        planId,
        contracts: contracts.map(
          (contract): SubscriberServiceContractRef => ({
            id: contract.id,
            alias: contract.alias,
            status: contract.status,
            planId: contract.planId,
            billingCycleMissing: contract.status === 'DRAFT' && contract.billingCycleDay == null,
          }),
        ),
      };
    });
    if (!base) return null;

    // Un plan desactivado no quita las velocidades de quien ya lo contrató; un plan de interés que
    // ningún contrato del cliente usa sigue sujeto a la lectura de planes disponibles.
    const sameContractPlan = (id: string | null) => id?.toLowerCase() ?? null;
    const basePlanId = sameContractPlan(normalizeContractPlanId(base.planId));
    const isContractPlan =
      basePlanId !== null &&
      base.contracts.some(
        (contract) => sameContractPlan(normalizeContractPlanId(contract.planId)) === basePlanId,
      );
    const plan = base.planId
      ? await (isContractPlan
          ? this.planCatalogReadPort.getPlanForExistingContract(tenantId, schemaName, base.planId)
          : this.planCatalogReadPort.getPlanById(tenantId, schemaName, base.planId))
      : null;
    return {
      ...base,
      downloadMbps: plan?.downloadSpeedMbps ?? null,
      uploadMbps: plan?.uploadSpeedMbps ?? null,
    };
  }
}
