import type { QueryRunner } from 'typeorm';
import type { TitularWriteReference } from '../ports/titular-write-reference';
import { assertTitularWritable } from './guards/assert-titular-writable';
import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { runInTenantSchema, TenantContext } from '@iwana/db';
import { DataSource } from 'typeorm';
import { PlanCatalogReadPort } from '../../commercial/ports/plan-catalog-read.port';
import { Contract } from '../contracts/entities/contract.entity';
import { CONTRACT_PLAN_UUID_PATTERN } from '../contracts/utils/plan-installation-fee.util';
import { ContractStatus } from '../enums/contract-status.enum';
import { ExpedienteRecord } from '../expedientes/entities/expediente-record.entity';
import { Subscriber } from './entities/subscriber.entity';
import {
  SubscriberServiceContextReadPort,
  type SubscriberServiceContext,
  type SubscriberServiceContractRef,
} from '../ports/subscriber-service-context-read.port';

/** Contrato vigente; TERMINATED y ARCHIVED equivalen a «sin contrato». */
const CURRENT_STATUSES: readonly ContractStatus[] = [
  ContractStatus.ACTIVE,
  ContractStatus.DRAFT,
  ContractStatus.SUSPENDED,
];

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

  async getForSubscriber(
    subscriberId: string,
    contractId?: string,
    linkedContractId?: string,
  ): Promise<SubscriberServiceContext | null> {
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
        order: { createdAt: 'DESC', id: 'DESC' },
      });
      const expediente = subscriber.expedienteId
        ? await qr.manager.findOne(ExpedienteRecord, {
            where: { id: subscriber.expedienteId, tenantId },
            select: ['id', 'interestedPlanId'],
          })
        : null;
      // HLD MOD13 Q3 y decisión del dueño: el plan de interés solo vale sin contrato vigente.
      // La lista viene del más reciente al más antiguo.
      const current = contracts.filter((contract) => CURRENT_STATUSES.includes(contract.status));
      const chosen =
        contracts.find((contract) => contract.id === contractId) ??
        current.find((contract) => contract.id === linkedContractId) ??
        current.find((contract) => contract.status === ContractStatus.ACTIVE) ??
        current[0];
      const resolvedPlanId = chosen ? chosen.planId : expediente?.interestedPlanId;
      // Un plan heredado sin UUID queda sin plan (las columnas de red son uuid); nunca el de otro.
      const planId =
        resolvedPlanId && CONTRACT_PLAN_UUID_PATTERN.test(resolvedPlanId) ? resolvedPlanId : null;

      return {
        expedienteId: subscriber.expedienteId,
        planId,
        contractId: chosen?.id ?? null,
        contracts: contracts.map(
          (contract): SubscriberServiceContractRef => ({
            id: contract.id,
            alias: contract.alias,
            status: contract.status,
            planId: contract.planId,
            billingCycleMissing:
              contract.status === ContractStatus.DRAFT && contract.billingCycleDay == null,
          }),
        ),
      };
    });
    if (!base) return null;

    // Un plan desactivado no quita las velocidades del contrato elegido; el plan de interés, sin
    // contrato vigente, sigue sujeto a la lectura de planes disponibles.
    const plan = base.planId
      ? await (base.contractId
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
