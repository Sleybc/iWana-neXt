import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { StockLocation } from '@iwana/db';
import { StockLocationStatus } from '@iwana/shared';

/** Bodega donde entra mercancía comprada, por orden o de mostrador. */
export async function assertActiveDestinationWithManager(
  manager: EntityManager,
  tenantId: string,
  locationId: string,
): Promise<void> {
  const location = await manager.findOne(StockLocation, { where: { id: locationId, tenantId } });
  if (!location) {
    throw new NotFoundException('La bodega destino no existe.');
  }
  if (location.status !== StockLocationStatus.ACTIVE) {
    throw new BadRequestException('La bodega destino no está activa.');
  }
}
