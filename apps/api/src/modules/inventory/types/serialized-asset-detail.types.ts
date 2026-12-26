import {
  AssetLifecycleEventType,
  InventoryResponsibleType,
  SerializedAssetStatus,
  StockBalanceCondition,
  StockLocationType,
} from '@iwana/shared';
import type { SerializedAssetUsefulLife } from '@iwana/shared';
import { StockMovementKardexRecord } from '../services/stock-movement-query.service';

/** Fuente única en `@iwana/shared` (contrato A1 de equipos del suscriptor). */
export type { SerializedAssetUsefulLife, UsefulLifeStatus } from '@iwana/shared';

export interface SerializedAssetItemSummary {
  id: string;
  sku: string;
  name: string;
  categoryName: string | null;
}

export interface SerializedAssetLocationSummary {
  id: string;
  code: string;
  name: string;
  type: StockLocationType;
}

export interface SerializedAssetPurchaseOrigin {
  purchaseOrderId: string | null;
  purchaseOrderNumber: string | null;
  goodsReceiptId: string | null;
  receivedAt: Date | null;
  supplierPartyRefId: string | null;
  supplierDisplayName: string | null;
  unitCost: string | null;
}

export interface AssetLifecycleEventRecord {
  id: string;
  eventType: AssetLifecycleEventType;
  fromStatus: SerializedAssetStatus | null;
  toStatus: SerializedAssetStatus | null;
  locationId: string | null;
  locationName: string | null;
  responsibleRefId: string | null;
  actorUserId: string | null;
  notes: string | null;
  occurredAt: Date;
  stockMovementId: string | null;
}

export interface AssetLoanRecord {
  id: string;
  serializedAssetId: string;
  subscriberRefId: string;
  contractRefId: string | null;
  installedAt: Date;
  removedAt: Date | null;
  executionOrderRefId: string | null;
  stockMovementId: string | null;
  status: 'abierto' | 'cerrado';
}

export interface SerializedAssetDetailRecord {
  id: string;
  inventoryItemId: string;
  serialNumber: string | null;
  macAddress: string | null;
  assetTag: string | null;
  currentStatus: SerializedAssetStatus;
  /** `null`: equipo antiguo cuyo saldo mezcla condiciones. */
  condition: StockBalanceCondition | null;
  currentLocationId: string | null;
  currentResponsibleType: InventoryResponsibleType;
  currentResponsibleRefId: string | null;
  subscriberRefId: string | null;
  contractRefId: string | null;
  purchaseOrderRef: string | null;
  purchaseDate: string | null;
  usefulLifeMonths: number | null;
  warrantyUntil: string | null;
  createdAt: Date;
  updatedAt: Date;
  item: SerializedAssetItemSummary | null;
  currentLocation: SerializedAssetLocationSummary | null;
  purchaseOrigin: SerializedAssetPurchaseOrigin | null;
  usefulLife: SerializedAssetUsefulLife;
  lifecycle: {
    data: AssetLifecycleEventRecord[];
    total: number;
    page: number;
    limit: number;
  };
  movements: {
    data: StockMovementKardexRecord[];
    total: number;
    page: number;
    limit: number;
  };
  loans: {
    data: AssetLoanRecord[];
    total: number;
  };
}
