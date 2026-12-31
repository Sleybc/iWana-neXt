import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { StockLocation } from '@iwana/db';
import {
  InventoryResponsibleType,
  SerializedAssetStatus,
  StockLocationStatus,
  StockLocationType,
} from '@iwana/shared';

/** Bodega donde entra mercancía comprada, por orden o de mostrador. */
export async function assertActiveDestinationWithManager(
  manager: EntityManager,
  tenantId: string,
  locationId: string,
): Promise<StockLocation> {
  const location = await manager.findOne(StockLocation, { where: { id: locationId, tenantId } });
  if (!location) {
    throw new NotFoundException('La bodega destino no existe.');
  }
  if (location.status !== StockLocationStatus.ACTIVE) {
    throw new BadRequestException('La bodega destino no está activa.');
  }
  return location;
}

/** Con quién queda un equipo recién comprado: en una unidad móvil, con su responsable. */
export function resolveReceivedAssetCustody({ type, responsibleRefId }: StockLocation) {
  return type === StockLocationType.MOBILE_TECHNICIAN
    ? {
        toStatus: SerializedAssetStatus.ASSIGNED_TO_TECHNICIAN,
        currentResponsibleType: InventoryResponsibleType.TECHNICIAN,
        currentResponsibleRefId: responsibleRefId,
      }
    : {
        toStatus: SerializedAssetStatus.AVAILABLE,
        currentResponsibleType: InventoryResponsibleType.WAREHOUSE,
        currentResponsibleRefId: null,
      };
}
