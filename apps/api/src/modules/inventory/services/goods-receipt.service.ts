import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import {
  GoodsReceipt,
  GoodsReceiptLine,
  InventoryItem,
  PurchaseOrder,
  PurchaseOrderLine,
  PurchaseRequest,
  StockLot,
  StockMovement,
  StockMovementLine,
  TenantContext,
  runInTenantSchema,
} from '@iwana/db';
import {
  AssetLifecycleEventType,
  GoodsReceiptStatus,
  InventoryResponsibleType,
  InventoryTrackingMode,
  PurchaseOrderStatus,
  SerializedAssetStatus,
  StockMovementOrigin,
} from '@iwana/shared';
import { ReceivePurchaseOrderInput, ReceivePurchaseOrderSchema } from '../dto';
import { resolveReceiptUomConversion } from '../utils/uom-conversion';
import { hashRequest } from '../utils/request-hash';
import { generateSequentialNumber } from '../utils/sequential-number';
import { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { syncPurchaseRequestWithOrders } from './purchase-request-sync';
import { PurchasingService, toCents } from './purchasing.service';
import { InventoryCostingService } from './inventory-costing.service';
import { assertActiveDestinationWithManager } from './destination-location.util';
import { acquireIdempotencyTransactionLock } from './inventory-postgres.util';
import { lockPurchaseEntryWithManager } from './movement-locks.util';
import {
  InventoryDomainEventPublisher,
  type ItemStockThresholdSnapshot,
} from './inventory-domain-event-publisher.service';
import { SerializedAssetService } from './serialized-asset.service';
import { StockLedgerService } from './stock-ledger.service';

async function withTransaction<T>(
  manager: EntityManager,
  work: (transactionManager: EntityManager) => Promise<T>,
): Promise<T> {
  if (typeof manager.transaction === 'function') {
    return manager.transaction(work);
  }

  return work(manager);
}

function toQuantity(value: number): string {
  return value.toFixed(2);
}

function toNumeric(value: string): number {
  return Number.parseFloat(value);
}

const RECEIPT_ORIGIN_CONTEXT = 'purchasing.receipt';

/** Huella de la petición: con su orden, sin la clave y con los seriales de cada línea sin orden. */
function hashReceiptRequest(
  purchaseOrderId: string,
  { idempotencyKey: _key, lines, ...header }: ReceivePurchaseOrderInput,
): string {
  return hashRequest({
    ...header,
    purchaseOrderId,
    lines: lines.map((line) => ({ ...line, serialNumbers: [...line.serialNumbers].sort() })),
  });
}

@Injectable()
export class GoodsReceiptService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly purchasingService: PurchasingService,
    private readonly stockLedgerService: StockLedgerService,
    private readonly serializedAssetService: SerializedAssetService,
    private readonly inventoryCostingService: InventoryCostingService,
    private readonly domainEventPublisher: InventoryDomainEventPublisher,
  ) {}

  async receivePurchaseOrder(
    purchaseOrderId: string,
    input: ReceivePurchaseOrderInput,
    actor: JwtPayload,
  ) {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const validated = ReceivePurchaseOrderSchema.parse(input);
    // Sin clave no se deriva ninguna: dos recepciones parciales iguales pueden ser legítimas.
    const idempotencyKey = validated.idempotencyKey || null;
    const creationRequestHash = idempotencyKey
      ? hashReceiptRequest(purchaseOrderId, validated)
      : null;

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      let itemIds: string[] = [];
      let beforeByItem = new Map<string, ItemStockThresholdSnapshot>();

      type ReceiveTxResult = {
        receipt: GoodsReceipt;
        movement:
          | Awaited<ReturnType<StockLedgerService['recordMovementWithManager']>>['movement']
          | null;
        lines: Awaited<ReturnType<StockLedgerService['recordMovementWithManager']>>['lines'];
        movementResult: Awaited<ReturnType<StockLedgerService['recordMovementWithManager']>> | null;
      };

      const result = await withTransaction(
        qr.manager,
        async (manager): Promise<ReceiveTxResult> => {
          // Antes de validar: el primer intento ya pudo completar la orden y usar los seriales.
          if (idempotencyKey) {
            await acquireIdempotencyTransactionLock(
              manager,
              `goods-receipt:${tenantId}:${idempotencyKey}`,
            );
            const registered = await manager.findOne(GoodsReceipt, {
              where: { tenantId, idempotencyKey },
              select: { id: true, receiptNumber: true, creationRequestHash: true },
            });
            if (registered) {
              if (registered.creationRequestHash !== creationRequestHash) {
                throw new ConflictException(
                  `Esta recepción ya se registró como ${registered.receiptNumber} con otros ` +
                    'datos. Ciérrala y revisa la orden de compra antes de registrar otra.',
                );
              }
              return this.loadRegistered(manager, tenantId, registered.id);
            }
          }

          // La fila bloqueada atiende las recepciones de la orden una tras otra: la segunda lee
          // el saldo pendiente que dejó la primera.
          const purchaseOrder = await this.purchasingService.requirePurchaseOrder(
            manager,
            tenantId,
            purchaseOrderId,
            { lock: true },
          );

          if (
            ![PurchaseOrderStatus.APPROVED, PurchaseOrderStatus.PARTIALLY_RECEIVED].includes(
              purchaseOrder.status,
            )
          ) {
            throw new BadRequestException(
              'La orden de compra no admite recepción en su estado actual.',
            );
          }

          await assertActiveDestinationWithManager(
            manager,
            tenantId,
            validated.destinationLocationId,
          );

          await lockPurchaseEntryWithManager(
            manager,
            tenantId,
            validated.destinationLocationId,
            validated.lines,
          );

          const purchaseOrderLines = await manager.find(PurchaseOrderLine, {
            where: { tenantId, purchaseOrderId },
            order: { createdAt: 'ASC' },
          });

          const purchaseOrderLineMap = new Map(purchaseOrderLines.map((line) => [line.id, line]));
          const receiptNumber = await generateSequentialNumber(manager, {
            entity: GoodsReceipt,
            alias: 'receipt',
            columnName: 'receipt_number',
            prefix: 'GR-',
            tenantId,
          });
          const receipt = await manager.save(
            GoodsReceipt,
            manager.create(GoodsReceipt, {
              tenantId,
              receiptNumber,
              purchaseOrderId,
              status: validated.status ?? GoodsReceiptStatus.DRAFT,
              receivedAt: validated.receivedAt ? new Date(validated.receivedAt) : new Date(),
              receivedByUserId: actor.sub,
              notes: validated.notes ?? null,
              idempotencyKey,
              creationRequestHash,
            }),
          );

          const movementLines = [];
          const assetTransitions = [];
          const seenSerials = new Set<string>();

          for (const [index, line] of validated.lines.entries()) {
            const purchaseOrderLine = purchaseOrderLineMap.get(line.purchaseOrderLineId);

            if (!purchaseOrderLine || purchaseOrderLine.itemId !== line.itemId) {
              throw new BadRequestException(
                'La línea recibida no corresponde a la orden de compra.',
              );
            }

            const inventoryItem = await manager.findOne(InventoryItem, {
              where: { id: line.itemId, tenantId },
            });

            if (!inventoryItem) {
              throw new NotFoundException(
                'El item de inventario asociado a la recepción no existe.',
              );
            }

            const orderUnitCost = toNumeric(purchaseOrderLine.unitCost);
            if (line.unitCost != null && toCents(line.unitCost) !== toCents(orderUnitCost)) {
              throw new BadRequestException({
                code: 'UNIT_COST_MISMATCH',
                message: 'El costo unitario de la recepción no es el de la orden aprobada.',
              });
            }

            /**
             * Conversión compra → base (ADR-085 D3 · F5b): único punto de
             * conversión de este flujo. La línea conserva la cantidad en
             * unidad de compra; el ledger recibe solo unidad base.
             */
            const uomConversion = resolveReceiptUomConversion(
              inventoryItem,
              line.quantityReceived,
              orderUnitCost,
            );

            const receivedCents = toCents(toNumeric(purchaseOrderLine.receivedQuantity));
            const remainingCents = toCents(toNumeric(purchaseOrderLine.quantity)) - receivedCents;

            const handledCents =
              toCents(line.quantityReceived) +
              toCents(line.quantityShortage) +
              toCents(line.quantityDamaged);

            if (handledCents <= 0) {
              throw new BadRequestException(
                'Cada línea de recepción debe reportar cantidad recibida, faltante o dañada.',
              );
            }

            if (handledCents > remainingCents) {
              throw new BadRequestException(
                'La novedad reportada excede el saldo pendiente de la orden de compra.',
              );
            }

            if (
              [InventoryTrackingMode.SERIALIZED, InventoryTrackingMode.FIXED_ASSET].includes(
                inventoryItem.trackingMode,
              )
            ) {
              // Cada activo es 1 unidad base: con conversión se exige un serial
              // por unidad base (2 cajas × 100 = 200 seriales), no por caja.
              if (line.serialNumbers.length !== uomConversion.baseQuantity) {
                throw new BadRequestException(
                  uomConversion.applies && uomConversion.equivalence
                    ? `Los items serializados deben incluir un serial por cada unidad base recibida (${uomConversion.equivalence}: se esperaban ${uomConversion.baseQuantity} seriales).`
                    : 'Los items serializados deben incluir un serial por cada unidad recibida.',
                );
              }

              for (const serialNumber of line.serialNumbers) {
                const normalizedSerial = this.serializedAssetService.normalizeSerial(serialNumber);
                if (seenSerials.has(normalizedSerial)) {
                  throw new BadRequestException(
                    `El serial ${normalizedSerial} está repetido en la recepción.`,
                  );
                }

                seenSerials.add(normalizedSerial);
              }
            }

            const stockLot =
              line.quantityReceived > 0
                ? await manager.save(
                    StockLot,
                    manager.create(StockLot, {
                      tenantId,
                      itemId: line.itemId,
                      lotNumber: line.lotNumber?.trim() || `LOT-${receiptNumber}-${index + 1}`,
                      expiryDate: line.expiryDate ?? null,
                      goodsReceiptId: receipt.id,
                    }),
                  )
                : null;

            await manager.save(
              GoodsReceiptLine,
              manager.create(GoodsReceiptLine, {
                tenantId,
                goodsReceiptId: receipt.id,
                purchaseOrderLineId: purchaseOrderLine.id,
                itemId: line.itemId,
                quantityReceived: toQuantity(line.quantityReceived),
                quantityShortage: toQuantity(line.quantityShortage),
                quantityDamaged: toQuantity(line.quantityDamaged),
                lotId: stockLot?.id ?? null,
              }),
            );

            if (stockLot) {
              purchaseOrderLine.receivedQuantity = toQuantity(
                (receivedCents + toCents(line.quantityReceived)) / 100,
              );
              await manager.save(PurchaseOrderLine, purchaseOrderLine);

              if (
                [InventoryTrackingMode.SERIALIZED, InventoryTrackingMode.FIXED_ASSET].includes(
                  inventoryItem.trackingMode,
                )
              ) {
                for (const serialNumber of line.serialNumbers) {
                  const asset = await this.serializedAssetService.createReceivedAssetWithManager(
                    manager,
                    {
                      tenantId,
                      inventoryItemId: line.itemId,
                      // El lote del ingreso queda persistido en el activo: sin
                      // él, la salida no puede verificar que el serial
                      // pertenezca al lote elegido (migración 129).
                      lotId: stockLot.id,
                      serialNumber,
                      purchaseOrderRef: purchaseOrder.orderNumber,
                      purchaseDate: receipt.receivedAt.toISOString().slice(0, 10),
                      usefulLifeMonths: inventoryItem.usefulLifeMonths,
                      currentLocationId: validated.destinationLocationId,
                    },
                  );

                  movementLines.push({
                    itemId: line.itemId,
                    locationId: validated.destinationLocationId,
                    quantity: 1,
                    lotId: stockLot.id,
                    serializedAssetId: asset.id,
                    unitCost: uomConversion.baseUnitCost ?? orderUnitCost,
                    condition: line.condition,
                  });

                  assetTransitions.push({
                    serializedAssetId: asset.id,
                    toStatus: SerializedAssetStatus.AVAILABLE,
                    currentLocationId: validated.destinationLocationId,
                    currentResponsibleType: InventoryResponsibleType.WAREHOUSE,
                    currentResponsibleRefId: null,
                    eventType: AssetLifecycleEventType.RECEIVED,
                  });
                }
              } else {
                // El ledger opera siempre en unidad base (Regla 2): con
                // factor, `quantity` es la cantidad convertida, nunca la de
                // compra. La línea de recepción conserva la de compra.
                movementLines.push({
                  itemId: line.itemId,
                  locationId: validated.destinationLocationId,
                  quantity: uomConversion.baseQuantity,
                  lotId: stockLot.id,
                  unitCost: uomConversion.baseUnitCost ?? orderUnitCost,
                  condition: line.condition,
                });
              }
            }
          }

          if (movementLines.length > 0) {
            await this.inventoryCostingService.applyReceiptCostingWithManager(
              manager,
              tenantId,
              movementLines.map((line) => ({
                itemId: line.itemId,
                unitCost: line.unitCost ?? 0,
                quantity: line.quantity,
              })),
            );
          }

          let movementResult: ReceiveTxResult['movementResult'] = null;
          if (movementLines.length > 0) {
            itemIds = [...new Set(movementLines.map((line) => line.itemId))];
            beforeByItem = await this.domainEventPublisher.captureItemSnapshots(
              manager,
              tenantId,
              itemIds,
            );
            movementResult = await this.stockLedgerService.recordMovementWithManager(
              manager,
              tenantId,
              {
                origin: StockMovementOrigin.PURCHASE_RECEIPT,
                originContext: RECEIPT_ORIGIN_CONTEXT,
                originRefId: receipt.id,
                idempotencyKey: `receipt:${purchaseOrderId}:${receipt.id}`,
                notes: validated.notes ?? null,
                lines: movementLines,
                assetTransitions,
              },
              actor,
            );
          }

          // Solo faltantes o dañados: no entró nada y la orden sigue como estaba.
          if (movementLines.length > 0) {
            purchaseOrder.status = purchaseOrderLines.every(
              (line) => toNumeric(line.receivedQuantity) >= toNumeric(line.quantity),
            )
              ? PurchaseOrderStatus.FULLY_RECEIVED
              : PurchaseOrderStatus.PARTIALLY_RECEIVED;
            await manager.save(PurchaseOrder, purchaseOrder);

            const request = purchaseOrder.purchaseRequestId
              ? await manager.findOne(PurchaseRequest, {
                  where: { id: purchaseOrder.purchaseRequestId, tenantId },
                  lock: { mode: 'pessimistic_write' },
                })
              : null;
            if (request) {
              await syncPurchaseRequestWithOrders(
                manager,
                tenantId,
                request,
                purchaseOrderLines.map((line) => line.purchaseRequestLineId),
              );
            }
          }

          receipt.status = this.resolveReceiptStatus(validated, purchaseOrderLines);
          await manager.save(GoodsReceipt, receipt);
          // `save` deja en el objeto la clave y la huella, que no van en la respuesta.
          delete receipt.idempotencyKey;
          delete receipt.creationRequestHash;

          return {
            receipt,
            movement: movementResult?.movement ?? null,
            lines: movementResult?.lines ?? [],
            movementResult,
          };
        },
      );

      if (result.movementResult?.created && itemIds.length > 0) {
        const afterByItem = await this.domainEventPublisher.captureItemSnapshots(
          qr.manager,
          tenantId,
          itemIds,
        );
        this.domainEventPublisher.publishAfterCommittedMovement({
          tenantId,
          actorUserId: actor.sub,
          beforeByItem,
          afterByItem,
          movement: result.movementResult.movement,
          lines: result.movementResult.lines,
          created: result.movementResult.created,
        });
      }

      return {
        receipt: result.receipt,
        movement: result.movement,
        lines: result.lines,
      };
    });
  }

  /** La recepción ya registrada con su movimiento, sin `movementResult`: no se publica de nuevo. */
  private async loadRegistered(manager: EntityManager, tenantId: string, receiptId: string) {
    const receipt = await manager.findOneOrFail(GoodsReceipt, {
      where: { id: receiptId, tenantId },
    });
    const movement = await manager.findOne(StockMovement, {
      where: { tenantId, originContext: RECEIPT_ORIGIN_CONTEXT, originRefId: receiptId },
    });
    const lines = movement
      ? await manager.find(StockMovementLine, {
          where: { tenantId, movementId: movement.id },
          order: { createdAt: 'ASC' },
        })
      : [];
    return { receipt, movement, lines, movementResult: null };
  }

  private resolveReceiptStatus(
    input: ReceivePurchaseOrderInput,
    purchaseOrderLines: PurchaseOrderLine[],
  ): GoodsReceiptStatus {
    if (input.lines.some((line) => line.quantityDamaged > 0)) {
      return GoodsReceiptStatus.WITH_DAMAGES;
    }

    if (input.lines.some((line) => line.quantityShortage > 0)) {
      return GoodsReceiptStatus.WITH_SHORTAGES;
    }

    const orderFullyReceived = purchaseOrderLines.every(
      (line) => toNumeric(line.receivedQuantity) >= toNumeric(line.quantity),
    );

    return orderFullyReceived ? GoodsReceiptStatus.COMPLETED : GoodsReceiptStatus.PARTIAL;
  }
}
