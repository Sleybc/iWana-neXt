import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager, QueryFailedError } from 'typeorm';
import { InventoryCategory, InventoryItem, TenantContext, runInTenantSchema } from '@iwana/db';
import {
  InventoryBarcodeType,
  InventoryItemCategory,
  InventoryItemKind,
  InventoryItemStatus,
  InventoryCategoryStatus,
  InventoryTrackingMode,
  buildCompositeSku,
  getInventoryBaseUnitCostScale,
  type ListResponse,
} from '@iwana/shared';
import { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import {
  CreateInventoryItemInput,
  CreateInventoryItemRequest,
  CreateInventoryItemSchema,
  InventoryPickerSearchQueryInput,
  InventoryPickerSearchQuerySchema,
  ListCatalogOptionsQueryInput,
  ListCatalogOptionsQuerySchema,
  ListInventoryItemsQueryInput,
  ListInventoryItemsQuerySchema,
  UpdateInventoryItemInput,
  UpdateInventoryItemSchema,
} from '../dto';
import { CommercialProductReferencePort } from '../ports/commercial-product-reference.port';
import {
  INVENTORY_EVENTS,
  type InventoryCatalogOptionRequestedEvent,
  type InventoryItemCategoryChangedEvent,
  type InventoryItemCreatedEvent,
  type InventoryItemUpdatedEvent,
} from '../events/inventory.events';
import { SupplierPartyPort } from '../ports/supplier-party.port';
import { assertCanWriteItemCosts, visibleCost } from '../utils/inventory-cost-access';
import { visibleSupplierName } from '../utils/supplier-identity-access';
import { InventoryCategoryService } from './inventory-category.service';
import { saveWithinSavepoint } from './inventory-postgres.util';
import { planningStockSql, stockProductSql } from './planning-availability';
import {
  ASSET_TERMINAL_STATUSES,
  SERIAL_COMMIT_TERMINAL_STATUSES,
} from './stock-issue-serial.constants';
import {
  assertExclusivePageCursor,
  buildCursorMeta,
  buildPageMeta,
  clampInventoryLimit,
  clampPickerSearchLimit,
  dateIdDescCursorParams,
  dateIdDescCursorWhere,
  escapePickerLikePattern,
  normalizePickerQuery,
  sliceDateIdDescPage,
  type PickerSearchResult,
} from '../../../common/pagination';
import { clampPage } from '../../../common/pagination/clamp-page';

const SKU_GENERATION_RETRY_LIMIT = 3;

type UniqueConstraintDriverError = {
  code?: string;
  constraint?: string;
};

function isSkuUniqueViolation(
  error: unknown,
): error is QueryFailedError & { driverError: UniqueConstraintDriverError } {
  if (!(error instanceof QueryFailedError)) {
    return false;
  }

  const driverError = error.driverError as UniqueConstraintDriverError;
  return driverError.code === '23505' && driverError.constraint === 'uq_inventory_items_tenant_sku';
}

/**
 * Violación del índice único PARCIAL `(tenant_id, barcode) WHERE barcode IS NOT
 * NULL` (migración 123). La unicidad es por tenant; el catch es el respaldo de
 * carrera del pre-check explícito, que es quien da el mensaje útil.
 */
function isBarcodeUniqueViolation(
  error: unknown,
): error is QueryFailedError & { driverError: UniqueConstraintDriverError } {
  if (!(error instanceof QueryFailedError)) {
    return false;
  }

  const driverError = error.driverError as UniqueConstraintDriverError;
  return (
    driverError.code === '23505' && driverError.constraint === 'uq_inventory_items_tenant_barcode'
  );
}

/**
 * Mensaje de colisión ÚTIL (PRD §11.5.2, CA-F4-02): identifica el artículo que
 * ya usa el código, para que el operador no tenga que buscarlo a mano.
 */
function buildBarcodeConflictMessage(barcode: string, owner: InventoryItem): string {
  return `El código de barras ${barcode} ya está asignado al artículo ${owner.sku} (${owner.name}). Indica otro código o deja el campo vacío.`;
}

/**
 * Fase S2 · CA-S2-03 (copy aprobado G1, spec §A5.3): mensaje accionable que
 * dirige a regularizar con salidas o ajustes — la recepción no vacía saldo.
 */
const changeWithStockBlockedMessage = (field: string) =>
  `Este producto tiene saldo en bodega o activos registrados, así que no permite cambiar su ${field}. Regulariza con salidas o ajustes y vuelve a intentarlo.`;

/** Los costos van en `null` para quien no tiene `inventory.costs.read`. */
export interface InventoryItemResponse {
  id: string;
  tenantId: string;
  sku: string;
  name: string;
  description: string | null;
  brand: string | null;
  model: string | null;
  itemKind: InventoryItemKind;
  category: InventoryItemCategory;
  categoryId: string;
  categoryName: string;
  categoryCode: string;
  trackingMode: InventoryTrackingMode;
  unitOfMeasure: string;
  baseCost: string | null;
  minimumStock: string;
  purchasable: boolean;
  inventoryControlled: boolean;
  assetControlled: boolean;
  preferredSupplierRefId: string | null;
  supplierSku: string | null;
  purchaseUnitOfMeasure: string | null;
  purchaseToBaseUomFactor: string | null;
  standardCost: string | null;
  lastPurchaseCost: string | null;
  averageCost: string | null;
  reorderPoint: string;
  targetStock: string;
  minimumOrderQty: string | null;
  orderMultiple: string | null;
  leadTimeDays: number | null;
  usefulLifeMonths: number | null;
  commercialReferenceId: string | null;
  barcode: string | null;
  barcodeType: InventoryBarcodeType | null;
  status: InventoryItemStatus;
  createdAt: Date;
  updatedAt: Date;
}

export interface InventoryCatalogOption {
  id: string;
  sku: string;
  name: string;
  categoryId: string;
  categoryName: string;
  categoryCode: string;
  category: InventoryItemCategory;
  itemKind: InventoryItemKind;
  unitOfMeasure: string;
  purchaseUnitOfMeasure: string | null;
  standardCost: string | null;
  preferredSupplierRefId: string | null;
  preferredSupplierName: string | null;
  supplierSku: string | null;
}

function legacyCategoryFromCode(code: string): InventoryItemCategory {
  if (Object.values(InventoryItemCategory).includes(code as InventoryItemCategory)) {
    return code as InventoryItemCategory;
  }

  return InventoryItemCategory.OTHER;
}

function mapItemToResponse(
  item: InventoryItem,
  category: InventoryCategory,
  canReadCosts: boolean,
): InventoryItemResponse {
  return {
    id: item.id,
    tenantId: item.tenantId,
    sku: item.sku,
    name: item.name,
    description: item.description,
    brand: item.brand,
    model: item.model,
    itemKind: item.itemKind,
    category: item.category,
    categoryId: item.categoryId,
    categoryName: category.name,
    categoryCode: category.code,
    trackingMode: item.trackingMode,
    unitOfMeasure: item.unitOfMeasure,
    baseCost: visibleCost(item.baseCost, canReadCosts),
    minimumStock: item.minimumStock,
    purchasable: item.purchasable,
    inventoryControlled: item.inventoryControlled,
    assetControlled: item.assetControlled,
    preferredSupplierRefId: item.preferredSupplierRefId,
    supplierSku: item.supplierSku,
    purchaseUnitOfMeasure: item.purchaseUnitOfMeasure,
    purchaseToBaseUomFactor: item.purchaseToBaseUomFactor,
    standardCost: visibleCost(item.standardCost, canReadCosts),
    lastPurchaseCost: visibleCost(item.lastPurchaseCost, canReadCosts),
    averageCost: visibleCost(item.averageCost, canReadCosts),
    reorderPoint: item.reorderPoint,
    targetStock: item.targetStock,
    minimumOrderQty: item.minimumOrderQty,
    orderMultiple: item.orderMultiple,
    leadTimeDays: item.leadTimeDays,
    usefulLifeMonths: item.usefulLifeMonths,
    commercialReferenceId: item.commercialReferenceId,
    barcode: item.barcode,
    barcodeType: item.barcodeType,
    status: item.status,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  };
}

function formatOptionalNumeric(value: number | null | undefined): string | null {
  if (value === null || value === undefined) {
    return null;
  }

  return value.toFixed(4).replace(/\.?0+$/, '') || '0';
}

function formatMoney(value: number | null | undefined, fallback = 0, scale = 2): string {
  return (value ?? fallback).toFixed(scale);
}

function mapCreateInputToEntity(
  tenantId: string,
  validated: CreateInventoryItemInput,
  category: InventoryCategory,
): Partial<InventoryItem> {
  const assetControlled =
    validated.assetControlled ??
    (validated.trackingMode === InventoryTrackingMode.SERIALIZED ||
      validated.trackingMode === InventoryTrackingMode.FIXED_ASSET);
  const costScale = getInventoryBaseUnitCostScale(
    validated.unitOfMeasure,
    validated.purchaseUnitOfMeasure ?? validated.unitOfMeasure,
  );

  return {
    tenantId,
    sku: validated.sku,
    name: validated.name,
    description: validated.description ?? null,
    brand: validated.brand ?? null,
    model: validated.model ?? null,
    itemKind: validated.itemKind,
    categoryId: category.id,
    category: validated.category ?? legacyCategoryFromCode(category.code),
    trackingMode: validated.trackingMode,
    unitOfMeasure: validated.unitOfMeasure,
    baseCost: formatMoney(validated.baseCost, 0, costScale),
    minimumStock: formatMoney(validated.minimumStock),
    purchasable: validated.purchasable,
    inventoryControlled: validated.inventoryControlled,
    assetControlled,
    preferredSupplierRefId: validated.preferredSupplierRefId ?? null,
    supplierSku: validated.supplierSku ?? null,
    purchaseUnitOfMeasure: validated.purchaseUnitOfMeasure ?? null,
    purchaseToBaseUomFactor: formatOptionalNumeric(validated.purchaseToBaseUomFactor),
    standardCost: formatMoney(validated.standardCost, 0, costScale),
    lastPurchaseCost:
      validated.lastPurchaseCost === null || validated.lastPurchaseCost === undefined
        ? null
        : formatMoney(validated.lastPurchaseCost, 0, costScale),
    averageCost: formatMoney(validated.averageCost, 0, costScale),
    reorderPoint: formatMoney(validated.reorderPoint),
    targetStock: formatMoney(validated.targetStock),
    minimumOrderQty:
      validated.minimumOrderQty === null || validated.minimumOrderQty === undefined
        ? null
        : formatMoney(validated.minimumOrderQty),
    orderMultiple:
      validated.orderMultiple === null || validated.orderMultiple === undefined
        ? null
        : formatMoney(validated.orderMultiple),
    leadTimeDays: validated.leadTimeDays ?? null,
    usefulLifeMonths: validated.usefulLifeMonths ?? null,
    commercialReferenceId: validated.commercialReferenceId ?? null,
    barcode: validated.barcode ?? null,
    barcodeType: validated.barcodeType ?? null,
    status: validated.status,
  };
}

function mapUpdateInputToEntity(
  validated: UpdateInventoryItemInput,
  category?: InventoryCategory,
  current?: InventoryItem,
): Partial<InventoryItem> {
  const patch: Partial<InventoryItem> = {};
  const baseCode = validated.unitOfMeasure ?? current?.unitOfMeasure ?? 'UNIT';
  const purchaseCode =
    validated.purchaseUnitOfMeasure !== undefined
      ? (validated.purchaseUnitOfMeasure ?? baseCode)
      : (current?.purchaseUnitOfMeasure ?? baseCode);
  const costScale = getInventoryBaseUnitCostScale(baseCode, purchaseCode);

  if (validated.name !== undefined) patch.name = validated.name;
  if (validated.description !== undefined) patch.description = validated.description ?? null;
  if (validated.brand !== undefined) patch.brand = validated.brand ?? null;
  if (validated.model !== undefined) patch.model = validated.model ?? null;
  if (validated.itemKind !== undefined) patch.itemKind = validated.itemKind;
  if (category) {
    patch.categoryId = category.id;
    patch.category = validated.category ?? legacyCategoryFromCode(category.code);
  } else if (validated.category !== undefined) {
    patch.category = validated.category;
  }
  if (validated.trackingMode !== undefined) patch.trackingMode = validated.trackingMode;
  if (validated.unitOfMeasure !== undefined) patch.unitOfMeasure = validated.unitOfMeasure;
  if (validated.baseCost !== undefined)
    patch.baseCost = formatMoney(validated.baseCost, 0, costScale);
  if (validated.minimumStock !== undefined)
    patch.minimumStock = formatMoney(validated.minimumStock);
  if (validated.purchasable !== undefined) patch.purchasable = validated.purchasable;
  if (validated.inventoryControlled !== undefined) {
    patch.inventoryControlled = validated.inventoryControlled;
  }
  if (validated.assetControlled !== undefined) patch.assetControlled = validated.assetControlled;
  if (validated.preferredSupplierRefId !== undefined) {
    patch.preferredSupplierRefId = validated.preferredSupplierRefId ?? null;
  }
  if (validated.supplierSku !== undefined) patch.supplierSku = validated.supplierSku ?? null;
  if (validated.purchaseUnitOfMeasure !== undefined) {
    patch.purchaseUnitOfMeasure = validated.purchaseUnitOfMeasure ?? null;
  }
  if (validated.purchaseToBaseUomFactor !== undefined) {
    patch.purchaseToBaseUomFactor = formatOptionalNumeric(validated.purchaseToBaseUomFactor);
  }
  if (validated.standardCost !== undefined)
    patch.standardCost = formatMoney(validated.standardCost, 0, costScale);
  if (validated.lastPurchaseCost !== undefined) {
    patch.lastPurchaseCost =
      validated.lastPurchaseCost === null
        ? null
        : formatMoney(validated.lastPurchaseCost, 0, costScale);
  }
  if (validated.averageCost !== undefined) {
    patch.averageCost = formatMoney(validated.averageCost, 0, costScale);
  }
  if (validated.reorderPoint !== undefined)
    patch.reorderPoint = formatMoney(validated.reorderPoint);
  if (validated.targetStock !== undefined) patch.targetStock = formatMoney(validated.targetStock);
  if (validated.minimumOrderQty !== undefined) {
    patch.minimumOrderQty =
      validated.minimumOrderQty === null ? null : formatMoney(validated.minimumOrderQty);
  }
  if (validated.orderMultiple !== undefined) {
    patch.orderMultiple =
      validated.orderMultiple === null ? null : formatMoney(validated.orderMultiple);
  }
  if (validated.leadTimeDays !== undefined) patch.leadTimeDays = validated.leadTimeDays ?? null;
  if (validated.usefulLifeMonths !== undefined) {
    patch.usefulLifeMonths = validated.usefulLifeMonths ?? null;
  }
  if (validated.commercialReferenceId !== undefined) {
    patch.commercialReferenceId = validated.commercialReferenceId ?? null;
  }
  if (validated.barcode !== undefined) patch.barcode = validated.barcode ?? null;
  if (validated.barcodeType !== undefined) {
    patch.barcodeType = validated.barcodeType ?? null;
  }
  if (validated.status !== undefined) patch.status = validated.status;

  return patch;
}

@Injectable()
export class InventoryItemService {
  private readonly logger = new Logger(InventoryItemService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly eventEmitter: EventEmitter2,
    private readonly supplierPartyPort: SupplierPartyPort,
    private readonly inventoryCategoryService: InventoryCategoryService,
    private readonly commercialProductReferencePort: CommercialProductReferencePort,
  ) {}

  private async resolveCategoryForCreate(
    validated: CreateInventoryItemInput,
  ): Promise<InventoryCategory> {
    if (validated.categoryId) {
      return this.inventoryCategoryService.resolveCategoryForItem(validated.categoryId);
    }

    const { tenantId, schemaName } = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const category = await qr.manager.findOne(InventoryCategory, {
        where: { tenantId, code: validated.category! },
      });

      if (!category) {
        throw new BadRequestException('La categoria indicada no existe.');
      }

      if (category.status !== InventoryCategoryStatus.ACTIVE) {
        throw new BadRequestException('No se puede asignar una categoria inactiva.');
      }

      return category;
    });
  }

  private async resolveCategoryForUpdate(
    validated: UpdateInventoryItemInput,
    existing: InventoryItem,
  ): Promise<InventoryCategory | undefined> {
    if (validated.categoryId) {
      return this.inventoryCategoryService.resolveCategoryForItem(validated.categoryId);
    }

    if (validated.category) {
      const { tenantId, schemaName } = TenantContext.getOrThrow();

      return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
        const category = await qr.manager.findOne(InventoryCategory, {
          where: { tenantId, code: validated.category! },
        });

        if (!category) {
          throw new BadRequestException('La categoria indicada no existe.');
        }

        if (category.status !== InventoryCategoryStatus.ACTIVE) {
          throw new BadRequestException('No se puede asignar una categoria inactiva.');
        }

        return category;
      });
    }

    return undefined;
  }

  private async loadCategoryMap(categoryIds: string[]): Promise<Map<string, InventoryCategory>> {
    const uniqueIds = [...new Set(categoryIds.filter(Boolean))];
    if (uniqueIds.length === 0) {
      return new Map();
    }

    const { tenantId, schemaName } = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const categories = await qr.manager
        .createQueryBuilder(InventoryCategory, 'category')
        .where('category.tenant_id = :tenantId', { tenantId })
        .andWhere('category.id IN (:...ids)', { ids: uniqueIds })
        .getMany();

      return new Map(categories.map((category) => [category.id, category]));
    });
  }

  private async resolveSupplierNames(
    refIds: Array<string | null | undefined>,
    canReadNaturalSupplier: boolean,
  ): Promise<Map<string, string>> {
    const uniqueIds = [...new Set(refIds.filter((id): id is string => Boolean(id)))];
    if (uniqueIds.length === 0) {
      return new Map();
    }

    const entries = await Promise.all(
      uniqueIds.map(async (partyRefId) => {
        const summary = await this.supplierPartyPort.getSupplierSummary(partyRefId);
        const name = visibleSupplierName(summary, canReadNaturalSupplier);
        return name !== null ? ([partyRefId, name] as const) : null;
      }),
    );

    return new Map(entries.filter((entry): entry is readonly [string, string] => entry !== null));
  }

  private emitItemCreated(item: InventoryItem, actor: JwtPayload): void {
    const payload: InventoryItemCreatedEvent = {
      tenantId: item.tenantId,
      inventoryItemId: item.id,
      actorUserId: actor.sub,
      sku: item.sku,
      operation: 'create',
    };

    this.logger.log({
      msg: 'inventory.item-created',
      tenantId: payload.tenantId,
      inventoryItemId: payload.inventoryItemId,
      actorUserId: payload.actorUserId,
      operation: payload.operation,
    });
    this.eventEmitter.emit(INVENTORY_EVENTS.ITEM_CREATED, payload);
  }

  private emitItemUpdated(item: InventoryItem, actor: JwtPayload): void {
    const payload: InventoryItemUpdatedEvent = {
      tenantId: item.tenantId,
      inventoryItemId: item.id,
      actorUserId: actor.sub,
      sku: item.sku,
      operation: 'update',
    };

    this.logger.log({
      msg: 'inventory.item-updated',
      tenantId: payload.tenantId,
      inventoryItemId: payload.inventoryItemId,
      actorUserId: payload.actorUserId,
      operation: payload.operation,
    });
    this.eventEmitter.emit(INVENTORY_EVENTS.ITEM_UPDATED, payload);
  }

  private emitItemCategoryChanged(
    item: InventoryItem,
    actor: JwtPayload,
    categoryId: string,
  ): void {
    const payload: InventoryItemCategoryChangedEvent = {
      tenantId: item.tenantId,
      inventoryItemId: item.id,
      categoryId,
      actorUserId: actor.sub,
      operation: 'item-category-changed',
    };

    this.logger.log({
      msg: 'inventory.item-category-changed',
      tenantId: payload.tenantId,
      inventoryItemId: payload.inventoryItemId,
      categoryId: payload.categoryId,
      actorUserId: payload.actorUserId,
      operation: payload.operation,
    });
    this.eventEmitter.emit(INVENTORY_EVENTS.ITEM_CATEGORY_CHANGED, payload);
  }

  private emitCatalogOptionsRequested(
    tenantId: string,
    actor: JwtPayload,
    search: string | undefined,
    resultCount: number,
  ): void {
    const payload: InventoryCatalogOptionRequestedEvent = {
      tenantId,
      actorUserId: actor.sub,
      ...(search ? { search } : {}),
      resultCount,
      operation: 'catalog-options',
    };

    this.logger.log({
      msg: 'inventory.catalog-option-requested',
      tenantId: payload.tenantId,
      actorUserId: payload.actorUserId,
      resultCount: payload.resultCount,
      operation: payload.operation,
    });
    this.eventEmitter.emit(INVENTORY_EVENTS.CATALOG_OPTION_REQUESTED, payload);
  }

  /**
   * Lista ítems con paginación híbrida (ADR-064/065 Ola 6).
   * Orden: createdAt DESC, id DESC. `total` = conjunto filtrado; cursor aplica después del filtro.
   * `page` y `cursor` excluyentes; sin ambos = primera página keyset.
   */
  async list(
    query: ListInventoryItemsQueryInput,
    canReadCosts = false,
  ): Promise<ListResponse<InventoryItemResponse>> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const validated = ListInventoryItemsQuerySchema.parse(query);
    assertExclusivePageCursor(validated);
    const limit = clampInventoryLimit(validated.limit);
    const usePage = validated.page !== undefined;
    const page = usePage ? clampPage(validated.page!, limit).page : 1;

    const { items, total } = await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const qb = qr.manager
        .createQueryBuilder(InventoryItem, 'item')
        .where('item.tenant_id = :tenantId', { tenantId });

      if (validated.search) {
        const term = `%${validated.search.toLowerCase()}%`;
        // La búsqueda del catálogo también localiza por código de barras
        // (RF-CAT-15, CA-F4-04).
        qb.andWhere(
          "(LOWER(item.sku) LIKE :term OR LOWER(item.name) LIKE :term OR LOWER(COALESCE(item.brand, '')) LIKE :term OR LOWER(COALESCE(item.model, '')) LIKE :term OR LOWER(COALESCE(item.barcode, '')) LIKE :term)",
          { term },
        );
      }

      if (validated.categoryId) {
        qb.andWhere('item.category_id = :categoryId', { categoryId: validated.categoryId });
      } else if (validated.category) {
        qb.andWhere('item.category = :category', { category: validated.category });
      }

      if (validated.itemKind) {
        qb.andWhere('item.item_kind = :itemKind', { itemKind: validated.itemKind });
      }

      if (validated.trackingMode) {
        qb.andWhere('item.tracking_mode = :trackingMode', { trackingMode: validated.trackingMode });
      }

      if (validated.status) {
        qb.andWhere('item.status = :status', { status: validated.status });
      }

      if (validated.purchasable !== undefined) {
        qb.andWhere('item.purchasable = :purchasable', { purchasable: validated.purchasable });
      }

      if (validated.preferredSupplierRefId) {
        qb.andWhere('item.preferred_supplier_ref_id = :preferredSupplierRefId', {
          preferredSupplierRefId: validated.preferredSupplierRefId,
        });
      }

      if (validated.commercialReferenceId) {
        qb.andWhere('item.commercial_reference_id = :commercialReferenceId', {
          commercialReferenceId: validated.commercialReferenceId,
        });
      }

      if (validated.belowMinimum === true) {
        const locationFilter = validated.stockLocationId
          ? 'WHERE bal.location_id = :stockLocationId'
          : '';
        if (validated.stockLocationId) {
          qb.setParameter('stockLocationId', validated.stockLocationId);
        }
        // El disponible se calcula una vez para todos los productos: correlacionado por fila
        // recorrería los equipos «En pruebas» una vez por producto.
        qb.andWhere(`item.id IN (
          SELECT candidate.id
          FROM inventory_items candidate
          LEFT JOIN (
            SELECT bal.item_id, SUM(bal.available) AS available, SUM(bal.on_hand) AS on_hand
            FROM (${planningStockSql(':tenantId')}) bal
            ${locationFilter}
            GROUP BY bal.item_id
          ) planning ON planning.item_id = candidate.id
          WHERE candidate.tenant_id = :tenantId
            AND candidate.inventory_controlled
            AND ${stockProductSql('candidate', 'planning.on_hand')}
            AND (COALESCE(planning.available, 0) <= 0
              OR COALESCE(planning.available, 0) < candidate.minimum_stock::numeric)
        )`);
      }

      const totalCount = await qb.clone().getCount();

      qb.orderBy('item.created_at', 'DESC').addOrderBy('item.id', 'DESC');

      if (usePage) {
        const rows = await qb
          .skip((page - 1) * limit)
          .take(limit)
          .getMany();
        return { items: rows, total: totalCount };
      }

      if (validated.cursor) {
        qb.andWhere(
          dateIdDescCursorWhere('inventory_items', 'item', 'created_at'),
          dateIdDescCursorParams(validated.cursor),
        );
      }

      const rows = await qb.take(limit + 1).getMany();

      return { items: rows, total: totalCount };
    });

    const sliced = usePage
      ? { data: items, nextCursor: null as string | null }
      : sliceDateIdDescPage(items, limit, (row) => row.createdAt);

    const categoryMap = await this.loadCategoryMap(sliced.data.map((item) => item.categoryId));

    const data = sliced.data.map((item) => {
      const category = categoryMap.get(item.categoryId);
      if (!category) {
        throw new NotFoundException('No se pudo resolver la categoria del producto.');
      }

      return mapItemToResponse(item, category, canReadCosts);
    });

    if (usePage) {
      return {
        data,
        meta: buildPageMeta({
          total,
          page,
          limit,
          randomAccess: true,
          sortableFields: [],
        }),
      };
    }

    return {
      data,
      meta: buildCursorMeta({
        nextCursor: sliced.nextCursor,
        total,
        limit,
        randomAccess: true,
      }),
    };
  }

  /**
   * Lookup typeahead E-4 para pickers de ítems de inventario.
   * Label = nombre; sublabel = SKU (sin enums crudos).
   */
  async searchForPicker(query: InventoryPickerSearchQueryInput): Promise<PickerSearchResult> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const validated = InventoryPickerSearchQuerySchema.parse(query);
    const limit = clampPickerSearchLimit(validated.limit);
    const q = normalizePickerQuery(validated.q);

    if (!q) {
      return { data: [], total: 0 };
    }

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const like = `%${escapePickerLikePattern(q.toLowerCase())}%`;
      const qb = qr.manager
        .createQueryBuilder(InventoryItem, 'item')
        .where('item.tenant_id = :tenantId', { tenantId })
        .andWhere(
          "(LOWER(item.sku) LIKE :like ESCAPE '\\' OR LOWER(item.name) LIKE :like ESCAPE '\\' OR LOWER(COALESCE(item.brand, '')) LIKE :like ESCAPE '\\' OR LOWER(COALESCE(item.model, '')) LIKE :like ESCAPE '\\' OR LOWER(COALESCE(item.barcode, '')) LIKE :like ESCAPE '\\')",
          { like },
        );

      if (validated.status) {
        qb.andWhere('item.status = :status', { status: validated.status });
      }

      const total = await qb.clone().getCount();
      const rows = await qb
        .orderBy('item.name', 'ASC')
        .addOrderBy('item.id', 'ASC')
        .take(limit)
        .getMany();

      return {
        data: rows.map((item) => ({
          id: item.id,
          label: item.name,
          sublabel: `SKU ${item.sku}`,
        })),
        total,
      };
    });
  }

  async getById(id: string, canReadCosts = false): Promise<InventoryItemResponse> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();

    const item = await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const found = await qr.manager.findOne(InventoryItem, {
        where: { id, tenantId },
      });

      if (!found) {
        throw new NotFoundException('El articulo de inventario solicitado no existe.');
      }

      return found;
    });

    const categoryMap = await this.loadCategoryMap([item.categoryId]);
    const category = categoryMap.get(item.categoryId);

    if (!category) {
      throw new NotFoundException('No se pudo resolver la categoria del producto.');
    }

    return mapItemToResponse(item, category, canReadCosts);
  }

  async create(
    input: CreateInventoryItemRequest,
    actor: JwtPayload,
    canReadCosts = false,
  ): Promise<InventoryItemResponse> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const validated = CreateInventoryItemSchema.parse(input);
    assertCanWriteItemCosts(validated, canReadCosts);
    await this.assertCommercialReferenceValid(validated.commercialReferenceId);
    const category = await this.resolveCategoryForCreate(validated);

    const item = await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      // Unicidad por tenant del código de barras (CA-F4-02): pre-check con
      // mensaje que identifica el artículo que ya lo usa.
      if (validated.barcode) {
        const barcodeOwner = await qr.manager.findOne(InventoryItem, {
          where: { tenantId, barcode: validated.barcode },
        });

        if (barcodeOwner) {
          throw new ConflictException(buildBarcodeConflictMessage(validated.barcode, barcodeOwner));
        }
      }

      if (validated.sku) {
        const existing = await qr.manager.findOne(InventoryItem, {
          where: {
            tenantId,
            sku: validated.sku,
          },
        });

        if (existing) {
          throw new ConflictException('Ya existe un producto con ese SKU.');
        }

        try {
          return await saveWithinSavepoint(qr.manager, () =>
            qr.manager.save(
              InventoryItem,
              qr.manager.create(
                InventoryItem,
                mapCreateInputToEntity(tenantId, validated, category),
              ),
            ),
          );
        } catch (error) {
          if (isSkuUniqueViolation(error)) {
            throw new ConflictException('Ya existe un producto con ese SKU.');
          }
          if (isBarcodeUniqueViolation(error)) {
            throw await this.barcodeConflictOrFail(qr.manager, tenantId, validated.barcode!);
          }
          throw error;
        }
      }

      for (let attempt = 0; attempt < SKU_GENERATION_RETRY_LIMIT; attempt += 1) {
        const generatedSku = await this.nextFreeSku(
          qr.manager,
          tenantId,
          category.codePrefix,
          validated,
        );
        const inputWithSku: CreateInventoryItemInput = { ...validated, sku: generatedSku };

        try {
          return await saveWithinSavepoint(qr.manager, () =>
            qr.manager.save(
              InventoryItem,
              qr.manager.create(
                InventoryItem,
                mapCreateInputToEntity(tenantId, inputWithSku, category),
              ),
            ),
          );
        } catch (error) {
          // El código de barras no cambia entre intentos: una colisión no se
          // resuelve reintentando con otro SKU.
          if (isBarcodeUniqueViolation(error)) {
            throw await this.barcodeConflictOrFail(qr.manager, tenantId, validated.barcode!);
          }

          if (attempt === SKU_GENERATION_RETRY_LIMIT - 1 && isSkuUniqueViolation(error)) {
            throw new ConflictException('No fue posible generar un SKU único para el producto.');
          }

          if (!isSkuUniqueViolation(error)) {
            throw error;
          }
        }
      }

      throw new ConflictException('No fue posible generar un SKU único para el producto.');
    });

    this.emitItemCreated(item, actor);
    return mapItemToResponse(item, category, canReadCosts);
  }

  /** El SKU base o, si está ocupado, su primer sufijo libre. */
  private async nextFreeSku(
    manager: EntityManager,
    tenantId: string,
    codePrefix: string,
    input: CreateInventoryItemInput,
  ): Promise<string> {
    const candidate = (suffix: number) =>
      buildCompositeSku(
        {
          categoryCodePrefix: codePrefix,
          itemKind: input.itemKind,
          name: input.name,
          brand: input.brand,
          model: input.model,
        },
        suffix,
      );
    const rows = await manager
      .createQueryBuilder(InventoryItem, 'item')
      .select('item.sku', 'sku')
      .where('item.tenant_id = :tenantId', { tenantId })
      .andWhere('item.sku LIKE :base', { base: `${candidate(0)}%` })
      .getRawMany<{ sku: string }>();
    const taken = new Set(rows.map((row) => row.sku));

    let suffix = 0;
    while (taken.has(candidate(suffix))) suffix += 1;
    return candidate(suffix);
  }

  /**
   * Respaldo de carrera para la colisión de código de barras: busca al artículo
   * que ya lo usa y lanza 409 con mensaje útil. Si el dueño ya no existe
   * (borrado concurrente), degrada a un mensaje sin artículo identificado.
   */
  private async barcodeConflictOrFail(
    manager: EntityManager,
    tenantId: string,
    barcode: string,
  ): Promise<ConflictException> {
    const owner = await manager.findOne(InventoryItem, {
      where: { tenantId, barcode },
    });

    if (!owner) {
      return new ConflictException(
        `El código de barras ${barcode} ya está en uso por otro artículo.`,
      );
    }

    return new ConflictException(buildBarcodeConflictMessage(barcode, owner));
  }

  async update(
    id: string,
    input: UpdateInventoryItemInput,
    actor: JwtPayload,
    canReadCosts = false,
  ): Promise<InventoryItemResponse> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const validated = UpdateInventoryItemSchema.parse(input);
    assertCanWriteItemCosts(validated, canReadCosts);
    await this.assertCommercialReferenceValid(validated.commercialReferenceId);

    const result = await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const existing = await qr.manager.findOne(InventoryItem, {
        where: { id, tenantId },
      });

      if (!existing) {
        throw new NotFoundException('El articulo de inventario solicitado no existe.');
      }

      // Fase S2 (CA-S2-03): el cambio de Control de material redefine cómo se
      // despacha el producto. Con saldo en bodega o activos registrados, la
      // decisión exige regularizar primero (salidas o ajustes): la otra vía
      // hacia el estado contradictorio que A1 cierra en el alta/edición.
      if (
        validated.trackingMode !== undefined &&
        validated.trackingMode !== existing.trackingMode
      ) {
        await this.assertChangeAllowedWithStock(qr.manager, tenantId, id, 'Control de material');
      }

      // Los saldos no se convierten: con otra unidad base, el mismo número diría otra cantidad.
      if (
        validated.unitOfMeasure !== undefined &&
        validated.unitOfMeasure !== existing.unitOfMeasure
      ) {
        await this.assertChangeAllowedWithStock(qr.manager, tenantId, id, 'Unidad de medida');
      }

      const category = await this.resolveCategoryForUpdate(validated, existing);

      // Unicidad por tenant del código de barras (CA-F4-02): si el update fija
      // un código que ya usa OTRO artículo, se rechaza identificando al dueño.
      // Editable tras la creación (PRD §11 regla 6); limpiar el par es válido.
      if (validated.barcode) {
        const barcodeOwner = await qr.manager.findOne(InventoryItem, {
          where: { tenantId, barcode: validated.barcode },
        });

        if (barcodeOwner && barcodeOwner.id !== existing.id) {
          throw new ConflictException(buildBarcodeConflictMessage(validated.barcode, barcodeOwner));
        }
      }

      const mergedForValidation = {
        ...existing,
        ...validated,
        categoryId: category?.id ?? existing.categoryId,
        category: validated.category ?? existing.category,
        // Fase S2 (ajuste G1): el cruce itemKind ↔ trackingMode del esquema de
        // creación exige que itemKind participe en la visión fusionada; sin él
        // la regla cruzada nunca dispararía en edición.
        itemKind: validated.itemKind ?? existing.itemKind,
        trackingMode: validated.trackingMode ?? existing.trackingMode,
        assetControlled: validated.assetControlled ?? existing.assetControlled,
        purchaseUnitOfMeasure:
          validated.purchaseUnitOfMeasure !== undefined
            ? validated.purchaseUnitOfMeasure
            : existing.purchaseUnitOfMeasure,
        purchaseToBaseUomFactor:
          validated.purchaseToBaseUomFactor !== undefined
            ? validated.purchaseToBaseUomFactor
            : existing.purchaseToBaseUomFactor
              ? Number(existing.purchaseToBaseUomFactor)
              : null,
        reorderPoint:
          validated.reorderPoint !== undefined
            ? validated.reorderPoint
            : Number(existing.reorderPoint),
        // S2.1 · B3: la pareja barcode/barcodeType participa en la visión
        // fusionada; sin ella la regla F4 (uno sin el otro se rechaza) nunca
        // dispararía en edición aunque el update la deje inconsistente.
        barcode: validated.barcode !== undefined ? validated.barcode : existing.barcode,
        barcodeType:
          validated.barcodeType !== undefined ? validated.barcodeType : existing.barcodeType,
      };

      const validation = CreateInventoryItemSchema.safeParse({
        sku: mergedForValidation.sku,
        name: mergedForValidation.name,
        categoryId: mergedForValidation.categoryId,
        category: mergedForValidation.category,
        itemKind: mergedForValidation.itemKind,
        trackingMode: mergedForValidation.trackingMode,
        unitOfMeasure: mergedForValidation.unitOfMeasure,
        assetControlled: mergedForValidation.assetControlled,
        purchaseUnitOfMeasure: mergedForValidation.purchaseUnitOfMeasure,
        purchaseToBaseUomFactor: mergedForValidation.purchaseToBaseUomFactor,
        reorderPoint: mergedForValidation.reorderPoint,
        barcode: mergedForValidation.barcode,
        barcodeType: mergedForValidation.barcodeType,
      });

      if (!validation.success) {
        // S2.1 · B3: se agregan TODOS los mensajes (antes solo el primero):
        // un update con cruce inválido + pareja barcode rota debe contar ambas.
        const message = validation.error.issues.map((issue) => issue.message).join(' ');
        throw new BadRequestException(message || 'Datos de articulo invalidos.');
      }

      const previousCategoryId = existing.categoryId;
      Object.assign(existing, mapUpdateInputToEntity(validated, category, existing));
      let saved: InventoryItem;
      try {
        saved = await saveWithinSavepoint(qr.manager, () =>
          qr.manager.save(InventoryItem, existing),
        );
      } catch (error) {
        if (isBarcodeUniqueViolation(error) && validated.barcode) {
          throw await this.barcodeConflictOrFail(qr.manager, tenantId, validated.barcode);
        }
        throw error;
      }

      const resolvedCategory =
        category ??
        (await qr.manager.findOne(InventoryCategory, {
          where: { id: saved.categoryId, tenantId },
        }));

      if (!resolvedCategory) {
        throw new NotFoundException('No se pudo resolver la categoria del producto.');
      }

      return { saved, resolvedCategory, previousCategoryId };
    });

    if (result.previousCategoryId !== result.saved.categoryId) {
      this.emitItemCategoryChanged(result.saved, actor, result.saved.categoryId);
    }

    this.emitItemUpdated(result.saved, actor);
    return mapItemToResponse(result.saved, result.resolvedCategory, canReadCosts);
  }

  async delete(id: string, actor: JwtPayload): Promise<void> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();

    await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const existing = await qr.manager.findOne(InventoryItem, {
        where: { id, tenantId },
      });

      if (!existing) {
        throw new NotFoundException('El articulo de inventario solicitado no existe.');
      }

      await this.assertItemCanBeDeleted(qr.manager, tenantId, id);
      await qr.manager.delete(InventoryItem, { id, tenantId });
    });

    this.logger.log({
      msg: 'inventory.item-deleted',
      tenantId,
      inventoryItemId: id,
      actorUserId: actor.sub,
      operation: 'delete',
    });
  }

  private async assertItemCanBeDeleted(
    manager: EntityManager,
    tenantId: string,
    itemId: string,
  ): Promise<void> {
    const [flags] = (await manager.query(
      `
        SELECT
          EXISTS(SELECT 1 FROM stock_balances WHERE tenant_id = $1 AND item_id = $2) AS has_balances,
          EXISTS(SELECT 1 FROM stock_lots WHERE tenant_id = $1 AND item_id = $2) AS has_lots,
          EXISTS(
            SELECT 1 FROM serialized_assets WHERE tenant_id = $1 AND inventory_item_id = $2
          ) AS has_assets,
          EXISTS(SELECT 1 FROM purchase_order_lines WHERE tenant_id = $1 AND item_id = $2) AS has_po_lines,
          EXISTS(
            SELECT 1 FROM purchase_request_lines WHERE tenant_id = $1 AND inventory_item_id = $2
          ) AS has_request_lines,
          EXISTS(SELECT 1 FROM stock_movement_lines WHERE tenant_id = $1 AND item_id = $2) AS has_movements,
          EXISTS(SELECT 1 FROM goods_receipt_lines WHERE tenant_id = $1 AND item_id = $2) AS has_receipts,
          EXISTS(SELECT 1 FROM inventory_write_offs WHERE tenant_id = $1 AND item_id = $2) AS has_writeoffs,
          EXISTS(SELECT 1 FROM stock_issue_lines WHERE tenant_id = $1 AND item_id = $2) AS has_issues,
          EXISTS(SELECT 1 FROM stock_count_lines WHERE tenant_id = $1 AND item_id = $2) AS has_counts
      `,
      [tenantId, itemId],
    )) as Array<Record<string, boolean>>;

    if (!flags) {
      return;
    }

    if (Object.values(flags).some(Boolean)) {
      throw new BadRequestException(
        'No se puede eliminar el producto porque tiene stock, activos, movimientos, compras, salidas o conteos asociados.',
      );
    }
  }

  /**
   * Fase S2 (CA-S2-03), S2.1 · B3: bloquea el cambio de Control de material
   * o de unidad base cuando el ítem tiene saldo (> 0) en `stock_balances`, reserva comprometida
   * (> 0), activos NO terminales en `serialized_assets` o salidas abiertas que
   * lo referencian. Consulta parametrizada bajo `runInTenantSchema` — mismo
   * patrón de flags que `assertItemCanBeDeleted`.
   */
  private async assertChangeAllowedWithStock(
    manager: EntityManager,
    tenantId: string,
    itemId: string,
    field: string,
  ): Promise<void> {
    const [flags] = (await manager.query(
      `
        SELECT
          EXISTS(
            SELECT 1 FROM stock_balances
            WHERE tenant_id = $1 AND item_id = $2 AND quantity_on_hand > 0
          ) AS has_stock,
          EXISTS(
            SELECT 1 FROM serialized_assets
            WHERE tenant_id = $1 AND inventory_item_id = $2
              AND current_status NOT IN ($3, $4, $5, $6)
          ) AS has_assets,
          EXISTS(
            SELECT 1 FROM stock_balances
            WHERE tenant_id = $1 AND item_id = $2 AND quantity_reserved > 0
          ) AS has_reserved,
          EXISTS(
            SELECT 1 FROM stock_issue_lines l
            JOIN stock_issues i ON i.id = l.issue_id AND i.tenant_id = l.tenant_id
            WHERE l.tenant_id = $1 AND l.item_id = $2
              AND i.status NOT IN ($7, $8, $9)
          ) AS has_open_issues
      `,
      [tenantId, itemId, ...ASSET_TERMINAL_STATUSES, ...SERIAL_COMMIT_TERMINAL_STATUSES],
    )) as Array<Record<string, boolean>>;

    if (
      flags &&
      (flags.has_stock || flags.has_assets || flags.has_reserved || flags.has_open_issues)
    ) {
      throw new BadRequestException(changeWithStockBlockedMessage(field));
    }
  }

  async listCatalogOptions(
    query: ListCatalogOptionsQueryInput,
    actor: JwtPayload,
    canReadNaturalSupplier = false,
    canReadCosts = false,
  ): Promise<InventoryCatalogOption[]> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const validated = ListCatalogOptionsQuerySchema.parse(query);

    const items = await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const qb = qr.manager
        .createQueryBuilder(InventoryItem, 'item')
        .innerJoinAndSelect('item.inventoryCategory', 'category')
        .select([
          'item.id',
          'item.sku',
          'item.name',
          'item.category',
          'item.categoryId',
          'item.itemKind',
          'item.unitOfMeasure',
          'item.purchaseUnitOfMeasure',
          'item.standardCost',
          'item.preferredSupplierRefId',
          'item.supplierSku',
          'category.id',
          'category.name',
          'category.code',
        ])
        .where('item.tenant_id = :tenantId', { tenantId })
        .andWhere('item.status = :status', { status: InventoryItemStatus.ACTIVE })
        .andWhere('item.purchasable = TRUE')
        .orderBy('item.name', 'ASC')
        .take(100);

      if (validated.search) {
        const term = `%${validated.search.toLowerCase()}%`;
        qb.andWhere(
          "(LOWER(item.sku) LIKE :term OR LOWER(item.name) LIKE :term OR LOWER(COALESCE(item.barcode, '')) LIKE :term)",
          { term },
        );
      }

      return qb.getMany();
    });

    const supplierNames = await this.resolveSupplierNames(
      items.map((item) => item.preferredSupplierRefId),
      canReadNaturalSupplier,
    );

    const options = items.map((item) => ({
      id: item.id,
      sku: item.sku,
      name: item.name,
      categoryId: item.categoryId,
      categoryName: item.inventoryCategory.name,
      categoryCode: item.inventoryCategory.code,
      category: item.category,
      itemKind: item.itemKind,
      unitOfMeasure: item.unitOfMeasure,
      purchaseUnitOfMeasure: item.purchaseUnitOfMeasure,
      standardCost: visibleCost(item.standardCost, canReadCosts),
      preferredSupplierRefId: item.preferredSupplierRefId,
      preferredSupplierName: item.preferredSupplierRefId
        ? (supplierNames.get(item.preferredSupplierRefId) ?? null)
        : null,
      supplierSku: item.supplierSku,
    }));

    this.emitCatalogOptionsRequested(tenantId, actor, validated.search, options.length);
    return options;
  }

  private async assertCommercialReferenceValid(
    commercialReferenceId: string | null | undefined,
  ): Promise<void> {
    if (commercialReferenceId === undefined || commercialReferenceId === null) {
      return;
    }

    const reference =
      await this.commercialProductReferencePort.resolveProductReference(commercialReferenceId);

    if (!reference) {
      throw new BadRequestException(
        'La referencia comercial no existe o no corresponde a un producto adicional activo.',
      );
    }
  }
}
