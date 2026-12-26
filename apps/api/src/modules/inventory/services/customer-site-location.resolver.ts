import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { StockLocation } from '@iwana/db';
import {
  StockLocationStatus,
  StockLocationType,
  resolveNextStockLocationCode,
} from '@iwana/shared';
import { acquireLocationCodeLock } from './inventory-postgres.util';

@Injectable()
export class CustomerSiteLocationResolver {
  async findActiveWithManager(
    manager: EntityManager,
    tenantId: string,
    subscriberId: string,
  ): Promise<string | null> {
    const location = await manager.findOne(StockLocation, {
      where: {
        tenantId,
        type: StockLocationType.CUSTOMER_SITE,
        status: StockLocationStatus.ACTIVE,
        responsibleRefId: subscriberId,
      },
    });
    return location?.id ?? null;
  }

  async resolveOrCreateWithManager(
    manager: EntityManager,
    tenantId: string,
    subscriberId: string,
    label?: string,
  ): Promise<string> {
    const existing = await this.findActiveWithManager(manager, tenantId, subscriberId);

    if (existing) {
      return existing;
    }

    await acquireLocationCodeLock(manager, tenantId);
    const createdMeanwhile = await this.findActiveWithManager(manager, tenantId, subscriberId);

    if (createdMeanwhile) {
      return createdMeanwhile;
    }

    const existingCodes = await this.loadTenantLocationCodes(manager, tenantId);
    const normalizedLabel = label?.trim();
    const name =
      normalizedLabel && normalizedLabel.length > 0
        ? normalizedLabel
        : `Sitio ${subscriberId.slice(0, 8)}`;

    const created = await manager.save(
      StockLocation,
      manager.create(StockLocation, {
        tenantId,
        code: resolveNextStockLocationCode(existingCodes, StockLocationType.CUSTOMER_SITE),
        name,
        type: StockLocationType.CUSTOMER_SITE,
        status: StockLocationStatus.ACTIVE,
        responsibleRefId: subscriberId,
        maxCapacity: null,
      }),
    );

    return created.id;
  }

  private async loadTenantLocationCodes(
    manager: EntityManager,
    tenantId: string,
  ): Promise<string[]> {
    const rows = await manager
      .createQueryBuilder(StockLocation, 'location')
      .select('location.code', 'code')
      .where('location.tenant_id = :tenantId', { tenantId })
      .getRawMany<{ code: string }>();

    return rows.map((row) => row.code);
  }
}
