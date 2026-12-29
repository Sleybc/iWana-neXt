import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, Not } from 'typeorm';
import { InventoryItem, TenantContext, runInTenantSchema } from '@iwana/db';
import {
  InventoryItemKind,
  InventoryItemStatus,
  convertPurchaseQuantityToBase,
  roundToScale,
} from '@iwana/shared';
import { SupplierPartyPort } from '../ports/supplier-party.port';
import { visibleCost } from '../utils/inventory-cost-access';
import { visibleSupplierName } from '../utils/supplier-identity-access';
import { resolveValuationUnitCost } from './inventory-costing.service';
import {
  loadPendingPurchase,
  loadPlanningAvailability,
  resolvePurchaseFactor,
} from './planning-availability';

export type ReplenishmentCriticality = 'out' | 'below-minimum' | 'below-reorder';

export interface ReplenishmentSuggestionRecord {
  itemId: string;
  itemSku: string;
  itemName: string;
  unitOfMeasure: string;
  /** Unidad en la que se compra: la que lleva la línea de la solicitud. */
  purchaseUnitOfMeasure: string;
  available: string;
  pendingPurchase: string;
  minimumStock: string;
  reorderPoint: string;
  targetStock: string;
  /** En unidad base: lo que entrará al comprar `suggestedPurchaseQty`. */
  suggestedQty: string;
  /** En unidad de compra; `null` si el producto no tiene un factor de conversión válido. */
  suggestedPurchaseQty: string | null;
  orderMultiple: string | null;
  minimumOrderQty: string | null;
  leadTimeDays: number | null;
  preferredSupplier: {
    partyRefId: string;
    displayName: string | null;
    privacyRestricted: boolean;
  } | null;
  estimatedUnitCost: string | null;
  estimatedLineValue: string | null;
  criticality: ReplenishmentCriticality;
}

interface SuggestionCandidate {
  item: InventoryItem;
  available: number;
  pending: number;
  suggestedQty: number;
  suggestedPurchaseQty: number | null;
  unitCost: number;
  criticality: ReplenishmentCriticality;
}

function toNumeric(value: string | number | null | undefined): number {
  if (typeof value === 'number') {
    return value;
  }

  if (value === null || value === undefined || value === '') {
    return 0;
  }

  return Number.parseFloat(value);
}

function toQuantity(value: number): string {
  return value.toFixed(2);
}

function resolveUnitCost(item: InventoryItem): number {
  return resolveValuationUnitCost(item);
}

function ceilToMultiple(value: number, multiple: number): number {
  if (multiple <= 0) {
    return value;
  }

  return Math.ceil(value / multiple) * multiple;
}

function resolveCriticality(available: number, minimumStock: number): ReplenishmentCriticality {
  if (available <= 0) {
    return 'out';
  }

  if (available < minimumStock) {
    return 'below-minimum';
  }

  return 'below-reorder';
}

const CRITICALITY_ORDER: Record<ReplenishmentCriticality, number> = {
  out: 0,
  'below-minimum': 1,
  'below-reorder': 2,
};

@Injectable()
export class ReplenishmentService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly supplierPartyPort: SupplierPartyPort,
  ) {}

  /**
   * Endpoint de cómputo de negocio — no aplica paginación de listado
   * (ADR-065 §Excepciones).
   *
   * Este método computa sugerencias de reabastecimiento comparando stock actual,
   * balances, PO lines abiertas y punto de reorden para TODOS los items activos.
   * Un `.take(100)` o `.limit(20)` cortaría el cómputo y devolvería resultados
   * incorrectos (falsos negativos en items que necesitan reabastecimiento).
   *
   * Si el volumen de items activos supera ~1000, migrar a un job BullMQ
   * que compute y materialice el resultado en una tabla cacheada,
   * consultada luego vía un endpoint de listado convencional con paginación.
   */
  async listSuggestions(
    canReadNaturalSupplier = false,
    canReadCosts = false,
  ): Promise<ReplenishmentSuggestionRecord[]> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();

    const candidates = await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const items = await qr.manager.find(InventoryItem, {
        where: {
          tenantId,
          purchasable: true,
          inventoryControlled: true,
          itemKind: Not(InventoryItemKind.SERVICE),
          status: InventoryItemStatus.ACTIVE,
        },
      });
      const availableByItem = await loadPlanningAvailability(qr.manager, tenantId);
      const pendingByItem = await loadPendingPurchase(qr.manager, tenantId, items);

      const result: SuggestionCandidate[] = [];

      for (const item of items) {
        const reorderPoint = toNumeric(item.reorderPoint);
        if (reorderPoint <= 0) {
          continue;
        }

        const available = availableByItem.get(item.id) ?? 0;
        const pending = pendingByItem.get(item.id) ?? 0;
        if (available + pending >= reorderPoint) {
          continue;
        }

        // Sin objetivo, o con uno menor, se repone al menos hasta el punto de reorden.
        const targetStock = Math.max(toNumeric(item.targetStock), reorderPoint);
        const moq = item.minimumOrderQty == null ? 0 : toNumeric(item.minimumOrderQty);
        const factor = resolvePurchaseFactor(item);
        const converts = factor !== null && factor !== 1;
        const needed = targetStock - (available + pending);
        // El mínimo y el múltiplo están en unidad de compra: se aplican antes de volver a la base.
        let suggestedQty = Math.max(converts ? needed / factor : needed, moq);
        if (converts) {
          suggestedQty = Math.ceil(roundToScale(suggestedQty, 6));
        }
        if (item.orderMultiple != null) {
          suggestedQty = ceilToMultiple(suggestedQty, toNumeric(item.orderMultiple));
        }
        const suggestedPurchaseQty = factor === null ? null : suggestedQty;
        if (converts) {
          suggestedQty = convertPurchaseQuantityToBase(suggestedQty, factor);
        }

        result.push({
          item,
          available,
          pending,
          suggestedQty,
          suggestedPurchaseQty,
          unitCost: resolveUnitCost(item),
          criticality: resolveCriticality(available, toNumeric(item.minimumStock)),
        });
      }

      result.sort((left, right) => {
        const byCriticality =
          CRITICALITY_ORDER[left.criticality] - CRITICALITY_ORDER[right.criticality];
        if (byCriticality !== 0) {
          return byCriticality;
        }

        const leftCoverage = (left.available + left.pending) / toNumeric(left.item.reorderPoint);
        const rightCoverage =
          (right.available + right.pending) / toNumeric(right.item.reorderPoint);
        return leftCoverage - rightCoverage;
      });

      return result;
    });

    const partyRefIds = [
      ...new Set(
        candidates
          .map((candidate) => candidate.item.preferredSupplierRefId)
          .filter((id): id is string => id != null && id.length > 0),
      ),
    ];
    const supplierSummaries = await this.supplierPartyPort.getSupplierSummariesBatch(partyRefIds);

    return candidates.map((candidate) => {
      const {
        item,
        available,
        pending,
        suggestedQty,
        suggestedPurchaseQty,
        unitCost,
        criticality,
      } = candidate;
      const estimatedLineValue = suggestedQty * unitCost;
      const preferredRefId = item.preferredSupplierRefId;
      let preferredSupplier: ReplenishmentSuggestionRecord['preferredSupplier'] = null;

      if (preferredRefId) {
        const summary = supplierSummaries.get(preferredRefId);
        preferredSupplier = {
          partyRefId: preferredRefId,
          displayName: visibleSupplierName(summary, canReadNaturalSupplier),
          privacyRestricted: summary?.privacyRestricted ?? false,
        };
      }

      return {
        itemId: item.id,
        itemSku: item.sku,
        itemName: item.name,
        unitOfMeasure: item.unitOfMeasure,
        purchaseUnitOfMeasure: item.purchaseUnitOfMeasure ?? item.unitOfMeasure,
        available: toQuantity(available),
        pendingPurchase: toQuantity(pending),
        minimumStock: toQuantity(toNumeric(item.minimumStock)),
        reorderPoint: toQuantity(toNumeric(item.reorderPoint)),
        targetStock: toQuantity(toNumeric(item.targetStock)),
        suggestedQty: toQuantity(suggestedQty),
        suggestedPurchaseQty:
          suggestedPurchaseQty === null ? null : toQuantity(suggestedPurchaseQty),
        orderMultiple:
          item.orderMultiple == null ? null : toQuantity(toNumeric(item.orderMultiple)),
        minimumOrderQty:
          item.minimumOrderQty == null ? null : toQuantity(toNumeric(item.minimumOrderQty)),
        leadTimeDays: item.leadTimeDays,
        preferredSupplier,
        estimatedUnitCost: unitCost === 0 ? null : visibleCost(toQuantity(unitCost), canReadCosts),
        // D-F2-4: sin costo conocido → null en unitario y en línea (label UI «Sin costo»)
        estimatedLineValue:
          unitCost === 0 ? null : visibleCost(toQuantity(estimatedLineValue), canReadCosts),
        criticality,
      };
    });
  }
}
