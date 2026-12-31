import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { randomUUID } from 'node:crypto';
import { DataSource, EntityManager, In, IsNull, Not } from 'typeorm';
import {
  InventoryItem,
  InventoryWriteOff,
  AssetLifecycleEvent,
  AssetLoanAssignment,
  SerializedAsset,
  StockBalance,
  StockIssueLineSerial,
  StockLocation,
  StockMovement,
  StockMovementLine,
  TenantContext,
  runInTenantSchema,
} from '@iwana/db';
import {
  AssetLifecycleEventType,
  ExecutionOrderItemAction,
  InventoryDisposition,
  InventoryItemStatus,
  InventoryResponsibleType,
  InventoryTrackingMode,
  PLANNING_UNUSABLE_CONDITIONS,
  SerializedAssetStatus,
  StockAdjustmentReason,
  StockBalanceCondition,
  StockLocationStatus,
  StockLocationType,
  StockMovementOrigin,
  WriteOffReason,
  WriteOffStatus,
  type AssetReviewResponse,
} from '@iwana/shared';
import {
  CreateStockAdjustmentInput,
  ExecutionOrderMovementInput,
  InternalConsumptionInput,
  ReturnAssetInput,
  SaleMovementInput,
  TransferStockInput,
  WriteOffAssetInput,
} from '../dto';
import type { RefurbishMaterialInput } from '../dto';
import type { FinishRepairInput, FinishTestingInput } from '../dto/asset-review.dto';
import { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { AssetLifecycleService } from './asset-lifecycle.service';
import { AssetLoanService } from './asset-loan.service';
import { CustomerSiteLocationResolver } from './customer-site-location.resolver';
import { InventoryCostingService } from './inventory-costing.service';
import { InventoryDomainEventPublisher } from './inventory-domain-event-publisher.service';
import type { ItemStockThresholdSnapshot } from './inventory-domain-event-publisher.service';
import { assertAssetCanBeWrittenOff, SerializedAssetService } from './serialized-asset.service';
import {
  StockBalanceService,
  formatInsufficientAvailableMessage,
  type StockLotAvailability,
} from './stock-balance.service';
import { acquireIdempotencyTransactionLock } from './inventory-postgres.util';
import {
  SERIAL_COMMIT_TERMINAL_STATUSES,
  SERIAL_DISPATCHABLE_STATUSES,
  SERIALIZED_TRACKING_MODES,
} from './stock-issue-serial.constants';
import {
  lockMobileUnitsWithManager,
  lockMovementTargetsWithManager,
  type MovementLockTarget,
} from './movement-locks.util';
import { acquireSequenceLock } from '../utils/sequential-number';
import { PLANNING_HELD_ASSET_STATUSES, USABLE_CONDITIONS } from './planning-availability';
import {
  DAMAGED_ASSET_MESSAGE,
  assertDeliverableMaterial,
  findDamagedAssets,
  isUnusableCondition,
  mayBeDamagedAsset,
} from './damaged-stock.util';
import { InventoryBusinessRejection } from './inventory-business-rejection';
import {
  MobileUnitConfirmationService,
  RETURN_TO_UNIT_MESSAGE,
} from './mobile-unit-confirmation.service';
import { EXECUTION_ORDER_ORIGIN_CONTEXT } from './subscriber-equipment.queries';

const MOBILE_TRANSFER_LOCATION_TYPES = new Set<StockLocationType>([
  StockLocationType.MOBILE_TECHNICIAN,
  StockLocationType.MOBILE_CREW,
]);

/** Quien recibe el material para usarlo: ahí no llega nada dañado. */
const DELIVERY_LOCATION_TYPES = new Set<StockLocationType>([
  ...MOBILE_TRANSFER_LOCATION_TYPES,
  StockLocationType.CUSTOMER_SITE,
]);

function assertDeliverableAsset(condition: StockBalanceCondition | null): void {
  if (isUnusableCondition(condition)) {
    throw new BadRequestException(`Este equipo ${DAMAGED_ASSET_MESSAGE}`);
  }
}

/** Dónde buscar el saldo de un equipo: en su condición y, si es utilizable, en las otras que lo son. */
function assetBalanceConditions(condition: StockBalanceCondition): StockBalanceCondition[] {
  return isUnusableCondition(condition)
    ? [condition]
    : [condition, ...USABLE_CONDITIONS.filter((other) => other !== condition)];
}

/** Lo dañado solo se devuelve, y después de lo utilizable (ADR-055, punto 10). */
const RETURN_CONDITIONS = [...USABLE_CONDITIONS, ...PLANNING_UNUSABLE_CONDITIONS];

function executionOrderConditions(
  disposition: InventoryDisposition,
): readonly StockBalanceCondition[] {
  return disposition === InventoryDisposition.RETURNED_TO_WAREHOUSE
    ? RETURN_CONDITIONS
    : USABLE_CONDITIONS;
}

/** Nota de un movimiento de salida; la forma de entrega es un código y queda en la salida. */
function joinNotes(...parts: Array<string | null | undefined>): string | null {
  return (
    parts
      .map((part) => part?.trim())
      .filter(Boolean)
      .join(' | ') || null
  );
}

/** Orden en que la baja toma las condiciones: por daño, primero lo dañado; si no, al final. */
function writeOffConditions(reason: WriteOffReason | null): StockBalanceCondition[] {
  const { NEW, REFURBISHED, DAMAGED } = StockBalanceCondition;
  return reason === WriteOffReason.DAMAGED
    ? [DAMAGED, REFURBISHED, NEW]
    : [NEW, REFURBISHED, DAMAGED];
}

/** Las mismas unidades salen de dañado y entran a reacondicionado, en su ubicación y lote. */
function refurbishLines({
  quantity,
  ...unit
}: Omit<StockLedgerLineInput, 'condition'>): StockLedgerLineInput[] {
  return [
    { ...unit, quantity: -quantity, condition: StockBalanceCondition.DAMAGED },
    { ...unit, quantity, condition: StockBalanceCondition.REFURBISHED },
  ];
}

function resolveWriteOffAssetStatus(reason: WriteOffReason): SerializedAssetStatus {
  if (reason === WriteOffReason.LOST || reason === WriteOffReason.STOLEN) {
    return SerializedAssetStatus.LOST;
  }

  return SerializedAssetStatus.WRITTEN_OFF;
}

/** Paso de la revisión de un equipo devuelto o dañado. */
interface AssetReviewStep {
  from: SerializedAssetStatus;
  to: SerializedAssetStatus;
  eventType: AssetLifecycleEventType;
  notes: string | null;
  wrongStatusMessage: string;
}

interface WriteOffTarget {
  itemId?: string | null | undefined;
  serializedAssetId?: string | null | undefined;
  /** Sin ubicación solo se da de baja un equipo en tránsito. */
  locationId?: string | null | undefined;
  quantity: number;
  reason: WriteOffReason;
}

interface AssetBalance {
  lotId: string | null;
  condition: StockBalanceCondition;
}

export interface StockLedgerLineInput {
  itemId: string;
  locationId: string;
  quantity: number;
  lotId?: string | null;
  serializedAssetId?: string | null;
  serialNumber?: string | null;
  unitCost?: number | null;
  condition?: StockBalanceCondition;
}

export interface StockLedgerAssetTransitionInput {
  serializedAssetId?: string | null;
  serialNumber?: string | null;
  toStatus: SerializedAssetStatus;
  currentLocationId?: string | null;
  currentResponsibleType?: InventoryResponsibleType;
  currentResponsibleRefId?: string | null;
  subscriberRefId?: string | null;
  contractRefId?: string | null;
  eventType?: AssetLifecycleEventType;
  allowExecutionOrderReversalRestore?: boolean;
}

export interface RecordStockMovementInput {
  origin: StockMovementOrigin;
  originContext: string;
  originRefId?: string | null;
  idempotencyKey: string;
  /** Huella de la petición, si quien llama la compara en sus reintentos. */
  creationRequestHash?: string | null;
  notes?: string | null;
  lines: StockLedgerLineInput[];
  assetTransitions?: StockLedgerAssetTransitionInput[];
  isReversal?: boolean;
  reversedByMovementId?: string | null;
}

export interface StockMovementResult {
  movement: StockMovement;
  lines: StockMovementLine[];
  /** `true` si el movimiento se persistió en esta llamada (no replay de idempotencia). */
  created: boolean;
}

interface ExecutionOrderLotAllocation {
  lotId: string | null;
  condition: StockBalanceCondition;
  quantity: number;
}

export interface ReverseExecutionOrderMovementInput {
  executionOrderId: string;
  reversalRequestId: string;
  originalStockMovementId: string;
  technicianCustodyId: string;
}

export interface StockIssueTransferLineInput {
  itemId: string;
  quantity: number;
  lotId?: string | null;
  serializedAssetId?: string | null;
  serialNumber?: string | null;
  condition?: StockBalanceCondition;
}

export interface RecordStockIssueTransferWithManagerInput {
  sourceLocationId: string;
  destinationLocationId: string;
  idempotencyKey: string;
  originRefId?: string | null;
  handoffNotes?: string | null;
  notes?: string | null;
  lines: StockIssueTransferLineInput[];
}

export interface RecordStockIssueSaleWithManagerInput {
  locationId: string;
  commercialRefId: string;
  idempotencyKey: string;
  notes?: string | null;
  lines: Array<
    Omit<StockIssueTransferLineInput, 'quantity'> & {
      quantity: number;
    }
  >;
}

export interface RecordStockIssueInternalConsumptionWithManagerInput {
  locationId: string;
  costCenterRefId: string;
  reason: string;
  idempotencyKey: string;
  notes?: string | null;
  lines: Array<
    Omit<StockIssueTransferLineInput, 'quantity'> & {
      quantity: number;
    }
  >;
}

function toQuantity(value: number): string {
  return value.toFixed(2);
}

function toNumeric(value: string | number | null | undefined): number {
  if (typeof value === 'number') {
    return value;
  }

  if (!value) {
    return 0;
  }

  return Number.parseFloat(value);
}

function sameId(left: string | null | undefined, right: string | null | undefined): boolean {
  return (left ?? '').toLowerCase() === (right ?? '').toLowerCase();
}

/**
 * Reparte `quantity` entre los saldos en el orden recibido (vence antes primero, sin lote al
 * final). `null` si lo disponible no alcanza.
 */
function allocateLots<T extends { lotId: string | null; available: number }>(
  lots: T[],
  quantity: number,
): Array<T & { quantity: number }> | null {
  let remaining = quantity;
  const allocations: Array<T & { quantity: number }> = [];
  for (const lot of lots) {
    if (remaining <= 0) break;
    const allocated = Math.min(remaining, Math.max(0, lot.available));
    if (allocated <= 0) continue;
    allocations.push({ ...lot, quantity: allocated });
    remaining = Math.round((remaining - allocated) * 100) / 100;
  }

  return remaining > 0 ? null : allocations;
}

/** Suma las líneas de un reparto por producto, ubicación y sentido; por lote solo si se pide. */
function mergeSplitLines(lines: StockMovementLine[], byLot: boolean) {
  const merged = new Map<
    string,
    { itemId: string; locationId: string; lotId: string | null; quantity: number }
  >();
  for (const line of lines) {
    const quantity = toNumeric(line.quantity);
    const lotId = byLot ? (line.lotId ?? null) : null;
    const key = `${line.itemId}:${line.locationId}:${lotId}:${Math.sign(quantity)}`;
    const total = (merged.get(key)?.quantity ?? 0) + quantity;
    merged.set(key, {
      itemId: line.itemId,
      locationId: line.locationId,
      lotId,
      quantity: Number(toQuantity(total)),
    });
  }
  return [...merged.values()];
}

async function withTransaction<T>(
  manager: EntityManager,
  work: (transactionManager: EntityManager) => Promise<T>,
): Promise<T> {
  if (typeof manager.transaction === 'function') {
    return manager.transaction(work);
  }

  return work(manager);
}

const MISSING_SERIAL_MESSAGE = 'Este producto se controla por serial. Indica el serial del equipo.';

const ASSET_ELSEWHERE_MESSAGE =
  'El equipo no figura en la ubicación indicada. Revisa dónde está en Activos.';

type RegisteredMovementItem = {
  itemId: string;
  lotId?: string | null | undefined;
  serializedAssetId?: string | null | undefined;
  serialNumber?: string | null | undefined;
};

@Injectable()
export class StockLedgerService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly stockBalanceService: StockBalanceService,
    private readonly serializedAssetService: SerializedAssetService,
    private readonly assetLifecycleService: AssetLifecycleService,
    private readonly inventoryCostingService: InventoryCostingService,
    private readonly assetLoanService: AssetLoanService,
    private readonly domainEventPublisher: InventoryDomainEventPublisher,
    private readonly mobileUnits: MobileUnitConfirmationService,
    @Optional()
    private readonly customerSiteLocationResolver?: CustomerSiteLocationResolver,
  ) {}

  /**
   * Captura umbrales, ejecuta trabajo post-commit y emite eventos de dominio (D-H4-02/04).
   * Debe llamarse solo cuando la TX ya cerró (o al final del callback de runInTenantSchema tras withTransaction).
   */
  private async publishDomainEventsAfterCommit(
    manager: EntityManager,
    tenantId: string,
    actorUserId: string,
    itemIds: string[],
    beforeByItem: Map<string, ItemStockThresholdSnapshot>,
    result: StockMovementResult,
  ): Promise<void> {
    const afterByItem = await this.domainEventPublisher.captureItemSnapshots(
      manager,
      tenantId,
      itemIds,
    );

    this.domainEventPublisher.publishAfterCommittedMovement({
      tenantId,
      actorUserId,
      beforeByItem,
      afterByItem,
      movement: result.movement,
      lines: result.lines,
      created: result.created,
    });
  }

  private assertAssetAtLocation(asset: SerializedAsset, locationId: string): void {
    if (asset.currentLocationId !== locationId) {
      throw new BadRequestException(ASSET_ELSEWHERE_MESSAGE);
    }
  }

  /** El saldo de un equipo puede estar en cualquier condición: se bloquean todas antes que él. */
  private async lockTargetsWithManager(
    manager: EntityManager,
    tenantId: string,
    targets: Array<MovementLockTarget & { serialNumber?: string | null | undefined }>,
  ): Promise<void> {
    await lockMovementTargetsWithManager(
      manager,
      tenantId,
      targets.flatMap((target) => {
        const normalizedSerialNumber = target.serialNumber
          ? this.serializedAssetService.normalizeSerial(target.serialNumber)
          : null;
        return target.serializedAssetId || normalizedSerialNumber
          ? Object.values(StockBalanceCondition).map((condition) => ({
              ...target,
              normalizedSerialNumber,
              condition,
            }))
          : [target];
      }),
    );
  }

  /** Condición del saldo que lleva al equipo; `null` si no la guarda y el saldo no la decide. */
  private async assetConditionWithManager(
    manager: EntityManager,
    tenantId: string,
    asset: SerializedAsset,
  ): Promise<StockBalanceCondition | null> {
    const damaged = await findDamagedAssets(manager, tenantId, [asset]);
    return damaged.size > 0 ? StockBalanceCondition.DAMAGED : (asset.condition ?? null);
  }

  /** Condición del saldo al que llega el equipo o, si sale del inventario, del que salió. */
  private movedCondition(
    lines: StockLedgerLineInput[],
    asset: SerializedAsset,
  ): StockBalanceCondition | undefined {
    const own = lines.filter((line) =>
      line.serializedAssetId
        ? sameId(line.serializedAssetId, asset.id)
        : line.serialNumber &&
          this.serializedAssetService.normalizeSerial(line.serialNumber) ===
            asset.normalizedSerialNumber,
    );
    const line = own.find((candidate) => candidate.quantity > 0) ?? own[0];
    return line && (line.condition ?? StockBalanceCondition.NEW);
  }

  private findAssetReservationWithManager(
    manager: EntityManager,
    tenantId: string,
    serializedAssetId: string,
  ): Promise<StockIssueLineSerial | null> {
    return manager.findOne(StockIssueLineSerial, {
      where: {
        tenantId,
        serializedAssetId,
        issueStatus: Not(In(SERIAL_COMMIT_TERMINAL_STATUSES)),
      },
    });
  }

  /** Un equipo en una salida abierta solo se mueve al despacharla. */
  private async assertAssetNotReservedWithManager(
    manager: EntityManager,
    tenantId: string,
    asset: SerializedAsset,
  ): Promise<void> {
    const reservation = await this.findAssetReservationWithManager(manager, tenantId, asset.id);
    if (reservation) {
      // La salida no tiene número propio: se muestra igual que en la lista de Salidas.
      const issueNumber = reservation.issueId.slice(0, 8).toUpperCase();
      // Un equipo dañado impide despachar la salida (`assertStillDispatchable`).
      const damaged = await findDamagedAssets(manager, tenantId, [asset]);
      const action = damaged.size > 0 ? 'Edítala' : 'Despáchala';
      throw new BadRequestException(
        `Este equipo está reservado en la salida ${issueNumber}. ${action} o cancélala primero.`,
      );
    }
  }

  /**
   * Lotes de los que sale material sin serial; con `lotId`, solo de ese. Bloquea antes
   * las ubicaciones, siempre en el mismo orden, con el lock que también toma cada delta de saldo.
   * `registeredAssets` aparta en cada lote, una vez por equipo, las unidades que lo tienen: en su
   * condición o, si no la guarda, en la reservada o la última. Con varias `conditions` se agotan en
   * su orden.
   */
  private async allocateMaterialLotsWithManager(
    manager: EntityManager,
    tenantId: string,
    request: {
      itemId: string;
      locationId: string;
      quantity: number;
      conditions: readonly StockBalanceCondition[];
      lotId?: string | null | undefined;
      destinationLocationId?: string | undefined;
      registeredAssets?: SerializedAsset[] | undefined;
    },
  ): Promise<Array<{ lotId: string | null; quantity: number; condition: StockBalanceCondition }>> {
    const { itemId, locationId, quantity, destinationLocationId, conditions } = request;
    await this.lockTargetsWithManager(
      manager,
      tenantId,
      conditions.map((condition) => ({
        itemId,
        condition,
        locationIds: [locationId, destinationLocationId],
      })),
    );

    const lots: Array<StockLotAvailability & { condition: StockBalanceCondition }> = [];
    for (const condition of conditions) {
      const found = await this.stockBalanceService.getLotAvailabilitiesWithManager(
        manager,
        tenantId,
        { itemId, locationId, condition },
      );
      lots.push(
        ...found
          .filter((lot) => !request.lotId || lot.lotId === request.lotId)
          .map((lot) => ({ ...lot, condition })),
      );
    }
    const registeredAssets = request.registeredAssets ?? [];
    const spares = lots.map(({ lotId, condition, onHand, available }) => {
      const own = registeredAssets.filter(
        (asset) => (asset.lotId ?? null) === lotId && asset.condition === condition,
      ).length;
      const spare = Math.min(available, onHand - own);
      return { lotId, condition, available: spare, reserved: onHand - own - spare };
    });
    for (const asset of registeredAssets.filter(({ condition }) => !condition)) {
      const ownLot = spares.filter(({ lotId }) => lotId === (asset.lotId ?? null)).reverse();
      const reserved = ownLot.find((lot) => lot.reserved >= 1);
      const last = ownLot.find((lot) => lot.available >= 1);
      if (reserved) {
        reserved.reserved -= 1;
      } else if (last) {
        last.available -= 1;
      }
    }
    const allocations = allocateLots(spares, quantity)?.map((lot) => ({
      lotId: lot.lotId,
      condition: lot.condition,
      quantity: lot.quantity,
    }));

    if (!allocations) {
      throw new BadRequestException(
        formatInsufficientAvailableMessage(
          lots.reduce((sum, lot) => sum + lot.onHand, 0),
          lots.reduce((sum, lot) => sum + lot.reserved, 0),
        ),
      );
    }

    return allocations;
  }

  /**
   * Saldo que mueve un equipo. Lote: el pedido, que debe ser el suyo, o el del propio equipo; los
   * movimientos antiguos dejaron saldo sin lote y se usa ese cuando el suyo no alcanza. Condición:
   * la del equipo o, si no la guarda, la pedida; si ahí no queda saldo, otra utilizable, porque una
   * salida pudo llevarse la unidad de otra condición. Uno dañado solo sale de lo dañado.
   * Sin `locationId` (entrada al recibir desde tránsito) no hay saldo que buscar.
   */
  private async resolveAssetBalanceWithManager(
    manager: EntityManager,
    tenantId: string,
    asset: SerializedAsset,
    request: {
      lotId?: string | null | undefined;
      locationId?: string | undefined;
      condition?: StockBalanceCondition | undefined;
    },
  ): Promise<AssetBalance> {
    const { locationId } = request;
    if (request.lotId && asset.lotId && !sameId(request.lotId, asset.lotId)) {
      throw new BadRequestException(
        'El lote indicado no es el del equipo. Quítalo o indica el lote del equipo.',
      );
    }
    const ownLotId = request.lotId || (asset.lotId ?? null);
    const condition =
      (await this.assetConditionWithManager(manager, tenantId, asset)) ??
      request.condition ??
      StockBalanceCondition.NEW;
    const own = { lotId: ownLotId, condition };
    if (!locationId) {
      return own;
    }

    const lotIds = request.lotId || !ownLotId ? [ownLotId] : [ownLotId, null];
    for (const candidate of assetBalanceConditions(condition)) {
      for (const lotId of lotIds) {
        const { available } = await this.stockBalanceService.getAvailabilityWithManager(
          manager,
          tenantId,
          { itemId: asset.inventoryItemId, locationId, lotId, condition: candidate },
        );
        if (available >= 1) {
          return { lotId, condition: candidate };
        }
      }
    }
    return own;
  }

  /**
   * Un producto por serial solo sale o se mueve indicando su equipo, y el equipo debe ser de ese
   * producto y figurar en `locationId`, si se pasa (`recordMovementWithManager` no lo compara).
   * Devuelve el equipo, si se indicó.
   * `unregistered` admite sin serial la cantidad de esa ubicación que no tiene equipo registrado.
   */
  private async resolveSerialControlledAssetWithManager(
    manager: EntityManager,
    tenantId: string,
    input: {
      itemId?: string | null | undefined;
      serializedAssetId?: string | null | undefined;
      serialNumber?: string | null | undefined;
      locationId?: string | null | undefined;
    },
    missingSerialMessage: string,
    unregistered?: { locationId: string; quantity: number; reason: WriteOffReason },
  ): Promise<SerializedAsset | null> {
    const { itemId, serializedAssetId, serialNumber } = input;

    if (serializedAssetId || serialNumber) {
      const asset = await this.serializedAssetService.resolveForMovementWithManager(
        manager,
        tenantId,
        { serializedAssetId, serialNumber },
      );
      if (asset && itemId && asset.inventoryItemId !== itemId) {
        throw new BadRequestException('El serial indicado no corresponde al ítem seleccionado.');
      }
      if (asset && input.locationId) {
        this.assertAssetAtLocation(asset, input.locationId);
      }
      return asset;
    }

    const item = itemId
      ? await manager.findOne(InventoryItem, { where: { id: itemId, tenantId } })
      : null;
    if (!item || !SERIALIZED_TRACKING_MODES.has(item.trackingMode)) {
      return null;
    }

    if (unregistered) {
      const where = { tenantId, locationId: unregistered.locationId };
      // El bloqueo serializa dos bajas simultáneas sobre el mismo sobrante.
      const balances = await manager.find(StockBalance, {
        where: { ...where, itemId: item.id },
        lock: { mode: 'pessimistic_write' },
      });
      const registered = await manager.count(SerializedAsset, {
        where: { tenantId, inventoryItemId: item.id, currentLocationId: unregistered.locationId },
      });
      const onHand = balances.reduce((sum, balance) => sum + Number(balance.quantityOnHand), 0);
      if (unregistered.quantity <= Number(toQuantity(onHand - registered))) {
        // El mismo reparto que al aprobar: lo que no se podría descontar tampoco se solicita.
        await this.allocateWriteOffWithManager(manager, tenantId, {
          itemId: item.id,
          ...unregistered,
        });
        return null;
      }
    }

    throw new BadRequestException(missingSerialMessage);
  }

  /** Lotes y condiciones de los que sale una baja sin equipo. */
  private async allocateWriteOffWithManager(
    manager: EntityManager,
    tenantId: string,
    {
      reason,
      ...request
    }: { itemId: string; locationId: string; quantity: number; reason: WriteOffReason },
  ) {
    return this.allocateMaterialLotsWithManager(manager, tenantId, {
      ...request,
      conditions: writeOffConditions(reason),
      registeredAssets: await manager.find(SerializedAsset, {
        where: {
          tenantId,
          inventoryItemId: request.itemId,
          currentLocationId: request.locationId,
        },
      }),
    });
  }

  async finishAssetTesting(
    assetId: string,
    input: FinishTestingInput,
    actor: JwtPayload,
  ): Promise<AssetReviewResponse> {
    const works = input.outcome === 'WORKS';
    return this.closeAssetReview(
      assetId,
      {
        from: SerializedAssetStatus.IN_TESTING,
        to: works ? SerializedAssetStatus.AVAILABLE_REFURBISHED : SerializedAssetStatus.IN_REPAIR,
        eventType: works
          ? AssetLifecycleEventType.REFURBISHED
          : AssetLifecycleEventType.STATUS_CHANGED,
        notes: input.notes ?? null,
        wrongStatusMessage:
          'Este equipo no está en pruebas. Actualiza la ficha para ver su estado.',
      },
      actor,
    );
  }

  async finishAssetRepair(
    assetId: string,
    input: FinishRepairInput,
    actor: JwtPayload,
  ): Promise<AssetReviewResponse> {
    return this.closeAssetReview(
      assetId,
      {
        from: SerializedAssetStatus.IN_REPAIR,
        to: SerializedAssetStatus.AVAILABLE_REFURBISHED,
        eventType: AssetLifecycleEventType.REPAIRED,
        notes: input.notes ?? null,
        wrongStatusMessage:
          'Este equipo no está en reparación. Actualiza la ficha para ver su estado.',
      },
      actor,
    );
  }

  /**
   * Cambia el estado de un equipo. Solo mueve existencias al quedar disponible uno dañado: su saldo
   * pasa a reacondicionado en el mismo movimiento. Uno disponible que falla va directo a reparación.
   */
  private async closeAssetReview(
    assetId: string,
    step: AssetReviewStep,
    actor: JwtPayload,
  ): Promise<AssetReviewResponse> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const found = await qr.manager.findOne(SerializedAsset, {
        where: { tenantId, id: assetId },
      });
      if (!found) {
        throw new NotFoundException('No encontramos ese equipo.');
      }
      const itemIds = [found.inventoryItemId];
      const beforeByItem = await this.domainEventPublisher.captureItemSnapshots(
        qr.manager,
        tenantId,
        itemIds,
      );

      const result = await withTransaction(qr.manager, async (manager) => {
        // Mismo orden que los movimientos: saldos y después el equipo.
        await this.lockTargetsWithManager(manager, tenantId, [
          { serializedAssetId: assetId, locationIds: [found.currentLocationId] },
        ]);
        const asset = await manager.findOneByOrFail(SerializedAsset, { tenantId, id: assetId });
        if (asset.currentLocationId !== found.currentLocationId) {
          throw new ConflictException(
            'El equipo cambió de ubicación mientras se registraba. Actualiza la ficha y vuelve a intentarlo.',
          );
        }
        const fromStatus = asset.currentStatus;
        let damaged = isUnusableCondition(
          await this.assetConditionWithManager(manager, tenantId, asset),
        );
        if (fromStatus !== step.from) {
          if (
            step.to !== SerializedAssetStatus.IN_REPAIR ||
            !SERIAL_DISPATCHABLE_STATUSES.includes(fromStatus)
          ) {
            throw new ConflictException(step.wrongStatusMessage);
          }
          // Si queda un dañado sin identificar, es este: su saldo cambia al terminar la reparación.
          damaged ||= await mayBeDamagedAsset(manager, tenantId, assetId);
          await this.assertAssetNotReservedWithManager(manager, tenantId, asset);
        }
        await this.assertNoPendingWriteOffWithManager(manager, tenantId, assetId);
        if (!asset.currentLocationId) {
          throw new ConflictException(
            'Este equipo no figura en ninguna ubicación. Revisa su historial en el Kardex.',
          );
        }
        const openLoan = await manager.findOne(AssetLoanAssignment, {
          where: { tenantId, serializedAssetId: assetId, removedAt: IsNull() },
        });
        if (openLoan) {
          throw new ConflictException(
            'Este equipo tiene un comodato activo. Registra su devolución en Movimientos.',
          );
        }

        const repaired = step.to === SerializedAssetStatus.AVAILABLE_REFURBISHED;
        const transition = {
          serializedAssetId: assetId,
          toStatus: step.to,
          // La devolución deja al cliente anterior en el equipo: se suelta al quedar disponible.
          ...(repaired ? { subscriberRefId: null, contractRefId: null } : {}),
        };
        const response = {
          id: asset.id,
          currentStatus: step.to,
          currentLocationId: asset.currentLocationId,
        };
        if (damaged && repaired) {
          const { lotId } = await this.resolveAssetBalanceWithManager(manager, tenantId, asset, {
            locationId: asset.currentLocationId,
          });
          const movement = await this.recordMovementWithManager(
            manager,
            tenantId,
            {
              origin: StockMovementOrigin.REFURBISH,
              originContext: 'inventory.asset-review',
              originRefId: assetId,
              idempotencyKey: `asset-review:${randomUUID()}`,
              notes: step.notes,
              lines: refurbishLines({
                itemId: asset.inventoryItemId,
                locationId: asset.currentLocationId,
                lotId,
                quantity: 1,
                serializedAssetId: assetId,
              }),
              assetTransitions: [{ ...transition, eventType: step.eventType }],
            },
            actor,
          );
          return { response, movement };
        }

        await this.serializedAssetService.transitionAssetWithManager(manager, {
          tenantId,
          ...transition,
          ...(damaged ? { condition: StockBalanceCondition.DAMAGED } : {}),
        });
        await this.assetLifecycleService.recordWithManager(manager, {
          tenantId,
          serializedAssetId: assetId,
          eventType: step.eventType,
          fromStatus,
          toStatus: step.to,
          locationId: asset.currentLocationId,
          responsibleRefId: asset.currentResponsibleRefId,
          notes: step.notes,
          actorUserId: actor.sub,
        });
        return { response, movement: null };
      });

      if (result.movement) {
        await this.publishDomainEventsAfterCommit(
          qr.manager,
          tenantId,
          actor.sub,
          itemIds,
          beforeByItem,
          result.movement,
        );
        return result.response;
      }

      const afterByItem = await this.domainEventPublisher.captureItemSnapshots(
        qr.manager,
        tenantId,
        itemIds,
      );
      this.domainEventPublisher.emitStockLowCrossings({
        tenantId,
        actorUserId: actor.sub,
        beforeByItem,
        afterByItem,
      });

      return result.response;
    });
  }

  /** Material sin serial que pasa de dañado a reacondicionado en su misma ubicación y lote. */
  async refurbishMaterial(
    input: RefurbishMaterialInput,
    actor: JwtPayload,
  ): Promise<StockMovementResult> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const { itemId, locationId, quantity, idempotencyKey } = input;
    const { DAMAGED, REFURBISHED } = StockBalanceCondition;

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const beforeByItem = await this.domainEventPublisher.captureItemSnapshots(
        qr.manager,
        tenantId,
        [itemId],
      );

      const result = await withTransaction(qr.manager, async (manager) => {
        const registered = await this.findRegisteredMovement(manager, tenantId, idempotencyKey, {
          origin: StockMovementOrigin.REFURBISH,
          originContext: 'inventory.refurbishment',
          notes: input.reason,
          item: input,
          deltas: () => [
            [locationId, -quantity],
            [locationId, quantity],
          ],
          conflictMessage: (movementNumber) =>
            `Este cambio ya se registró como ${movementNumber} con otros datos. ` +
            'Revisa el Kardex antes de registrar otro.',
        });
        if (registered) {
          return registered;
        }

        const item = await manager.findOne(InventoryItem, { where: { id: itemId, tenantId } });
        if (!item) {
          throw new NotFoundException('El ítem de inventario no existe.');
        }
        if (SERIALIZED_TRACKING_MODES.has(item.trackingMode)) {
          throw new BadRequestException(
            'Este producto se controla por serial. Envía a reparación el equipo dañado.',
          );
        }
        if (!(await this.findLocation(manager, tenantId, locationId))) {
          throw new NotFoundException('La bodega indicada no existe.');
        }

        await this.lockTargetsWithManager(
          manager,
          tenantId,
          [DAMAGED, REFURBISHED].map((condition) => ({
            itemId,
            condition,
            locationIds: [locationId],
          })),
        );
        const allocations = await this.allocateMaterialLotsWithManager(manager, tenantId, {
          itemId,
          locationId,
          quantity,
          conditions: [DAMAGED],
          lotId: input.lotId,
        });

        return this.recordMovementWithManager(
          manager,
          tenantId,
          {
            origin: StockMovementOrigin.REFURBISH,
            originContext: 'inventory.refurbishment',
            originRefId: itemId,
            idempotencyKey,
            notes: input.reason,
            lines: allocations.flatMap((lot) =>
              refurbishLines({ itemId, locationId, lotId: lot.lotId, quantity: lot.quantity }),
            ),
          },
          actor,
        );
      });

      await this.publishDomainEventsAfterCommit(
        qr.manager,
        tenantId,
        actor.sub,
        [itemId],
        beforeByItem,
        result,
      );

      return result;
    });
  }

  /** Baja al solicitarla; al aplicarla se comprueba otra vez. Devuelve el equipo, si se indicó. */
  async resolveWriteOffAssetWithManager(
    manager: EntityManager,
    tenantId: string,
    input: WriteOffTarget,
  ): Promise<SerializedAsset | null> {
    const { asset } = await this.resolveWriteOffWithManager(manager, tenantId, input);
    if (asset) {
      await this.assertNoPendingWriteOffWithManager(manager, tenantId, asset.id);
    }
    return asset;
  }

  private findPendingWriteOffWithManager(
    manager: EntityManager,
    tenantId: string,
    serializedAssetId: string,
  ): Promise<InventoryWriteOff | null> {
    return manager.findOne(InventoryWriteOff, {
      where: {
        tenantId,
        serializedAssetId,
        status: Not(In([WriteOffStatus.COMPLETED, WriteOffStatus.REJECTED])),
      },
    });
  }

  private async assertNoPendingWriteOffWithManager(
    manager: EntityManager,
    tenantId: string,
    serializedAssetId: string,
  ): Promise<void> {
    if (await this.findPendingWriteOffWithManager(manager, tenantId, serializedAssetId)) {
      throw new ConflictException('Este equipo tiene una baja pendiente. Resuélvela primero.');
    }
  }

  /** El equipo y el saldo del que sale; sin equipo ambos van vacíos, y en tránsito no hay saldo. */
  private async resolveWriteOffWithManager(
    manager: EntityManager,
    tenantId: string,
    input: WriteOffTarget,
  ): Promise<{ asset: SerializedAsset | null; balance: AssetBalance | null }> {
    // Estado previo al bloqueo, para detectar un cambio ocurrido mientras se esperaba.
    const statusBefore = input.serializedAssetId
      ? (
          await manager.findOne(SerializedAsset, {
            where: { tenantId, id: input.serializedAssetId },
          })
        )?.currentStatus
      : undefined;
    // En tránsito la baja cita la última ubicación: si fue una unidad, también se bloquea antes.
    const locationId =
      input.locationId ??
      (input.serializedAssetId
        ? await this.findLastAssetLocationWithManager(manager, tenantId, input.serializedAssetId)
        : null);
    // El material por cantidad también puede salir de cualquier condición.
    await this.lockTargetsWithManager(
      manager,
      tenantId,
      Object.values(StockBalanceCondition).map((condition) => ({
        ...input,
        condition,
        locationIds: [locationId],
      })),
    );
    if (input.locationId) {
      await this.mobileUnits.assertNoOpenHandoverWithManager(manager, tenantId, input.locationId);
    }
    // Antes de comprobar la bodega: un equipo que ya salió del inventario no tiene ninguna.
    if (input.serializedAssetId) {
      const target = await this.serializedAssetService.resolveForMovementWithManager(
        manager,
        tenantId,
        { serializedAssetId: input.serializedAssetId },
      );
      if (target) {
        assertAssetCanBeWrittenOff(target.currentStatus, resolveWriteOffAssetStatus(input.reason));
      }
    }
    const asset = await this.resolveSerialControlledAssetWithManager(
      manager,
      tenantId,
      input,
      'Este producto se controla por serial. Indica el serial del equipo que das de baja.',
      input.locationId
        ? { locationId: input.locationId, quantity: input.quantity, reason: input.reason }
        : undefined,
    );
    if (!asset) {
      return { asset, balance: null };
    }
    await this.assertAssetNotReservedWithManager(manager, tenantId, asset);
    if (
      !input.locationId &&
      (asset.currentStatus !== SerializedAssetStatus.IN_TRANSIT || asset.currentLocationId)
    ) {
      throw new BadRequestException(
        'Este equipo no está en tránsito. Solicita su baja desde la ubicación donde figura.',
      );
    }
    const balance = input.locationId
      ? await this.resolveWriteOffBalanceWithManager(manager, tenantId, asset, {
          locationId: input.locationId,
          reason: input.reason,
        })
      : null;
    if (statusBefore && statusBefore !== asset.currentStatus) {
      throw new ConflictException(
        'El equipo cambió de estado mientras se registraba la baja. Revisa su ficha y vuelve a ' +
          'solicitarla.',
      );
    }
    return { asset, balance };
  }

  /**
   * Saldo del que sale un equipo dado de baja: el de su condición, en su lote y después sin lote.
   * Si no la guarda, se busca por orden de condición: el que volvió por una devolución entró como
   * nuevo; si no, la decide el motivo.
   */
  private async resolveWriteOffBalanceWithManager(
    manager: EntityManager,
    tenantId: string,
    asset: SerializedAsset,
    { locationId, reason }: { locationId: string; reason: WriteOffReason },
  ): Promise<AssetBalance> {
    const returned =
      PLANNING_HELD_ASSET_STATUSES.includes(asset.currentStatus) ||
      asset.currentStatus === SerializedAssetStatus.AVAILABLE_REFURBISHED;
    const conditions = asset.condition
      ? assetBalanceConditions(asset.condition)
      : writeOffConditions(returned ? null : reason);

    for (const lotId of asset.lotId ? [asset.lotId, null] : [null]) {
      for (const condition of conditions) {
        const { available } = await this.stockBalanceService.getAvailabilityWithManager(
          manager,
          tenantId,
          { itemId: asset.inventoryItemId, locationId, lotId, condition },
        );
        if (available >= 1) {
          return { lotId, condition };
        }
      }
    }
    throw new BadRequestException(
      'No hay existencias de este equipo en la ubicación indicada, así que no se puede dar de ' +
        'baja. Revisa su historial en el Kardex.',
    );
  }

  async recordMovement(
    input: RecordStockMovementInput,
    actor: JwtPayload,
    findRegistered?: (
      manager: EntityManager,
      tenantId: string,
    ) => Promise<StockMovementResult | null>,
  ): Promise<StockMovementResult> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const itemIds = [...new Set(input.lines.map((line) => line.itemId))];

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const beforeByItem = await this.domainEventPublisher.captureItemSnapshots(
        qr.manager,
        tenantId,
        itemIds,
      );

      const result = await withTransaction(qr.manager, async (manager) => {
        const registered = await findRegistered?.(manager, tenantId);
        if (registered) {
          return registered;
        }

        // Solo ventas y consumos pasan por aquí; recepciones y conteos usan el método interno.
        // Basta la ubicación pedida: más abajo se rechaza un equipo que no figure en ella.
        for (const { locationId } of input.lines) {
          const location = await this.findLocation(manager, tenantId, locationId);
          if (input.origin !== StockMovementOrigin.INTERNAL_CONSUMPTION) {
            await this.assertCanCorrectLocationWithManager(manager, tenantId, location, actor.sub);
          } else if (location && MOBILE_TRANSFER_LOCATION_TYPES.has(location.type)) {
            throw new BadRequestException(
              'Desde una unidad móvil no se registra consumo interno. Devuelve antes el material a una bodega.',
            );
          }
        }
        await this.lockTargetsWithManager(
          manager,
          tenantId,
          input.lines.flatMap((line) =>
            USABLE_CONDITIONS.map((condition) => ({
              ...line,
              condition,
              locationIds: [line.locationId],
            })),
          ),
        );
        const lines: StockLedgerLineInput[] = [];
        for (const line of input.lines) {
          const asset = await this.resolveSerialControlledAssetWithManager(
            manager,
            tenantId,
            line,
            MISSING_SERIAL_MESSAGE,
          );
          if (asset) {
            await this.assertAssetNotReservedWithManager(manager, tenantId, asset);
            const balance = await this.resolveAssetBalanceWithManager(
              manager,
              tenantId,
              asset,
              line,
            );
            assertDeliverableAsset(balance.condition);
            lines.push({ ...line, ...balance });
          } else {
            const allocations = await this.allocateMaterialLotsWithManager(manager, tenantId, {
              itemId: line.itemId,
              locationId: line.locationId,
              quantity: -line.quantity,
              lotId: line.lotId,
              conditions: USABLE_CONDITIONS,
            });
            lines.push(...allocations.map((lot) => ({ ...line, ...lot, quantity: -lot.quantity })));
          }
        }
        return this.recordMovementWithManager(manager, tenantId, { ...input, lines }, actor);
      });

      await this.publishDomainEventsAfterCommit(
        qr.manager,
        tenantId,
        actor.sub,
        itemIds,
        beforeByItem,
        result,
      );

      return result;
    });
  }

  async recordMovementWithManager(
    manager: EntityManager,
    tenantId: string,
    input: RecordStockMovementInput,
    actor: Pick<JwtPayload, 'sub'>,
  ): Promise<StockMovementResult> {
    if (input.lines.length === 0) {
      throw new BadRequestException('El movimiento debe incluir al menos una línea.');
    }

    const existing = await manager.findOne(StockMovement, {
      where: { tenantId, idempotencyKey: input.idempotencyKey },
    });

    if (existing) {
      // Las claves del cliente y las internas comparten espacio: devolver el movimiento de otra
      // operación daría esta por registrada sin mover nada.
      if (
        existing.origin !== input.origin ||
        existing.originContext !== input.originContext ||
        existing.originRefId !== (input.originRefId ?? null)
      ) {
        throw new ConflictException(
          `No se registró: el movimiento ${existing.movementNumber} ya usa la clave de esta ` +
            'operación y es de otra operación. Revisa el Kardex.',
        );
      }
      const lines = await manager.find(StockMovementLine, {
        where: { tenantId, movementId: existing.id },
        order: { createdAt: 'ASC' },
      });
      return { movement: existing, lines, created: false };
    }

    const units = await this.mobileUnits.assertMovementWithManager(
      manager,
      tenantId,
      input.origin,
      input.lines,
    );

    const movement = await manager.save(
      StockMovement,
      manager.create(StockMovement, {
        tenantId,
        // Provisional: solo se ve dentro de esta transacción.
        movementNumber: randomUUID(),
        origin: input.origin,
        originContext: input.originContext,
        originRefId: input.originRefId ?? null,
        idempotencyKey: input.idempotencyKey,
        creationRequestHash: input.creationRequestHash ?? null,
        notes: input.notes ?? null,
        actorUserId: actor.sub,
        reversedByMovementId: input.reversedByMovementId ?? null,
        isReversal: input.isReversal ?? false,
      }),
    );
    // `save` deja la huella en el objeto; las respuestas no la llevan.
    delete movement.creationRequestHash;

    const lines: StockMovementLine[] = [];
    const itemCostContextCache = new Map<
      string,
      { sealedUnitCost: number | null; baseUnitCostScale: number }
    >();

    for (const lineInput of input.lines) {
      // La baja de un equipo en tránsito no cambia saldos: su línea solo lo deja en el Kardex.
      if (lineInput.quantity === 0 && input.origin !== StockMovementOrigin.WRITE_OFF) {
        throw new BadRequestException('Las líneas del movimiento no pueden tener cantidad cero.');
      }

      const itemCostContext = await this.inventoryCostingService.resolveUnitCostContextWithManager(
        manager,
        tenantId,
        lineInput.itemId,
        itemCostContextCache,
      );
      const unitCost = lineInput.unitCost ?? itemCostContext.sealedUnitCost;
      const condition = lineInput.condition ?? StockBalanceCondition.NEW;

      const line = await manager.save(
        StockMovementLine,
        manager.create(StockMovementLine, {
          tenantId,
          movementId: movement.id,
          itemId: lineInput.itemId,
          locationId: lineInput.locationId,
          lotId: lineInput.lotId ?? null,
          serializedAssetId: lineInput.serializedAssetId ?? null,
          quantity: toQuantity(lineInput.quantity),
          unitCost: unitCost != null ? unitCost.toFixed(itemCostContext.baseUnitCostScale) : null,
          condition,
        }),
      );
      // Se guarda para el reverso; las respuestas no la llevan.
      delete line.condition;

      if (lineInput.quantity !== 0) {
        await this.stockBalanceService.applyDeltaWithManager(manager, {
          tenantId,
          itemId: lineInput.itemId,
          locationId: lineInput.locationId,
          lotId: lineInput.lotId ?? null,
          condition,
          delta: lineInput.quantity,
        });
      }

      lines.push(line);
    }

    for (const transition of input.assetTransitions ?? []) {
      const asset = await this.serializedAssetService.resolveForMovementWithManager(
        manager,
        tenantId,
        {
          serializedAssetId: transition.serializedAssetId,
          serialNumber: transition.serialNumber,
        },
      );

      if (!asset) {
        throw new BadRequestException(
          'La transición de activo requiere un serial o asset id válido.',
        );
      }

      const fromStatus = asset.currentStatus;
      const updatedAsset = await this.serializedAssetService.transitionAssetWithManager(manager, {
        tenantId,
        serializedAssetId: asset.id,
        toStatus: transition.toStatus,
        currentLocationId: transition.currentLocationId,
        currentResponsibleType: transition.currentResponsibleType,
        currentResponsibleRefId: transition.currentResponsibleRefId,
        subscriberRefId: transition.subscriberRefId,
        contractRefId: transition.contractRefId,
        condition: this.movedCondition(input.lines, asset),
        allowExecutionOrderReversalRestore: transition.allowExecutionOrderReversalRestore,
      });

      await this.assetLifecycleService.recordWithManager(manager, {
        tenantId,
        serializedAssetId: updatedAsset.id,
        eventType: transition.eventType ?? AssetLifecycleEventType.STATUS_CHANGED,
        fromStatus,
        toStatus: updatedAsset.currentStatus,
        locationId: updatedAsset.currentLocationId,
        responsibleRefId: updatedAsset.currentResponsibleRefId,
        notes: input.notes ?? null,
        actorUserId: actor.sub,
        stockMovementId: movement.id,
      });
    }

    await this.mobileUnits.applyMovementWithManager(manager, tenantId, movement, units);

    // El número va de último: quien ya tiene su turno no espera saldos ni equipos de quien lo pide.
    movement.movementNumber = await this.generateMovementNumber(manager, tenantId);
    await manager.update(
      StockMovement,
      { tenantId, id: movement.id },
      { movementNumber: movement.movementNumber },
    );

    return { movement, lines, created: true };
  }

  async transfer(input: TransferStockInput, actor: JwtPayload): Promise<StockMovementResult> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const itemIds = [input.itemId];
    // Sin clave del cliente cada petición es un traslado nuevo: otro igual puede ser legítimo.
    const idempotencyKey = input.idempotencyKey?.trim() || `transfer:${randomUUID()}`;

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const beforeByItem = await this.domainEventPublisher.captureItemSnapshots(
        qr.manager,
        tenantId,
        itemIds,
      );

      const result = await withTransaction(qr.manager, async (manager) => {
        const moved = Number(
          toQuantity(input.serializedAssetId || input.serialNumber ? 1 : input.quantity),
        );
        const registered = await this.findRegisteredMovement(manager, tenantId, idempotencyKey, {
          origin: StockMovementOrigin.TRANSFER,
          originContext: 'inventory.transfer',
          notes: this.buildTransferNotes(input),
          item: input,
          // Con serial manda la condición del equipo, no la pedida.
          condition: input.serializedAssetId || input.serialNumber ? undefined : input.condition,
          deltas: () => [
            [input.sourceLocationId, -moved],
            [input.destinationLocationId, moved],
          ],
          conflictMessage: (movementNumber) =>
            `Este traslado ya se registró como ${movementNumber} con otros datos. ` +
            'Ciérralo y revisa el Kardex antes de registrar otro.',
        });
        if (registered) {
          return registered;
        }

        const quantity = input.serializedAssetId || input.serialNumber ? 1 : input.quantity;

        if (!input.handoffReference?.trim()) {
          throw new BadRequestException('La transferencia requiere acta o evidencia de entrega.');
        }

        // Antes de leer las bodegas: el responsable de una unidad pudo cambiar mientras se esperaba.
        await this.lockTargetsWithManager(manager, tenantId, [
          { ...input, locationIds: [input.sourceLocationId, input.destinationLocationId] },
        ]);
        const sourceLocation = await this.findLocation(manager, tenantId, input.sourceLocationId);
        // Un equipo que no esté en el origen pedido lo rechaza `buildTransferAssetTransitions`.
        await this.assertCanCorrectLocationWithManager(
          manager,
          tenantId,
          sourceLocation,
          actor.sub,
        );
        const destinationLocation = await this.findLocation(
          manager,
          tenantId,
          input.destinationLocationId,
        );
        const asset =
          input.serializedAssetId || input.serialNumber
            ? await this.serializedAssetService.resolveForMovementWithManager(manager, tenantId, {
                serializedAssetId: input.serializedAssetId ?? null,
                serialNumber: input.serialNumber ?? null,
              })
            : null;
        if (asset && asset.inventoryItemId === input.itemId) {
          if (asset.currentStatus === SerializedAssetStatus.INSTALLED_COMODATO) {
            throw new BadRequestException(
              'Este equipo está instalado en un cliente. Registra su devolución en Movimientos.',
            );
          }
          await this.assertAssetNotReservedWithManager(manager, tenantId, asset);
        }
        // Un equipo de otro producto u otra bodega lo rechaza `buildTransferAssetTransitions`.
        const movable =
          asset &&
          asset.inventoryItemId === input.itemId &&
          asset.currentLocationId === input.sourceLocationId
            ? asset
            : null;
        // Con serial manda la condición del equipo, no la que indique la petición.
        const { lotId, condition } = movable
          ? await this.resolveAssetBalanceWithManager(manager, tenantId, movable, {
              lotId: input.lotId,
              locationId: input.sourceLocationId,
              condition: input.condition,
            })
          : { lotId: input.lotId ?? null, condition: input.condition };
        if (destinationLocation && DELIVERY_LOCATION_TYPES.has(destinationLocation.type)) {
          if (movable) {
            assertDeliverableAsset(condition);
          } else {
            assertDeliverableMaterial(condition);
          }
        }
        if (!sourceLocation) {
          throw new NotFoundException('La ubicación origen no existe.');
        }

        if (!destinationLocation) {
          throw new NotFoundException('La ubicación destino no existe.');
        }

        // Material sin serial y sin lote pedido: se reparte entre los lotes del origen.
        let allocations = [{ lotId, quantity }];
        if (!input.serializedAssetId && !input.serialNumber && !lotId) {
          allocations = await this.allocateMaterialLotsWithManager(manager, tenantId, {
            itemId: input.itemId,
            locationId: input.sourceLocationId,
            destinationLocationId: input.destinationLocationId,
            quantity,
            conditions: [condition],
          });
        } else {
          const sourceAvailability = await this.stockBalanceService.getAvailabilityWithManager(
            manager,
            tenantId,
            {
              itemId: input.itemId,
              locationId: input.sourceLocationId,
              lotId,
              condition,
            },
          );
          if (sourceAvailability.available < quantity) {
            throw new BadRequestException(
              formatInsufficientAvailableMessage(
                sourceAvailability.onHand,
                sourceAvailability.reserved,
              ),
            );
          }
        }

        await this.assertDestinationCapacity(manager, tenantId, destinationLocation, quantity);

        // Con serial, `buildTransferAssetTransitions` ya compara el equipo con el producto.
        if (!input.serializedAssetId && !input.serialNumber) {
          await this.resolveSerialControlledAssetWithManager(
            manager,
            tenantId,
            input,
            MISSING_SERIAL_MESSAGE,
          );
        }

        const assetTransitions =
          input.serializedAssetId || input.serialNumber
            ? await this.buildTransferAssetTransitions(
                manager,
                tenantId,
                destinationLocation,
                input,
                asset,
              )
            : [];

        return this.recordMovementWithManager(
          manager,
          tenantId,
          {
            origin: StockMovementOrigin.TRANSFER,
            originContext: 'inventory.transfer',
            originRefId: input.serializedAssetId ?? input.itemId,
            idempotencyKey,
            notes: this.buildTransferNotes(input),
            lines: allocations.flatMap((lot) =>
              [
                { locationId: input.sourceLocationId, quantity: -lot.quantity },
                { locationId: input.destinationLocationId, quantity: lot.quantity },
              ].map((side) => ({
                ...side,
                itemId: input.itemId,
                lotId: lot.lotId,
                serializedAssetId: input.serializedAssetId ?? null,
                serialNumber: input.serialNumber ?? null,
                condition,
              })),
            ),
            assetTransitions,
          },
          actor,
        );
      });

      await this.publishDomainEventsAfterCommit(
        qr.manager,
        tenantId,
        actor.sub,
        itemIds,
        beforeByItem,
        result,
      );

      return result;
    });
  }

  async recordStockIssueTransferWithManager(
    manager: EntityManager,
    tenantId: string,
    input: RecordStockIssueTransferWithManagerInput,
    actor: JwtPayload,
  ): Promise<StockMovementResult> {
    const quantityTotal = input.lines.reduce(
      (total, line) => total + (line.serializedAssetId || line.serialNumber ? 1 : line.quantity),
      0,
    );

    if (input.lines.length === 0) {
      throw new BadRequestException('El despacho debe incluir al menos una línea.');
    }

    const sourceLocation = await this.findLocation(manager, tenantId, input.sourceLocationId);
    const destinationLocation = await this.findLocation(
      manager,
      tenantId,
      input.destinationLocationId,
    );

    if (!sourceLocation) {
      throw new NotFoundException('La ubicación origen no existe.');
    }

    if (!destinationLocation) {
      throw new NotFoundException('La ubicación destino no existe.');
    }

    // Reutiliza las mismas reglas que transfer() para topes móviles y custodias.
    await this.assertDestinationCapacity(manager, tenantId, destinationLocation, quantityTotal);

    const movementLines: StockLedgerLineInput[] = [];
    const assetTransitions: StockLedgerAssetTransitionInput[] = [];

    for (const line of input.lines) {
      const quantity = line.serializedAssetId || line.serialNumber ? 1 : line.quantity;

      movementLines.push(
        {
          itemId: line.itemId,
          locationId: input.sourceLocationId,
          quantity: -quantity,
          lotId: line.lotId ?? null,
          serializedAssetId: line.serializedAssetId ?? null,
          serialNumber: line.serialNumber ?? null,
          condition: line.condition ?? StockBalanceCondition.NEW,
        },
        {
          itemId: line.itemId,
          locationId: input.destinationLocationId,
          quantity,
          lotId: line.lotId ?? null,
          serializedAssetId: line.serializedAssetId ?? null,
          serialNumber: line.serialNumber ?? null,
          condition: line.condition ?? StockBalanceCondition.NEW,
        },
      );

      if (line.serializedAssetId || line.serialNumber) {
        const transitions = await this.buildTransferAssetTransitions(
          manager,
          tenantId,
          destinationLocation,
          {
            itemId: line.itemId,
            sourceLocationId: input.sourceLocationId,
            destinationLocationId: input.destinationLocationId,
            serializedAssetId: line.serializedAssetId ?? null,
            serialNumber: line.serialNumber ?? null,
          },
        );
        assetTransitions.push(...transitions);
      }
    }

    return this.recordMovementWithManager(
      manager,
      tenantId,
      {
        origin: StockMovementOrigin.TRANSFER,
        originContext: 'inventory.stock-issue',
        originRefId: input.originRefId ?? null,
        idempotencyKey: input.idempotencyKey,
        notes: joinNotes(input.handoffNotes, input.notes),
        lines: movementLines,
        assetTransitions,
      },
      actor,
    );
  }

  async recordStockIssueSaleWithManager(
    manager: EntityManager,
    tenantId: string,
    input: RecordStockIssueSaleWithManagerInput,
    actor: JwtPayload,
  ): Promise<StockMovementResult> {
    if (input.lines.length === 0) {
      throw new BadRequestException('La salida por venta debe incluir al menos una línea.');
    }

    const movementLines: StockLedgerLineInput[] = [];
    const assetTransitions: StockLedgerAssetTransitionInput[] = [];

    for (const line of input.lines) {
      const quantity = line.serializedAssetId || line.serialNumber ? 1 : line.quantity;
      movementLines.push({
        itemId: line.itemId,
        locationId: input.locationId,
        quantity: -quantity,
        lotId: line.lotId ?? null,
        serializedAssetId: line.serializedAssetId ?? null,
        serialNumber: line.serialNumber ?? null,
        condition: line.condition ?? StockBalanceCondition.NEW,
      });

      if (line.serializedAssetId || line.serialNumber) {
        assetTransitions.push({
          serializedAssetId: line.serializedAssetId ?? null,
          serialNumber: line.serialNumber ?? null,
          toStatus: SerializedAssetStatus.SOLD,
          currentLocationId: null,
          currentResponsibleType: InventoryResponsibleType.NONE,
          currentResponsibleRefId: null,
          eventType: AssetLifecycleEventType.SOLD,
        });
      }
    }

    return this.recordMovementWithManager(
      manager,
      tenantId,
      {
        origin: StockMovementOrigin.SALE,
        originContext: 'inventory.stock-issue',
        originRefId: input.commercialRefId,
        idempotencyKey: input.idempotencyKey,
        notes: input.notes ?? null,
        lines: movementLines,
        assetTransitions,
      },
      actor,
    );
  }

  async recordStockIssueInternalConsumptionWithManager(
    manager: EntityManager,
    tenantId: string,
    input: RecordStockIssueInternalConsumptionWithManagerInput,
    actor: JwtPayload,
  ): Promise<StockMovementResult> {
    if (input.lines.length === 0) {
      throw new BadRequestException('El consumo interno debe incluir al menos una línea.');
    }

    const movementLines: StockLedgerLineInput[] = [];
    const assetTransitions: StockLedgerAssetTransitionInput[] = [];

    for (const line of input.lines) {
      const quantity = line.serializedAssetId || line.serialNumber ? 1 : line.quantity;
      movementLines.push({
        itemId: line.itemId,
        locationId: input.locationId,
        quantity: -quantity,
        lotId: line.lotId ?? null,
        serializedAssetId: line.serializedAssetId ?? null,
        serialNumber: line.serialNumber ?? null,
        condition: line.condition ?? StockBalanceCondition.NEW,
      });

      if (line.serializedAssetId || line.serialNumber) {
        assetTransitions.push({
          serializedAssetId: line.serializedAssetId ?? null,
          serialNumber: line.serialNumber ?? null,
          toStatus: SerializedAssetStatus.INTERNAL_CONSUMED,
          currentLocationId: null,
          currentResponsibleType: InventoryResponsibleType.NONE,
          currentResponsibleRefId: null,
          eventType: AssetLifecycleEventType.CONSUMED,
        });
      }
    }

    return this.recordMovementWithManager(
      manager,
      tenantId,
      {
        origin: StockMovementOrigin.INTERNAL_CONSUMPTION,
        originContext: 'inventory.stock-issue',
        originRefId: input.costCenterRefId,
        idempotencyKey: input.idempotencyKey,
        notes: joinNotes(input.reason, input.notes),
        lines: movementLines,
        assetTransitions,
      },
      actor,
    );
  }

  async recordExecutionOrderMovement(
    input: ExecutionOrderMovementInput,
    actor: JwtPayload,
  ): Promise<StockMovementResult> {
    return this.recordExecutionOrderMovementInternal(input, actor, false);
  }

  /** Camino firmado de MOD11: valida reglas de OT y persiste el recibo junto al ledger. */
  async recordExecutionOrderMovementForInventoryRequest(
    input: ExecutionOrderMovementInput,
    actor: Pick<JwtPayload, 'sub'>,
    technicianCustodyLocationId: string,
    persistReceipt: (manager: EntityManager, result: StockMovementResult) => Promise<void>,
  ): Promise<StockMovementResult> {
    return this.recordExecutionOrderMovementInternal(
      input,
      actor,
      true,
      persistReceipt,
      technicianCustodyLocationId,
    );
  }

  /** Revierte un movimiento confirmado de OT y guarda el recibo dentro de la misma TX. */
  async reverseExecutionOrderMovementForInventoryRequest(
    input: ReverseExecutionOrderMovementInput,
    actor: Pick<JwtPayload, 'sub'>,
    persistReceipt: (
      manager: EntityManager,
      result: StockMovementResult,
      originalStockMovementId: string,
    ) => Promise<void>,
  ): Promise<StockMovementResult> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const transactionResult = await withTransaction(qr.manager, async (manager) => {
        const original = await manager.findOne(StockMovement, {
          where: { tenantId, id: input.originalStockMovementId },
          lock: { mode: 'pessimistic_write' },
        });
        if (
          !original ||
          original.origin !== StockMovementOrigin.EXECUTION_ORDER ||
          original.originContext !== EXECUTION_ORDER_ORIGIN_CONTEXT ||
          original.originRefId !== input.executionOrderId
        ) {
          throw new InventoryBusinessRejection('REVERSAL_ORIGINAL_NOT_FOUND');
        }
        if (original.reversedByMovementId) {
          throw new InventoryBusinessRejection('REVERSAL_ASSET_MOVED');
        }

        const originalLines = await manager
          .createQueryBuilder(StockMovementLine, 'line')
          .addSelect('line.condition')
          .where('line.tenant_id = :tenantId', { tenantId })
          .andWhere('line.movement_id = :movementId', { movementId: original.id })
          .orderBy('line.created_at', 'ASC')
          .addOrderBy('line.id', 'ASC')
          .setLock('pessimistic_write')
          .getMany();
        const negativeLines = originalLines.filter((line) => toNumeric(line.quantity) < 0);
        const sourceLocationIds = new Set(negativeLines.map((line) => line.locationId));
        if (
          originalLines.length === 0 ||
          negativeLines.length === 0 ||
          originalLines.some((line) => toNumeric(line.quantity) === 0) ||
          originalLines.some((line) => line.itemId !== negativeLines[0]?.itemId) ||
          sourceLocationIds.size !== 1
        ) {
          throw new InventoryBusinessRejection('REVERSAL_ORIGINAL_NOT_FOUND');
        }

        // Primero los saldos y después el equipo, como el resto de movimientos.
        await this.lockTargetsWithManager(
          manager,
          tenantId,
          originalLines.map((line) => ({
            itemId: line.itemId,
            locationIds: [line.locationId],
            condition: line.condition,
          })),
        );

        const sourceLine = negativeLines[0]!;
        const sourceLocation = await manager.findOne(StockLocation, {
          where: { tenantId, id: sourceLine.locationId },
          lock: { mode: 'pessimistic_write' },
        });
        if (
          !sourceLocation ||
          sourceLocation.type !== StockLocationType.MOBILE_TECHNICIAN ||
          !(await this.mobileUnits.hadCustodyWithManager(
            manager,
            tenantId,
            sourceLocation,
            original,
            input.technicianCustodyId,
          ))
        ) {
          throw new InventoryBusinessRejection('REVERSAL_ORIGINAL_NOT_FOUND');
        }
        if (sourceLocation.status !== StockLocationStatus.ACTIVE) {
          throw new InventoryBusinessRejection('REVERSAL_CUSTODY_INACTIVE');
        }

        const item = await manager.findOne(InventoryItem, {
          where: { tenantId, id: sourceLine.itemId },
        });
        if (!item) {
          throw new InventoryBusinessRejection('REVERSAL_ORIGINAL_NOT_FOUND');
        }

        const lifecycleEvents = await manager.find(AssetLifecycleEvent, {
          where: { tenantId, stockMovementId: original.id },
          order: { createdAt: 'ASC' },
        });
        if (lifecycleEvents.length > 1) {
          throw new InventoryBusinessRejection('REVERSAL_ORIGINAL_NOT_FOUND');
        }
        const lifecycleEvent = lifecycleEvents[0] ?? null;
        // Sin evento solo se revierte lo consumido sin serial antes de exigirlo: el equipo no se movió.
        if (
          SERIALIZED_TRACKING_MODES.has(item.trackingMode) &&
          !lifecycleEvent &&
          (await this.movedAssetWithManager(manager, tenantId, original.id, item.id))
        ) {
          throw new InventoryBusinessRejection('REVERSAL_ORIGINAL_NOT_FOUND');
        }

        let assetTransition: StockLedgerAssetTransitionInput | undefined;
        let serializedAssetId: string | null = null;
        if (lifecycleEvent) {
          if (!lifecycleEvent.toStatus) {
            throw new InventoryBusinessRejection('REVERSAL_ORIGINAL_NOT_FOUND');
          }
          const asset = await manager.findOne(SerializedAsset, {
            where: { tenantId, id: lifecycleEvent.serializedAssetId },
            lock: { mode: 'pessimistic_write' },
          });
          if (!asset) {
            throw new InventoryBusinessRejection('REVERSAL_ORIGINAL_NOT_FOUND');
          }
          if (
            asset.currentStatus !== lifecycleEvent.toStatus ||
            asset.currentLocationId !== lifecycleEvent.locationId ||
            // En su unidad, el responsable cambia con un relevo sin que el equipo se mueva (ADR-123 D5).
            (asset.currentLocationId !== sourceLocation.id &&
              asset.currentResponsibleRefId !== lifecycleEvent.responsibleRefId) ||
            // El saldo puede alcanzar con otra unidad: decide el equipo.
            (await this.findAssetReservationWithManager(manager, tenantId, asset.id)) ||
            (await this.findPendingWriteOffWithManager(manager, tenantId, asset.id))
          ) {
            throw new InventoryBusinessRejection('REVERSAL_ASSET_MOVED');
          }

          serializedAssetId = asset.id;
          assetTransition = {
            serializedAssetId: asset.id,
            toStatus: SerializedAssetStatus.ASSIGNED_TO_TECHNICIAN,
            currentLocationId: sourceLocation.id,
            currentResponsibleType: InventoryResponsibleType.TECHNICIAN,
            // Vuelve a quien responde hoy por la unidad, aunque lo consumiera el anterior.
            currentResponsibleRefId: sourceLocation.responsibleRefId,
            subscriberRefId: null,
            contractRefId: null,
            eventType: AssetLifecycleEventType.RETURNED,
            allowExecutionOrderReversalRestore: true,
          };

          if (lifecycleEvent.toStatus === SerializedAssetStatus.INSTALLED_COMODATO) {
            const closedLoan = await this.assetLoanService.closeLoanForMovementWithManager(
              manager,
              {
                tenantId,
                serializedAssetId: asset.id,
                stockMovementId: original.id,
                removedAt: new Date(),
              },
            );
            if (!closedLoan) {
              throw new InventoryBusinessRejection('REVERSAL_LOAN_MISMATCH');
            }
          }
        }

        const itemIds = [...new Set(originalLines.map((line) => line.itemId))];
        const beforeByItem = await this.domainEventPublisher.captureItemSnapshots(
          manager,
          tenantId,
          itemIds,
        );
        // Las entradas primero: lo que nunca salió de la custodia se repone antes de descontarlo.
        const reverseLines = originalLines
          .map((line) => ({
            itemId: line.itemId,
            locationId: line.locationId,
            quantity: -toNumeric(line.quantity),
            lotId: line.lotId ?? null,
            serializedAssetId: serializedAssetId ?? line.serializedAssetId,
            unitCost: line.unitCost === null ? null : toNumeric(line.unitCost),
            // Los movimientos anteriores a la migración 247 no la guardaron.
            condition: line.condition ?? StockBalanceCondition.NEW,
          }))
          .sort((a, b) => b.quantity - a.quantity);
        await this.assertReversalStockWithManager(manager, tenantId, reverseLines);
        const result = await this.recordMovementWithManager(
          manager,
          tenantId,
          {
            origin: StockMovementOrigin.EXECUTION_ORDER_REVERSAL,
            originContext: EXECUTION_ORDER_ORIGIN_CONTEXT,
            originRefId: original.id,
            idempotencyKey: `eo-reversal:${input.reversalRequestId}`,
            notes: 'Movimiento de reverso originado desde OT.',
            isReversal: true,
            lines: reverseLines,
            ...(assetTransition ? { assetTransitions: [assetTransition] } : {}),
          },
          actor,
        );

        original.reversedByMovementId = result.movement.id;
        await manager.save(StockMovement, original);
        await persistReceipt(manager, result, original.id);

        return { result, itemIds, beforeByItem };
      });

      await this.publishDomainEventsAfterCommit(
        qr.manager,
        tenantId,
        actor.sub,
        transactionResult.itemIds,
        transactionResult.beforeByItem,
        transactionResult.result,
      );
      return transactionResult.result;
    });
  }

  /** Hay un evento de un equipo del producto escrito en la misma transacción que el movimiento. */
  private async movedAssetWithManager(
    manager: EntityManager,
    tenantId: string,
    movementId: string,
    itemId: string,
  ): Promise<boolean> {
    return manager
      .createQueryBuilder(AssetLifecycleEvent, 'event')
      .innerJoin(SerializedAsset, 'asset', 'asset.id = event.serialized_asset_id')
      .innerJoin(StockMovement, 'movement', 'movement.created_at = event.created_at')
      .where('event.tenant_id = :tenantId', { tenantId })
      .andWhere('movement.id = :movementId', { movementId })
      .andWhere('asset.inventory_item_id = :itemId', { itemId })
      .getExists();
  }

  /** Lo que el consumo dejó en su destino debe seguir ahí, sin reservar, para poder devolverlo. */
  private async assertReversalStockWithManager(
    manager: EntityManager,
    tenantId: string,
    lines: Array<
      Pick<StockLedgerLineInput, 'itemId' | 'locationId' | 'quantity'> & {
        lotId: string | null;
        condition: StockBalanceCondition;
      }
    >,
  ): Promise<void> {
    const netByBalance = new Map<string, (typeof lines)[number]>();
    for (const line of lines) {
      const key = `${line.locationId}:${line.lotId}:${line.condition}`;
      const quantity = (netByBalance.get(key)?.quantity ?? 0) + line.quantity;
      netByBalance.set(key, { ...line, quantity: Number(toQuantity(quantity)) });
    }

    for (const { quantity, ...balance } of netByBalance.values()) {
      if (quantity >= 0) continue;
      const { available } = await this.stockBalanceService.getAvailabilityWithManager(
        manager,
        tenantId,
        balance,
      );
      if (available < -quantity) {
        throw new InventoryBusinessRejection('REVERSAL_ASSET_MOVED');
      }
    }
  }

  private async recordExecutionOrderMovementInternal(
    input: ExecutionOrderMovementInput,
    actor: Pick<JwtPayload, 'sub'>,
    validateInventoryRequest: boolean,
    persistReceipt?: (manager: EntityManager, result: StockMovementResult) => Promise<void>,
    resolvedTechnicianCustodyLocationId?: string,
  ): Promise<StockMovementResult> {
    const quantity = input.serialNumber ? 1 : input.quantity;
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const itemIds = [input.itemId];

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const beforeByItem = await this.domainEventPublisher.captureItemSnapshots(
        qr.manager,
        tenantId,
        itemIds,
      );

      const result = await withTransaction(qr.manager, async (manager) => {
        const technicianCustodyLocationId = validateInventoryRequest
          ? resolvedTechnicianCustodyLocationId
          : input.technicianCustodyId;

        if (!technicianCustodyLocationId) {
          throw new InventoryBusinessRejection('CUSTODY_INSUFFICIENT');
        }

        // El lock de ubicación serializa el conjunto completo de lotes y condiciones frente
        // a cualquier ajuste o movimiento que aplique deltas en la custodia o en el destino.
        const locationIds = [
          technicianCustodyLocationId,
          await this.findExecutionOrderDestination(manager, tenantId, input),
        ];
        await this.lockTargetsWithManager(
          manager,
          tenantId,
          executionOrderConditions(input.finalDisposition).map((condition) => ({
            itemId: input.itemId,
            serialNumber: input.serialNumber,
            locationIds,
            condition,
          })),
        );

        let lotAllocations: ExecutionOrderLotAllocation[];

        if (validateInventoryRequest) {
          await this.assertActiveTechnicianCustodyLocation(
            manager,
            tenantId,
            input.technicianCustodyId,
            technicianCustodyLocationId,
          );
          lotAllocations = await this.validateExecutionOrderInventoryRequest(
            manager,
            tenantId,
            input,
            technicianCustodyLocationId,
            quantity,
          );
        } else {
          const serializedAsset = input.serialNumber
            ? await manager.findOne(SerializedAsset, {
                where: {
                  tenantId,
                  inventoryItemId: input.itemId,
                  normalizedSerialNumber: this.serializedAssetService.normalizeSerial(
                    input.serialNumber,
                  ),
                },
              })
            : null;
          lotAllocations = await this.allocateExecutionOrderLots(
            manager,
            tenantId,
            input,
            technicianCustodyLocationId,
            quantity,
            serializedAsset,
          );
        }

        const customerSiteLocationId = await this.resolveExecutionOrderCustomerSiteLocation(
          manager,
          tenantId,
          input,
        );
        const mainWarehouseLocationId =
          input.finalDisposition === InventoryDisposition.RETURNED_TO_WAREHOUSE
            ? await this.resolveMainWarehouseLocationId(manager, tenantId)
            : null;

        const currentLocationId = this.resolveExecutionOrderCurrentLocationId({
          input,
          technicianCustodyLocationId,
          customerSiteLocationId,
          mainWarehouseLocationId,
        });

        const movementResult = await this.recordMovementWithManager(
          manager,
          tenantId,
          {
            origin: StockMovementOrigin.EXECUTION_ORDER,
            originContext: EXECUTION_ORDER_ORIGIN_CONTEXT,
            originRefId: input.executionOrderId,
            idempotencyKey:
              input.idempotencyKey?.trim() ??
              `eo:${input.executionOrderId}:${input.itemId}:${input.technicianCustodyId}:${input.action}:${input.serialNumber ?? quantity}`,
            notes: `Movimiento originado desde OT (${input.action}).`,
            lines: this.buildExecutionOrderMovementLines(
              input,
              lotAllocations,
              technicianCustodyLocationId,
              customerSiteLocationId,
              mainWarehouseLocationId,
            ),
            assetTransitions:
              input.serialNumber != null
                ? [
                    {
                      serialNumber: input.serialNumber,
                      toStatus: this.mapExecutionOrderDispositionToStatus(input.finalDisposition),
                      currentLocationId,
                      currentResponsibleType: this.mapExecutionOrderResponsibleType(
                        input.finalDisposition,
                      ),
                      currentResponsibleRefId: this.mapExecutionOrderResponsibleRefId(
                        input,
                        customerSiteLocationId,
                      ),
                      subscriberRefId:
                        input.finalDisposition === InventoryDisposition.INSTALLED_AT_CUSTOMER
                          ? (input.subscriberId ?? null)
                          : null,
                      contractRefId:
                        input.finalDisposition === InventoryDisposition.INSTALLED_AT_CUSTOMER
                          ? (input.contractRefId ?? null)
                          : null,
                      eventType: AssetLifecycleEventType.INSTALLED,
                    },
                  ]
                : [],
          },
          actor,
        );

        if (
          input.finalDisposition === InventoryDisposition.INSTALLED_AT_CUSTOMER &&
          input.serialNumber != null &&
          input.subscriberId
        ) {
          const asset = await this.serializedAssetService.resolveForMovementWithManager(
            manager,
            tenantId,
            { serialNumber: input.serialNumber },
          );

          if (asset) {
            await this.assetLoanService.openLoanWithManager(manager, {
              tenantId,
              serializedAssetId: asset.id,
              subscriberRefId: input.subscriberId,
              contractRefId: input.contractRefId ?? null,
              installedAt: new Date(),
              executionOrderRefId: input.executionOrderId,
              stockMovementId: movementResult.movement.id,
            });
          }
        }

        if (persistReceipt) {
          await persistReceipt(manager, movementResult);
        }

        return movementResult;
      });

      await this.publishDomainEventsAfterCommit(
        qr.manager,
        tenantId,
        actor.sub,
        itemIds,
        beforeByItem,
        result,
      );

      return result;
    });
  }

  private async validateExecutionOrderInventoryRequest(
    manager: EntityManager,
    tenantId: string,
    input: ExecutionOrderMovementInput,
    technicianCustodyLocationId: string,
    quantity: number,
  ): Promise<ExecutionOrderLotAllocation[]> {
    const item = await manager.findOne(InventoryItem, { where: { tenantId, id: input.itemId } });
    if (!item || item.status !== InventoryItemStatus.ACTIVE) {
      throw new InventoryBusinessRejection('ITEM_INACTIVE');
    }
    if (
      SERIALIZED_TRACKING_MODES.has(item.trackingMode) &&
      (!input.serialNumber || input.quantity !== 1)
    ) {
      throw new InventoryBusinessRejection('SERIAL_NOT_IN_CUSTODY');
    }

    let asset: SerializedAsset | null = null;
    if (input.serialNumber) {
      const normalizedSerial = this.serializedAssetService.normalizeSerial(input.serialNumber);
      asset = await manager.findOne(SerializedAsset, {
        where: {
          tenantId,
          inventoryItemId: input.itemId,
          normalizedSerialNumber: normalizedSerial,
        },
      });
      if (
        !asset ||
        asset.currentLocationId !== technicianCustodyLocationId ||
        asset.currentStatus !== SerializedAssetStatus.ASSIGNED_TO_TECHNICIAN ||
        asset.currentResponsibleType !== InventoryResponsibleType.TECHNICIAN
      ) {
        throw new InventoryBusinessRejection('SERIAL_NOT_IN_CUSTODY');
      }
    }

    return this.allocateExecutionOrderLots(
      manager,
      tenantId,
      input,
      technicianCustodyLocationId,
      quantity,
      asset,
    );
  }

  private async allocateExecutionOrderLots(
    manager: EntityManager,
    tenantId: string,
    input: ExecutionOrderMovementInput,
    technicianCustodyLocationId: string,
    quantity: number,
    asset: SerializedAsset | null,
  ): Promise<ExecutionOrderLotAllocation[]> {
    const assetCondition =
      asset && (await this.assetConditionWithManager(manager, tenantId, asset));
    const allowedConditions = executionOrderConditions(input.finalDisposition);
    if (assetCondition && !allowedConditions.includes(assetCondition)) {
      throw new InventoryBusinessRejection('CUSTODY_INSUFFICIENT');
    }
    const serializedAssetLotId = asset?.lotId ?? null;
    // Primero la condición del equipo y después lo nuevo; en cada una, el orden de lotes de siempre.
    const conditions = assetCondition ? assetBalanceConditions(assetCondition) : allowedConditions;
    const lotAvailabilities: Array<StockLotAvailability & { condition: StockBalanceCondition }> =
      [];
    for (const condition of conditions) {
      const lots = await this.stockBalanceService.getLotAvailabilitiesWithManager(
        manager,
        tenantId,
        { itemId: input.itemId, locationId: technicianCustodyLocationId, condition },
      );
      lotAvailabilities.push(...lots.map((lot) => ({ ...lot, condition })));
    }

    if (input.serialNumber && serializedAssetLotId !== null) {
      // Los movimientos antiguos dejaron saldo sin lote: respalda al lote del equipo.
      const balance = conditions
        .flatMap((condition) =>
          [serializedAssetLotId, null].flatMap((lotId) =>
            lotAvailabilities.filter((lot) => lot.lotId === lotId && lot.condition === condition),
          ),
        )
        .find((lot) => lot.available >= quantity);
      if (!balance) {
        throw new InventoryBusinessRejection('CUSTODY_INSUFFICIENT');
      }
      return [{ lotId: balance.lotId, condition: balance.condition, quantity }];
    }

    const allocations = allocateLots(lotAvailabilities, quantity);
    if (!allocations) {
      throw new InventoryBusinessRejection('CUSTODY_INSUFFICIENT');
    }

    return allocations;
  }

  private async assertActiveTechnicianCustodyLocation(
    manager: EntityManager,
    tenantId: string,
    responsibleRefId: string,
    locationId: string,
  ): Promise<void> {
    const location = await manager.findOne(StockLocation, {
      where: {
        tenantId,
        id: locationId,
        responsibleRefId,
        type: StockLocationType.MOBILE_TECHNICIAN,
        status: StockLocationStatus.ACTIVE,
      },
      lock: { mode: 'pessimistic_write' },
    });

    if (!location) {
      throw new InventoryBusinessRejection('CUSTODY_INSUFFICIENT');
    }
  }

  async recordSale(input: SaleMovementInput, actor: JwtPayload): Promise<StockMovementResult> {
    const quantity = input.serializedAssetId || input.serialNumber ? 1 : input.quantity;
    // Sin clave del cliente cada petición es una venta nueva: otra igual puede ser legítima.
    const clientKey = input.idempotencyKey?.trim() || null;

    return this.recordMovement(
      {
        origin: StockMovementOrigin.SALE,
        originContext: 'inventory.sale',
        originRefId: input.commercialRefId,
        idempotencyKey: clientKey ?? `sale:${randomUUID()}`,
        notes: input.notes ?? null,
        lines: [
          {
            itemId: input.itemId,
            locationId: input.locationId,
            quantity: -quantity,
            lotId: input.lotId ?? null,
            serializedAssetId: input.serializedAssetId ?? null,
            serialNumber: input.serialNumber ?? null,
          },
        ],
        assetTransitions:
          input.serializedAssetId || input.serialNumber
            ? [
                {
                  serializedAssetId: input.serializedAssetId ?? null,
                  serialNumber: input.serialNumber ?? null,
                  toStatus: SerializedAssetStatus.SOLD,
                  currentLocationId: null,
                  currentResponsibleType: InventoryResponsibleType.NONE,
                  currentResponsibleRefId: null,
                  eventType: AssetLifecycleEventType.SOLD,
                },
              ]
            : [],
      },
      actor,
      clientKey
        ? (manager, tenantId) =>
            this.findRegisteredMovement(manager, tenantId, clientKey, {
              origin: StockMovementOrigin.SALE,
              originContext: 'inventory.sale',
              originRefId: input.commercialRefId,
              notes: input.notes ?? null,
              item: input,
              deltas: () => [[input.locationId, -Number(toQuantity(quantity))]],
              conflictMessage: (movementNumber) =>
                `Esta venta ya se registró como ${movementNumber} con otros datos. ` +
                'Revisa el Kardex antes de registrar otra.',
            })
        : undefined,
    );
  }

  async recordInternalConsumption(
    input: InternalConsumptionInput,
    actor: JwtPayload,
  ): Promise<StockMovementResult> {
    const quantity = input.serializedAssetId || input.serialNumber ? 1 : input.quantity;
    const clientKey = input.idempotencyKey?.trim() || null;

    return this.recordMovement(
      {
        origin: StockMovementOrigin.INTERNAL_CONSUMPTION,
        originContext: 'inventory.internal-consumption',
        originRefId: input.costCenterRefId,
        idempotencyKey: clientKey ?? `internal:${randomUUID()}`,
        notes: input.notes ?? input.reason,
        lines: [
          {
            itemId: input.itemId,
            locationId: input.locationId,
            quantity: -quantity,
            lotId: input.lotId ?? null,
            serializedAssetId: input.serializedAssetId ?? null,
            serialNumber: input.serialNumber ?? null,
          },
        ],
        assetTransitions:
          input.serializedAssetId || input.serialNumber
            ? [
                {
                  serializedAssetId: input.serializedAssetId ?? null,
                  serialNumber: input.serialNumber ?? null,
                  toStatus: SerializedAssetStatus.INTERNAL_CONSUMED,
                  currentLocationId: null,
                  currentResponsibleType: InventoryResponsibleType.NONE,
                  currentResponsibleRefId: null,
                  eventType: AssetLifecycleEventType.CONSUMED,
                },
              ]
            : [],
      },
      actor,
      clientKey
        ? (manager, tenantId) =>
            this.findRegisteredMovement(manager, tenantId, clientKey, {
              origin: StockMovementOrigin.INTERNAL_CONSUMPTION,
              originContext: 'inventory.internal-consumption',
              originRefId: input.costCenterRefId,
              // atajo: con notas, el motivo no queda en el movimiento y cambiarlo solo no se
              // detecta. Compararlo cuando se guarde (migración).
              notes: input.notes ?? input.reason,
              item: input,
              deltas: () => [[input.locationId, -Number(toQuantity(quantity))]],
              conflictMessage: (movementNumber) =>
                `Este consumo ya se registró como ${movementNumber} con otros datos. ` +
                'Revisa el Kardex antes de registrar otro.',
            })
        : undefined,
    );
  }

  async recordReturn(input: ReturnAssetInput, actor: JwtPayload): Promise<StockMovementResult> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const hasSerial = Boolean(input.serializedAssetId || input.serialNumber);
    const quantity = hasSerial ? 1 : input.quantity;
    // «En tránsito» es del ciclo de vida de un equipo con serial (HLD MOD12): el material por
    // cantidad entra siempre en el destino.
    const keepsAssetInTransit =
      hasSerial && input.targetStatus === SerializedAssetStatus.IN_TRANSIT;
    const itemIds = [input.itemId];
    // Sin clave del cliente cada petición es una devolución nueva: otra igual puede ser legítima.
    const clientKey = input.idempotencyKey?.trim() || null;
    const idempotencyKey = clientKey ?? `return:${randomUUID()}`;

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const beforeByItem = await this.domainEventPublisher.captureItemSnapshots(
        qr.manager,
        tenantId,
        itemIds,
      );

      const result = await withTransaction(qr.manager, async (manager) => {
        if (clientKey) {
          const moved = Number(toQuantity(quantity));
          // atajo: el retiro a tránsito no guarda el destino y la recepción desde tránsito no
          // guarda el origen: cambiarlos solos no se detecta. Compararlos cuando se guarden
          // (migración).
          const registered = await this.findRegisteredMovement(manager, tenantId, clientKey, {
            origin: StockMovementOrigin.RETURN,
            originContext: 'inventory.return',
            notes: input.notes ?? null,
            item: input,
            // Manda el evento guardado: el estado actual del equipo ya cambió.
            deltas: (event) => {
              if (event?.fromStatus === SerializedAssetStatus.IN_TRANSIT) {
                return [[input.destinationLocationId, moved]];
              }
              return keepsAssetInTransit
                ? [[input.sourceLocationId, -moved]]
                : [
                    [input.sourceLocationId, -moved],
                    [input.destinationLocationId, moved],
                  ];
            },
            toStatus: hasSerial ? input.targetStatus! : undefined,
            conflictMessage: (movementNumber) =>
              `Esta devolución ya se registró como ${movementNumber} con otros datos. ` +
              'Revisa el Kardex antes de registrar otra.',
          });
          if (registered) {
            return registered;
          }
        }

        // También el retiro a tránsito, que no llega a sumar en su destino.
        const destination = await this.findLocation(manager, tenantId, input.destinationLocationId);
        if (destination && MOBILE_TRANSFER_LOCATION_TYPES.has(destination.type)) {
          throw new BadRequestException(RETURN_TO_UNIT_MESSAGE);
        }

        await this.lockTargetsWithManager(
          manager,
          tenantId,
          RETURN_CONDITIONS.map((condition) => ({
            ...input,
            condition,
            locationIds: [input.sourceLocationId, input.destinationLocationId],
          })),
        );

        // Sin serial solo se movería el saldo: el equipo y su comodato seguirían donde estaban.
        const asset = await this.resolveSerialControlledAssetWithManager(
          manager,
          tenantId,
          input,
          'Este producto se controla por serial. Indica el serial del equipo que devuelves.',
        );
        // Sin cambio de estado ni de lugar, mover existencias sería contar dos veces la devolución
        // y descontar la de otro equipo del mismo sitio.
        if (
          asset &&
          asset.currentStatus === input.targetStatus &&
          asset.currentLocationId === (keepsAssetInTransit ? null : input.destinationLocationId)
        ) {
          throw new BadRequestException(
            'Este equipo ya figura devuelto. Revisa el Kardex antes de registrar otra devolución.',
          );
        }

        if (asset) {
          await this.assertAssetNotReservedWithManager(manager, tenantId, asset);
        }

        // El retiro a tránsito ya descontó el origen: la recepción solo suma en el destino.
        const receivesFromTransit = asset?.currentStatus === SerializedAssetStatus.IN_TRANSIT;
        if (asset && !receivesFromTransit) {
          this.assertAssetAtLocation(asset, input.sourceLocationId);
        }
        if (!receivesFromTransit) {
          await this.assertCanCorrectLocationWithManager(
            manager,
            tenantId,
            await this.findLocation(manager, tenantId, input.sourceLocationId),
            actor.sub,
          );
        }

        // El destino entra con el saldo que sale del origen; desde tránsito, con el del equipo.
        const allocations = asset
          ? [
              {
                ...(await this.resolveAssetBalanceWithManager(manager, tenantId, asset, {
                  lotId: input.lotId,
                  locationId: receivesFromTransit ? undefined : input.sourceLocationId,
                })),
                quantity,
              },
            ]
          : await this.allocateMaterialLotsWithManager(manager, tenantId, {
              itemId: input.itemId,
              locationId: input.sourceLocationId,
              destinationLocationId: input.destinationLocationId,
              lotId: input.lotId,
              quantity,
              conditions: RETURN_CONDITIONS,
            });

        const movementResult = await this.recordMovementWithManager(
          manager,
          tenantId,
          {
            origin: StockMovementOrigin.RETURN,
            originContext: 'inventory.return',
            originRefId: input.serializedAssetId ?? input.serialNumber ?? input.itemId,
            idempotencyKey,
            notes: input.notes ?? null,
            lines: allocations.flatMap((lot) =>
              [
                ...(receivesFromTransit ? [] : [{ locationId: input.sourceLocationId, sign: -1 }]),
                ...(keepsAssetInTransit
                  ? []
                  : [{ locationId: input.destinationLocationId, sign: 1 }]),
              ].map(({ locationId, sign }) => ({
                itemId: input.itemId,
                locationId,
                quantity: sign * lot.quantity,
                lotId: lot.lotId,
                condition: lot.condition,
                serializedAssetId: input.serializedAssetId ?? null,
                serialNumber: input.serialNumber ?? null,
              })),
            ),
            assetTransitions: hasSerial
              ? [
                  {
                    serializedAssetId: input.serializedAssetId ?? null,
                    serialNumber: input.serialNumber ?? null,
                    // El esquema exige el estado cuando hay serial.
                    toStatus: input.targetStatus!,
                    currentLocationId: keepsAssetInTransit ? null : input.destinationLocationId,
                    currentResponsibleType: keepsAssetInTransit
                      ? InventoryResponsibleType.NONE
                      : InventoryResponsibleType.WAREHOUSE,
                    currentResponsibleRefId: null,
                    eventType: AssetLifecycleEventType.RETURNED,
                  },
                ]
              : [],
          },
          actor,
        );

        if (movementResult.created && asset) {
          await this.assetLoanService.closeOpenLoanWithManager(manager, {
            tenantId,
            serializedAssetId: asset.id,
            removedAt: new Date(),
          });
        }

        return movementResult;
      });

      await this.publishDomainEventsAfterCommit(
        qr.manager,
        tenantId,
        actor.sub,
        itemIds,
        beforeByItem,
        result,
      );

      return result;
    });
  }

  /**
   * @internal Baja de activo vía ledger. Uso exclusivo del módulo inventario
   * (`WriteOffService` / flujos internos). No forma parte del contrato público
   * del Modulith: no exponer como endpoint ni invocar desde otros módulos.
   * Preferir `WriteOffService.createRequest` → `approve` (ADR-060).
   */
  async recordWriteOffWithManager(
    manager: EntityManager,
    tenantId: string,
    input: WriteOffAssetInput,
    actor: JwtPayload,
  ): Promise<StockMovementResult> {
    if (!input.locationId && !input.serializedAssetId) {
      throw new BadRequestException('La baja requiere bodega origen.');
    }

    const { asset, balance } = await this.resolveWriteOffWithManager(manager, tenantId, {
      itemId: input.itemId,
      serializedAssetId: input.serializedAssetId,
      locationId: input.locationId,
      quantity: input.serializedAssetId ? 1 : input.quantity,
      reason: input.reason,
    });
    // El retiro a tránsito ya descontó el origen: la línea lo cita, sin cantidad.
    const locationId =
      input.locationId ??
      (await this.lastAssetLocationWithManager(manager, tenantId, input.serializedAssetId!));
    const itemId = asset?.inventoryItemId ?? input.itemId ?? null;
    let allocations: Array<{
      lotId: string | null;
      quantity: number;
      condition?: StockBalanceCondition;
    }> = [{ lotId: null, quantity: 1 }];
    if (balance) {
      allocations = [{ ...balance, quantity: 1 }];
    } else if (asset) {
      allocations = [
        {
          lotId: asset.lotId,
          quantity: 0,
          ...(asset.condition ? { condition: asset.condition } : {}),
        },
      ];
    } else if (itemId) {
      allocations = await this.allocateWriteOffWithManager(manager, tenantId, {
        itemId,
        locationId,
        quantity: input.quantity,
        reason: input.reason,
      });
    }

    const result = await this.recordMovementWithManager(
      manager,
      tenantId,
      {
        origin: StockMovementOrigin.WRITE_OFF,
        originContext: 'inventory.write-off',
        originRefId: input.serializedAssetId ?? itemId,
        idempotencyKey:
          input.idempotencyKey?.trim() ??
          `writeoff:${input.serializedAssetId ?? input.itemId}:${input.reason}:${locationId}`,
        notes: input.notes ?? null,
        lines: itemId
          ? allocations.map((lot) => ({
              itemId,
              locationId,
              quantity: -lot.quantity,
              lotId: lot.lotId,
              ...(lot.condition ? { condition: lot.condition } : {}),
              serializedAssetId: input.serializedAssetId ?? null,
            }))
          : [],
        assetTransitions:
          input.serializedAssetId != null
            ? [
                {
                  serializedAssetId: input.serializedAssetId,
                  toStatus: resolveWriteOffAssetStatus(input.reason),
                  currentLocationId: null,
                  currentResponsibleType: InventoryResponsibleType.NONE,
                  currentResponsibleRefId: null,
                  eventType:
                    resolveWriteOffAssetStatus(input.reason) === SerializedAssetStatus.LOST
                      ? AssetLifecycleEventType.STATUS_CHANGED
                      : AssetLifecycleEventType.WRITTEN_OFF,
                },
              ]
            : [],
      },
      actor,
    );

    if (input.serializedAssetId != null) {
      await this.assetLoanService.closeOpenLoanWithManager(manager, {
        tenantId,
        serializedAssetId: input.serializedAssetId,
        removedAt: new Date(),
      });
    }

    return result;
  }

  /** De dónde salió un equipo que hoy no figura en ninguna ubicación. */
  async findLastAssetLocationWithManager(
    manager: EntityManager,
    tenantId: string,
    serializedAssetId: string,
  ): Promise<string | null> {
    const event = await manager.findOne(AssetLifecycleEvent, {
      where: { tenantId, serializedAssetId, locationId: Not(IsNull()) },
      order: { createdAt: 'DESC' },
    });
    return event?.locationId ?? null;
  }

  private async lastAssetLocationWithManager(
    manager: EntityManager,
    tenantId: string,
    serializedAssetId: string,
  ): Promise<string> {
    const locationId = await this.findLastAssetLocationWithManager(
      manager,
      tenantId,
      serializedAssetId,
    );
    if (!locationId) {
      throw new BadRequestException(
        'No figura la última ubicación de este equipo. Registra su devolución a bodega y ' +
          'solicita la baja desde allí.',
      );
    }
    return locationId;
  }

  async recordAdjustment(
    input: CreateStockAdjustmentInput,
    actor: JwtPayload,
  ): Promise<StockMovementResult> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const itemIds = [input.itemId];
    const idempotencyKey = input.idempotencyKey.trim();

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const beforeByItem = await this.domainEventPublisher.captureItemSnapshots(
        qr.manager,
        tenantId,
        itemIds,
      );

      const result = await withTransaction(qr.manager, async (manager) => {
        const registered = await this.findRegisteredMovement(manager, tenantId, idempotencyKey, {
          origin: StockMovementOrigin.ADJUSTMENT,
          originContext: 'inventory.adjustment',
          originRefId: input.reason,
          notes: input.notes ?? null,
          item: input,
          condition: input.condition ?? StockBalanceCondition.NEW,
          deltas: () => [[input.locationId, Number(toQuantity(input.quantityDelta))]],
          conflictMessage: (movementNumber) =>
            `Este ajuste ya se registró como ${movementNumber} con otros datos. ` +
            'Revisa el Kardex antes de registrar otro.',
        });
        if (registered) {
          return registered;
        }

        const item = await manager.findOne(InventoryItem, {
          where: { id: input.itemId, tenantId },
        });

        if (!item) {
          throw new NotFoundException('El ítem de inventario no existe.');
        }

        if (SERIALIZED_TRACKING_MODES.has(item.trackingMode)) {
          throw new BadRequestException(
            'Los ítems serializados no admiten ajuste manual. Use retorno o baja según el caso.',
          );
        }

        const location = await this.findLocation(manager, tenantId, input.locationId);
        if (!location) {
          throw new NotFoundException('La bodega indicada no existe.');
        }

        const isUnit = await this.assertCanCorrectLocationWithManager(
          manager,
          tenantId,
          location,
          actor.sub,
        );
        if (
          isUnit &&
          input.quantityDelta < 0 &&
          input.reason !== StockAdjustmentReason.CORRECTION
        ) {
          throw new BadRequestException(
            'En una unidad móvil, lo perdido o dañado se registra en Bajas. Un ajuste solo resta ' +
              'para corregir un registro.',
          );
        }

        return this.recordMovementWithManager(
          manager,
          tenantId,
          {
            origin: StockMovementOrigin.ADJUSTMENT,
            originContext: 'inventory.adjustment',
            originRefId: input.reason,
            idempotencyKey,
            notes: input.notes ?? null,
            lines: [
              {
                itemId: input.itemId,
                locationId: input.locationId,
                lotId: input.lotId ?? null,
                ...(input.condition ? { condition: input.condition } : {}),
                quantity: input.quantityDelta,
              },
            ],
          },
          actor,
        );
      });

      await this.publishDomainEventsAfterCommit(
        qr.manager,
        tenantId,
        actor.sub,
        itemIds,
        beforeByItem,
        result,
      );

      return result;
    });
  }

  /**
   * Bloquea la unidad móvil y comprueba que quien ajusta, cuenta o saca sus existencias no la
   * integre ni la apoye (ADR-123 D11). Devuelve si la ubicación es una unidad; las bodegas no cambian.
   */
  async assertCanCorrectLocationWithManager(
    manager: EntityManager,
    tenantId: string,
    location: StockLocation | null,
    userId: string,
  ): Promise<boolean> {
    if (!location || !MOBILE_TRANSFER_LOCATION_TYPES.has(location.type)) {
      return false;
    }
    await lockMobileUnitsWithManager(manager, tenantId, [location.id]);
    await this.mobileUnits.assertNotPartyWithManager(
      manager,
      tenantId,
      { locationId: location.id, movementId: null, handoverId: null, absenceId: null },
      userId,
      'Integras o apoyas esta unidad móvil. Debe registrarlo otra persona.',
    );
    return true;
  }

  private async findLocation(
    manager: EntityManager,
    tenantId: string,
    locationId: string,
  ): Promise<StockLocation | null> {
    return manager.findOne(StockLocation, {
      where: { id: locationId, tenantId },
    });
  }

  private async getLocationOnHand(
    manager: EntityManager,
    tenantId: string,
    locationId: string,
  ): Promise<number> {
    const balances = await manager.find(StockBalance, {
      where: { tenantId, locationId },
    });

    return balances.reduce((total, balance) => total + toNumeric(balance.quantityOnHand), 0);
  }

  private async assertDestinationCapacity(
    manager: EntityManager,
    tenantId: string,
    destinationLocation: StockLocation,
    incomingQuantity: number,
  ): Promise<void> {
    if (!MOBILE_TRANSFER_LOCATION_TYPES.has(destinationLocation.type)) {
      return;
    }

    if (!destinationLocation.responsibleRefId) {
      throw new BadRequestException('La bodega móvil destino requiere responsable.');
    }

    if (!destinationLocation.maxCapacity) {
      return;
    }

    const currentOnHand = await this.getLocationOnHand(manager, tenantId, destinationLocation.id);
    const nextOnHand = currentOnHand + incomingQuantity;

    if (nextOnHand > toNumeric(destinationLocation.maxCapacity)) {
      throw new BadRequestException('La bodega móvil destino supera su capacidad máxima.');
    }
  }

  private async buildTransferAssetTransitions(
    manager: EntityManager,
    tenantId: string,
    destinationLocation: StockLocation,
    input: Pick<
      TransferStockInput,
      'itemId' | 'sourceLocationId' | 'destinationLocationId' | 'serializedAssetId' | 'serialNumber'
    >,
    resolved?: SerializedAsset | null,
  ): Promise<StockLedgerAssetTransitionInput[]> {
    const asset =
      resolved ??
      (await this.serializedAssetService.resolveForMovementWithManager(manager, tenantId, {
        serializedAssetId: input.serializedAssetId ?? null,
        serialNumber: input.serialNumber ?? null,
      }));

    if (!asset) {
      throw new NotFoundException('Activo serializado no encontrado.');
    }

    if (asset.inventoryItemId !== input.itemId) {
      throw new BadRequestException('El serial indicado no corresponde al ítem seleccionado.');
    }

    if (asset.currentLocationId !== input.sourceLocationId) {
      throw new BadRequestException(
        'El activo serializado no está disponible en la bodega origen.',
      );
    }

    const custody = this.resolveTransferCustody(asset.currentStatus, destinationLocation);

    return [
      {
        serializedAssetId: input.serializedAssetId ?? asset.id,
        serialNumber: input.serialNumber ?? asset.serialNumber ?? null,
        toStatus: custody.toStatus,
        currentLocationId: input.destinationLocationId,
        currentResponsibleType: custody.currentResponsibleType,
        currentResponsibleRefId: custody.currentResponsibleRefId,
        eventType: AssetLifecycleEventType.TRANSFERRED,
      },
    ];
  }

  private resolveTransferCustody(
    currentStatus: SerializedAssetStatus,
    destinationLocation: StockLocation,
  ): {
    toStatus: SerializedAssetStatus;
    currentResponsibleType: InventoryResponsibleType;
    currentResponsibleRefId: string | null;
  } {
    switch (destinationLocation.type) {
      case StockLocationType.MOBILE_TECHNICIAN:
        return {
          toStatus: SerializedAssetStatus.ASSIGNED_TO_TECHNICIAN,
          currentResponsibleType: InventoryResponsibleType.TECHNICIAN,
          currentResponsibleRefId: destinationLocation.responsibleRefId ?? null,
        };
      case StockLocationType.MOBILE_CREW:
        return {
          toStatus: SerializedAssetStatus.ASSIGNED_TO_TECHNICIAN,
          currentResponsibleType: InventoryResponsibleType.CREW,
          currentResponsibleRefId: destinationLocation.responsibleRefId ?? null,
        };
      case StockLocationType.CUSTOMER_SITE:
        return {
          toStatus:
            currentStatus === SerializedAssetStatus.ASSIGNED_TO_TECHNICIAN
              ? SerializedAssetStatus.INSTALLED_COMODATO
              : currentStatus,
          currentResponsibleType: InventoryResponsibleType.CUSTOMER,
          currentResponsibleRefId: destinationLocation.responsibleRefId ?? destinationLocation.id,
        };
      case StockLocationType.SCRAP:
        return {
          toStatus: currentStatus,
          currentResponsibleType: InventoryResponsibleType.NONE,
          currentResponsibleRefId: null,
        };
      case StockLocationType.MAIN_WAREHOUSE:
      case StockLocationType.QUARANTINE:
      case StockLocationType.REPAIR:
      case StockLocationType.INTERNAL_CONSUMPTION:
      default:
        return {
          toStatus:
            currentStatus === SerializedAssetStatus.ASSIGNED_TO_TECHNICIAN
              ? SerializedAssetStatus.AVAILABLE
              : currentStatus,
          currentResponsibleType: InventoryResponsibleType.WAREHOUSE,
          currentResponsibleRefId: null,
        };
    }
  }

  /**
   * Reintento con clave del cliente: el movimiento ya registrado, o 409 si la clave pide otra
   * cosa. Se llama antes de validar: el primer intento ya pudo vaciar el origen o mover el serial.
   */
  private async findRegisteredMovement(
    manager: EntityManager,
    tenantId: string,
    idempotencyKey: string,
    request: {
      origin: StockMovementOrigin;
      originContext: string;
      originRefId?: string;
      notes: string | null;
      item: RegisteredMovementItem;
      /** Solo si la petición la fija; las líneas anteriores a la migración 247 no la guardaron. */
      condition?: StockBalanceCondition | undefined;
      /** Ubicación y cantidad con signo de cada línea esperada, según el evento guardado. */
      deltas: (event: AssetLifecycleEvent | null) => Array<[locationId: string, delta: number]>;
      toStatus?: SerializedAssetStatus | undefined;
      conflictMessage: (movementNumber: string) => string;
    },
  ): Promise<StockMovementResult | null> {
    // El advisory lock es de toda la base: lleva el tenant.
    await acquireIdempotencyTransactionLock(manager, `${tenantId}:${idempotencyKey}`);
    const movement = await manager.findOne(StockMovement, {
      where: { tenantId, idempotencyKey },
    });
    if (!movement) {
      return null;
    }

    const lines = await manager.find(StockMovementLine, {
      where: { tenantId, movementId: movement.id },
      order: { createdAt: 'ASC' },
    });
    const event = await manager.findOne(AssetLifecycleEvent, {
      where: { tenantId, stockMovementId: movement.id },
    });
    const deltas = request.deltas(event);
    const { itemId, lotId } = request.item;
    // El servidor repartió por condición y, sin lote en la petición, por lote: se comparan las sumas.
    const compared = mergeSplitLines(lines, Boolean(lotId));
    const sameRequest =
      movement.origin === request.origin &&
      movement.originContext === request.originContext &&
      (request.originRefId === undefined || movement.originRefId === request.originRefId) &&
      movement.notes === request.notes &&
      compared.length === deltas.length &&
      deltas.every(([locationId, delta]) =>
        compared.some(
          (line) =>
            sameId(line.itemId, itemId) &&
            sameId(line.locationId, locationId) &&
            (!lotId || sameId(line.lotId, lotId)) &&
            line.quantity === delta,
        ),
      ) &&
      (!request.condition ||
        (await manager.count(StockMovementLine, {
          where: { tenantId, movementId: movement.id, condition: Not(request.condition) },
        })) === 0) &&
      (await this.movedRequestedAsset(manager, tenantId, event, request.item, request.toStatus));

    if (!sameRequest) {
      throw new ConflictException(request.conflictMessage(movement.movementNumber));
    }

    return { movement, lines, created: false };
  }

  /** El serial enviado como texto no queda en la línea: sale del evento de ciclo de vida. */
  private async movedRequestedAsset(
    manager: EntityManager,
    tenantId: string,
    event: AssetLifecycleEvent | null,
    input: RegisteredMovementItem,
    toStatus?: SerializedAssetStatus,
  ): Promise<boolean> {
    if (!input.serializedAssetId && !input.serialNumber) {
      return !event;
    }
    if (!event || (toStatus && event.toStatus !== toStatus)) {
      return false;
    }
    if (input.serializedAssetId) {
      return sameId(event.serializedAssetId, input.serializedAssetId);
    }

    const asset = await manager.findOne(SerializedAsset, {
      where: { id: event.serializedAssetId, tenantId },
    });
    return (
      asset?.normalizedSerialNumber ===
      this.serializedAssetService.normalizeSerial(input.serialNumber!)
    );
  }

  private buildTransferNotes(input: TransferStockInput): string {
    const notes = [
      `Acta: ${input.handoffReference.trim()}`,
      input.handoffNotes?.trim(),
      input.notes?.trim(),
    ].filter((value): value is string => Boolean(value && value.length > 0));

    return notes.join(' | ');
  }

  private async generateMovementNumber(manager: EntityManager, tenantId: string): Promise<string> {
    await acquireSequenceLock(manager, tenantId, 'MOV-');
    const latestMovement = await manager
      .createQueryBuilder(StockMovement, 'movement')
      .where('movement.tenant_id = :tenantId', { tenantId })
      .andWhere("movement.movement_number LIKE 'MOV-%'")
      .orderBy('movement.movement_number', 'DESC')
      .getOne();

    const latestSequence = latestMovement?.movementNumber.split('-').at(-1) ?? '000001';
    const nextSequence = (Number.parseInt(latestSequence, 10) + 1).toString().padStart(6, '0');
    return `MOV-${nextSequence}`;
  }

  private mapExecutionOrderDispositionToStatus(
    finalDisposition: InventoryDisposition,
  ): SerializedAssetStatus {
    switch (finalDisposition) {
      case InventoryDisposition.INSTALLED_AT_CUSTOMER:
        return SerializedAssetStatus.INSTALLED_COMODATO;
      case InventoryDisposition.INTERNAL_CONSUMPTION:
        return SerializedAssetStatus.INTERNAL_CONSUMED;
      case InventoryDisposition.DAMAGED_OR_LOST:
        return SerializedAssetStatus.LOST;
      case InventoryDisposition.RETURNED_TO_WAREHOUSE:
        return SerializedAssetStatus.AVAILABLE;
      case InventoryDisposition.RETURNED_TO_TECHNICIAN_STOCK:
      default:
        return SerializedAssetStatus.ASSIGNED_TO_TECHNICIAN;
    }
  }

  private mapExecutionOrderResponsibleType(
    finalDisposition: InventoryDisposition,
  ): InventoryResponsibleType {
    switch (finalDisposition) {
      case InventoryDisposition.INSTALLED_AT_CUSTOMER:
        return InventoryResponsibleType.CUSTOMER;
      case InventoryDisposition.RETURNED_TO_TECHNICIAN_STOCK:
        return InventoryResponsibleType.TECHNICIAN;
      case InventoryDisposition.RETURNED_TO_WAREHOUSE:
        return InventoryResponsibleType.WAREHOUSE;
      default:
        return InventoryResponsibleType.NONE;
    }
  }

  private resolveExecutionOrderCurrentLocationId(input: {
    input: ExecutionOrderMovementInput;
    technicianCustodyLocationId: string;
    customerSiteLocationId: string | null;
    mainWarehouseLocationId: string | null;
  }): string | null {
    switch (input.input.finalDisposition) {
      case InventoryDisposition.INSTALLED_AT_CUSTOMER:
        return input.customerSiteLocationId;
      case InventoryDisposition.RETURNED_TO_TECHNICIAN_STOCK:
        return input.technicianCustodyLocationId;
      case InventoryDisposition.RETURNED_TO_WAREHOUSE:
        return input.mainWarehouseLocationId;
      default:
        return null;
    }
  }

  /**
   * Destino del movimiento. El sitio del cliente se crea aquí, antes de tomar saldos: quien lo espera
   * no debe retener ninguno.
   */
  private async findExecutionOrderDestination(
    manager: EntityManager,
    tenantId: string,
    input: ExecutionOrderMovementInput,
  ): Promise<string | null> {
    const subscriberId = input.subscriberId?.trim();
    switch (input.finalDisposition) {
      case InventoryDisposition.INSTALLED_AT_CUSTOMER:
        return (
          input.customerSiteLocationId?.trim() ||
          (subscriberId
            ? ((await this.customerSiteLocationResolver?.resolveOrCreateWithManager(
                manager,
                tenantId,
                subscriberId,
              )) ?? null)
            : null)
        );
      case InventoryDisposition.RETURNED_TO_WAREHOUSE:
        return (await this.findMainWarehouse(manager, tenantId))?.id ?? null;
      default:
        return null;
    }
  }

  private async resolveExecutionOrderCustomerSiteLocation(
    manager: EntityManager,
    tenantId: string,
    input: ExecutionOrderMovementInput,
  ): Promise<string | null> {
    if (input.finalDisposition !== InventoryDisposition.INSTALLED_AT_CUSTOMER) {
      return null;
    }

    if (input.customerSiteLocationId?.trim()) {
      return input.customerSiteLocationId.trim();
    }

    if (!input.subscriberId?.trim()) {
      throw new BadRequestException(
        'La instalación en sitio cliente requiere subscriberId o customerSiteLocationId.',
      );
    }

    if (!this.customerSiteLocationResolver) {
      throw new BadRequestException(
        'No hay resolver configurado para ubicar CUSTOMER_SITE del suscriptor.',
      );
    }

    return this.customerSiteLocationResolver.resolveOrCreateWithManager(
      manager,
      tenantId,
      input.subscriberId.trim(),
    );
  }

  private buildExecutionOrderMovementLines(
    input: ExecutionOrderMovementInput,
    lotAllocations: ExecutionOrderLotAllocation[],
    technicianCustodyLocationId: string,
    customerSiteLocationId: string | null,
    mainWarehouseLocationId: string | null,
  ): StockLedgerLineInput[] {
    const lines: StockLedgerLineInput[] = [];
    for (const allocation of lotAllocations) {
      lines.push({
        itemId: input.itemId,
        locationId: technicianCustodyLocationId,
        quantity: -allocation.quantity,
        lotId: allocation.lotId,
        condition: allocation.condition,
        serializedAssetId: null,
        serialNumber: input.serialNumber ?? null,
      });

      if (
        input.finalDisposition === InventoryDisposition.INSTALLED_AT_CUSTOMER &&
        customerSiteLocationId
      ) {
        lines.push({
          itemId: input.itemId,
          locationId: customerSiteLocationId,
          quantity: allocation.quantity,
          lotId: allocation.lotId,
          condition: allocation.condition,
          serializedAssetId: null,
          serialNumber: input.serialNumber ?? null,
        });
      }

      if (input.finalDisposition === InventoryDisposition.RETURNED_TO_WAREHOUSE) {
        if (!mainWarehouseLocationId) {
          throw new BadRequestException(
            'No fue posible resolver la bodega principal para registrar la devolución.',
          );
        }
        lines.push({
          itemId: input.itemId,
          locationId: mainWarehouseLocationId,
          quantity: allocation.quantity,
          lotId: allocation.lotId,
          condition: allocation.condition,
          serializedAssetId: null,
          serialNumber: input.serialNumber ?? null,
        });
      }

      if (input.finalDisposition === InventoryDisposition.RETURNED_TO_TECHNICIAN_STOCK) {
        lines.push({
          itemId: input.itemId,
          locationId: technicianCustodyLocationId,
          quantity: allocation.quantity,
          lotId: allocation.lotId,
          condition: allocation.condition,
          serializedAssetId: null,
          serialNumber: input.serialNumber ?? null,
        });
      }
    }

    return lines;
  }

  private async resolveMainWarehouseLocationId(
    manager: EntityManager,
    tenantId: string,
  ): Promise<string> {
    const location = await this.findMainWarehouse(manager, tenantId);

    if (!location) {
      throw new BadRequestException('No hay una bodega principal configurada para este tenant.');
    }

    return location.id;
  }

  private findMainWarehouse(
    manager: EntityManager,
    tenantId: string,
  ): Promise<StockLocation | null> {
    return manager.findOne(StockLocation, {
      where: { tenantId, type: StockLocationType.MAIN_WAREHOUSE },
      order: { createdAt: 'ASC' },
    });
  }

  private mapExecutionOrderResponsibleRefId(
    input: ExecutionOrderMovementInput,
    customerSiteLocationId: string | null,
  ): string | null {
    switch (input.finalDisposition) {
      case InventoryDisposition.INSTALLED_AT_CUSTOMER:
        return input.subscriberId?.trim() ?? customerSiteLocationId;
      case InventoryDisposition.RETURNED_TO_TECHNICIAN_STOCK:
        return input.technicianCustodyId;
      default:
        return null;
    }
  }
}
