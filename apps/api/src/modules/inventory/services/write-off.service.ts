import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager, Not } from 'typeorm';
import {
  InventoryItem,
  InventoryWriteOff,
  SerializedAsset,
  StockLocation,
  StockMovement,
  StockMovementLine,
  TenantContext,
  runInTenantSchema,
} from '@iwana/db';
import { WriteOffStatus } from '@iwana/shared';
import {
  ListWriteOffsQueryInput,
  ListWriteOffsQuerySchema,
  RejectWriteOffInput,
  RejectWriteOffSchema,
  WriteOffAssetInput,
  WriteOffAssetSchema,
} from '../dto';
import { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { buildPageMeta, clampPage } from '../../../common/pagination';
import type { ListResponse, WriteOffResponders } from '@iwana/shared';
import {
  InventoryDomainEventPublisher,
  type ItemStockThresholdSnapshot,
} from './inventory-domain-event-publisher.service';
import { StockLedgerService, StockMovementResult } from './stock-ledger.service';
import { acquireIdempotencyTransactionLock } from './inventory-postgres.util';
import { WriteOffRespondersService, type StoredResponders } from './write-off-responders.service';

export interface WriteOffLocationSummary {
  id: string;
  name: string;
  code: string | null;
}

export interface WriteOffItemSummary {
  id: string;
  sku: string;
  name: string;
}

export interface WriteOffAssetSummary {
  id: string;
  serialNumber: string;
  inventoryItemId: string;
}

export interface WriteOffMovementSummary {
  id: string;
  movementNumber: string;
}

export interface WriteOffDetail extends Omit<InventoryWriteOff, 'responders'> {
  location: WriteOffLocationSummary | null;
  item: WriteOffItemSummary | null;
  serializedAsset: WriteOffAssetSummary | null;
  movement: WriteOffMovementSummary | null;
  /** Otra baja pendiente del mismo material: producto, ubicación, cantidad y motivo iguales. */
  possibleDuplicate: boolean;
  /**
   * Quiénes respondían; `null` si no fue en una unidad móvil. El campo solo existe para quien puede
   * verlo (ADR-123 D8).
   */
  responders?: WriteOffResponders | null;
}

export interface WriteOffApproveResult {
  writeOff: WriteOffDetail;
  movementResult: StockMovementResult;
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

@Injectable()
export class WriteOffService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly stockLedgerService: StockLedgerService,
    private readonly domainEventPublisher: InventoryDomainEventPublisher,
    private readonly responders: WriteOffRespondersService,
  ) {}

  private toQuantity(value: number): string {
    return value.toFixed(4);
  }

  private parseQuantity(value: string | number): number {
    if (typeof value === 'number') {
      return value;
    }

    return Number.parseFloat(value);
  }

  /** Sin producto en la petición no se compara: la baja guardó el del equipo. */
  private isSameRequest(
    existing: InventoryWriteOff,
    side: StoredResponders['side'],
    request: WriteOffAssetInput,
    quantity: number,
  ): boolean {
    const sameId = (a?: string | null, b?: string | null) =>
      (a?.toLowerCase() ?? null) === (b?.toLowerCase() ?? null);

    return (
      sameId(existing.locationId, request.locationId) &&
      sameId(existing.serializedAssetId, request.serializedAssetId) &&
      (!request.itemId || sameId(existing.itemId, request.itemId)) &&
      this.parseQuantity(existing.quantity) === quantity &&
      existing.reason === request.reason &&
      (existing.notes ?? null) === (request.notes ?? null) &&
      (existing.occurredOn ?? null) === (request.occurredOn ?? null) &&
      // La base devuelve la hora con segundos.
      (existing.occurredTime?.slice(0, 5) ?? null) === (request.occurredTime ?? null) &&
      side === (request.side ?? null)
    );
  }

  private assertApproverDistinct(requestedByUserId: string, actor: JwtPayload): void {
    if (requestedByUserId === actor.sub) {
      throw new BadRequestException(
        'El aprobador no puede ser el mismo usuario que solicitó la baja.',
      );
    }
  }

  private buildLedgerInput(writeOff: InventoryWriteOff): WriteOffAssetInput {
    return {
      itemId: writeOff.itemId,
      serializedAssetId: writeOff.serializedAssetId,
      locationId: writeOff.locationId,
      quantity: writeOff.serializedAssetId ? 1 : this.parseQuantity(writeOff.quantity),
      reason: writeOff.reason,
      notes: writeOff.notes,
      idempotencyKey:
        writeOff.idempotencyKey?.trim() ??
        `writeoff-doc:${writeOff.id}:${writeOff.reason}:${writeOff.locationId ?? 'transito'}`,
    };
  }

  /** Bajas de material con otra pendiente igual, en una sola consulta por página. */
  private async findPossibleDuplicates(
    manager: EntityManager,
    tenantId: string,
    writeOffs: InventoryWriteOff[],
  ): Promise<Set<string>> {
    const ids = writeOffs
      .filter(
        (row) =>
          !row.serializedAssetId && row.itemId && row.status === WriteOffStatus.PENDING_APPROVAL,
      )
      .map((row) => row.id);
    if (ids.length === 0) {
      return new Set();
    }
    const rows = await manager
      .createQueryBuilder(InventoryWriteOff, 'pending')
      .select('pending.id')
      .where('pending.tenant_id = :tenantId AND pending.id IN (:...ids)', { tenantId, ids })
      .andWhere(
        `EXISTS (
           SELECT 1 FROM inventory_write_offs other
            WHERE other.tenant_id = pending.tenant_id
              AND other.id <> pending.id
              AND other.status = pending.status
              AND other.serialized_asset_id IS NULL
              AND other.item_id = pending.item_id
              AND other.location_id = pending.location_id
              AND other.quantity = pending.quantity
              AND other.reason = pending.reason)`,
      )
      .getMany();
    return new Set(rows.map((row) => row.id));
  }

  private async enrichWriteOff(
    manager: EntityManager,
    tenantId: string,
    { responders: _stored, ...writeOff }: InventoryWriteOff,
    withResponders: boolean,
    possibleDuplicates?: Set<string>,
  ): Promise<WriteOffDetail> {
    const duplicates =
      possibleDuplicates ?? (await this.findPossibleDuplicates(manager, tenantId, [writeOff]));
    const location = await (writeOff.locationId
      ? manager.findOne(StockLocation, { where: { id: writeOff.locationId, tenantId } })
      : Promise.resolve(null));
    const serializedAsset = await (writeOff.serializedAssetId
      ? manager.findOne(SerializedAsset, {
          where: { id: writeOff.serializedAssetId, tenantId },
        })
      : Promise.resolve(null));
    // Las bajas antiguas no guardaron el producto: es el del equipo.
    const itemId = writeOff.itemId ?? serializedAsset?.inventoryItemId;
    const item = await (itemId
      ? manager.findOne(InventoryItem, { where: { id: itemId, tenantId } })
      : Promise.resolve(null));
    const movement = await (writeOff.stockMovementId
      ? manager.findOne(StockMovement, { where: { id: writeOff.stockMovementId, tenantId } })
      : Promise.resolve(null));

    return {
      ...writeOff,
      location: location
        ? {
            id: location.id,
            name: location.name,
            code: location.code,
          }
        : null,
      item: item
        ? {
            id: item.id,
            sku: item.sku,
            name: item.name,
          }
        : null,
      serializedAsset: serializedAsset
        ? {
            id: serializedAsset.id,
            serialNumber: serializedAsset.serialNumber ?? '',
            inventoryItemId: serializedAsset.inventoryItemId,
          }
        : null,
      movement: movement
        ? {
            id: movement.id,
            movementNumber: movement.movementNumber,
          }
        : null,
      possibleDuplicate: duplicates.has(writeOff.id),
      ...(withResponders
        ? {
            responders:
              (await this.responders.loadByWriteOff(manager, tenantId, [writeOff.id])).get(
                writeOff.id,
              ) ?? null,
          }
        : {}),
    };
  }

  private async loadMovementResult(
    manager: EntityManager,
    tenantId: string,
    movementId: string,
  ): Promise<StockMovementResult> {
    const movement = await manager.findOne(StockMovement, { where: { id: movementId, tenantId } });

    if (!movement) {
      throw new NotFoundException('El movimiento vinculado a la baja no existe.');
    }

    const lines = await manager.find(StockMovementLine, {
      where: { tenantId, movementId },
      order: { createdAt: 'ASC' },
    });

    return { movement, lines, created: false };
  }

  /** `withResponders`: si quien pide puede ver quiénes respondían (ADR-123 D8, B-1). */
  async createRequest(
    input: WriteOffAssetInput,
    actor: JwtPayload,
    withResponders = false,
  ): Promise<WriteOffDetail> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const validated = WriteOffAssetSchema.parse(input);

    if (!validated.locationId && !validated.serializedAssetId) {
      throw new BadRequestException('La solicitud de baja requiere bodega origen.');
    }

    // Sin ubicación solo se admite un equipo en tránsito: lo comprueba el ledger.
    const locationId = validated.locationId ?? null;
    const quantity = validated.serializedAssetId ? 1 : validated.quantity;
    const timezone = await this.responders.loadTimezone(tenantId);

    return runInTenantSchema(this.dataSource, schemaName, async (qr) =>
      withTransaction(qr.manager, async (manager) => {
        const trimmedKey = validated.idempotencyKey?.trim();

        if (trimmedKey) {
          // El advisory lock es de toda la base: lleva el tenant.
          await acquireIdempotencyTransactionLock(manager, `${tenantId}:write-off:${trimmedKey}`);
          // Solo una rechazada libera su clave; una completada ya descontó.
          const existing = await manager.findOne(InventoryWriteOff, {
            where: {
              tenantId,
              idempotencyKey: trimmedKey,
              status: Not(WriteOffStatus.REJECTED),
            },
            order: { createdAt: 'ASC' },
          });

          if (existing) {
            const side = await this.responders.loadSide(manager, tenantId, existing.id);
            if (!this.isSameRequest(existing, side, validated, quantity)) {
              throw new ConflictException(
                'Esta baja ya se registró con otros datos. ' +
                  'Ciérrala y revisa la lista de Bajas antes de solicitar otra.',
              );
            }
            return this.enrichWriteOff(manager, tenantId, existing, withResponders);
          }
        }

        if (
          locationId &&
          !(await manager.findOne(StockLocation, { where: { id: locationId, tenantId } }))
        ) {
          throw new NotFoundException('La bodega indicada no existe.');
        }

        const asset = await this.stockLedgerService.resolveWriteOffAssetWithManager(
          manager,
          tenantId,
          {
            itemId: validated.itemId,
            serializedAssetId: validated.serializedAssetId,
            locationId,
            quantity,
            reason: validated.reason,
          },
        );

        const itemId = asset?.inventoryItemId ?? validated.itemId ?? null;
        // Con la unidad ya bloqueada por lo anterior: nadie cambia de equipo mientras se calcula.
        const responders = await this.responders.resolveWithManager(
          manager,
          tenantId,
          timezone,
          validated,
          {
            // En tránsito no figura en ninguna: responden los de la unidad de la que salió.
            locationId:
              locationId ??
              (await this.stockLedgerService.findLastAssetLocationWithManager(
                manager,
                tenantId,
                validated.serializedAssetId!,
              )),
            itemId,
            serializedAssetId: validated.serializedAssetId ?? null,
            quantity,
          },
          actor.sub,
        );

        const writeOff = await manager.save(
          InventoryWriteOff,
          manager.create(InventoryWriteOff, {
            tenantId,
            serializedAssetId: validated.serializedAssetId ?? null,
            // Sin producto en la petición, el del equipo.
            itemId,
            locationId,
            quantity: this.toQuantity(quantity),
            idempotencyKey: trimmedKey ?? null,
            reason: validated.reason,
            status: WriteOffStatus.PENDING_APPROVAL,
            requestedByUserId: actor.sub,
            notes: validated.notes ?? null,
            occurredOn: validated.occurredOn ?? null,
            occurredTime: validated.occurredTime ?? null,
            responders,
          }),
        );

        return this.enrichWriteOff(manager, tenantId, writeOff, withResponders);
      }),
    );
  }

  async list(
    query: ListWriteOffsQueryInput,
    withResponders = false,
  ): Promise<ListResponse<WriteOffDetail>> {
    const validated = ListWriteOffsQuerySchema.parse(query);
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    // D-5 / R-4: validar paginación antes de ocupar conexión del pool.
    const { page, limit } = clampPage(validated.page, validated.limit);

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const qb = qr.manager
        .createQueryBuilder(InventoryWriteOff, 'writeOff')
        .where('writeOff.tenant_id = :tenantId', { tenantId });

      if (validated.status) {
        qb.andWhere('writeOff.status = :status', { status: validated.status });
      }

      if (validated.reason) {
        qb.andWhere('writeOff.reason = :reason', { reason: validated.reason });
      }

      if (validated.itemId) {
        // Las bajas antiguas no guardaron el producto: es el del equipo.
        qb.andWhere(
          `(writeOff.item_id = :itemId OR (writeOff.item_id IS NULL AND writeOff.serialized_asset_id IN (
             SELECT asset.id FROM serialized_assets asset
              WHERE asset.tenant_id = :tenantId AND asset.inventory_item_id = :itemId)))`,
          { itemId: validated.itemId },
        );
      }

      if (validated.serializedAssetId) {
        qb.andWhere('writeOff.serialized_asset_id = :serializedAssetId', {
          serializedAssetId: validated.serializedAssetId,
        });
      }

      if (validated.createdFrom) {
        qb.andWhere('writeOff.created_at >= :createdFrom', {
          createdFrom: validated.createdFrom,
        });
      }

      if (validated.createdTo) {
        qb.andWhere('writeOff.created_at <= :createdTo', {
          createdTo: validated.createdTo,
        });
      }

      const total = await qb.clone().getCount();

      qb.orderBy('writeOff.created_at', 'DESC').addOrderBy('writeOff.id', 'DESC');

      const writeOffs = await qb
        .skip((page - 1) * limit)
        .take(limit)
        .getMany();

      const duplicates = await this.findPossibleDuplicates(qr.manager, tenantId, writeOffs);
      const data: WriteOffDetail[] = [];
      for (const writeOff of writeOffs) {
        data.push(
          await this.enrichWriteOff(qr.manager, tenantId, writeOff, withResponders, duplicates),
        );
      }

      return {
        data,
        meta: buildPageMeta({
          total,
          page,
          limit,
          randomAccess: false,
          sortableFields: [],
        }),
      };
    });
  }

  async getById(id: string, withResponders = false): Promise<WriteOffDetail> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const writeOff = await qr.manager.findOne(InventoryWriteOff, { where: { id, tenantId } });

      if (!writeOff) {
        throw new NotFoundException('La solicitud de baja no existe.');
      }

      return this.enrichWriteOff(qr.manager, tenantId, writeOff, withResponders);
    });
  }

  async approve(
    id: string,
    actor: JwtPayload,
    withResponders = false,
  ): Promise<WriteOffApproveResult> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      let itemIds: string[] = [];
      let beforeByItem = new Map<string, ItemStockThresholdSnapshot>();
      let shouldPublish = false;

      const result = await withTransaction(qr.manager, async (manager) => {
        const writeOff = await manager
          .createQueryBuilder(InventoryWriteOff, 'writeOff')
          .setLock('pessimistic_write')
          .where('writeOff.id = :id', { id })
          .andWhere('writeOff.tenant_id = :tenantId', { tenantId })
          .getOne();

        if (!writeOff) {
          throw new NotFoundException('La solicitud de baja no existe.');
        }

        if (writeOff.status === WriteOffStatus.COMPLETED) {
          if (!writeOff.stockMovementId) {
            throw new BadRequestException('La baja completada no tiene movimiento vinculado.');
          }

          const movementResult = await this.loadMovementResult(
            manager,
            tenantId,
            writeOff.stockMovementId,
          );

          return {
            writeOff: await this.enrichWriteOff(manager, tenantId, writeOff, withResponders),
            movementResult,
          };
        }

        if (writeOff.status !== WriteOffStatus.PENDING_APPROVAL) {
          throw new BadRequestException('La solicitud no está pendiente de aprobación.');
        }

        this.assertApproverDistinct(writeOff.requestedByUserId, actor);
        await this.responders.assertCanDecideWithManager(manager, tenantId, id, actor.sub);

        const ledgerInput = this.buildLedgerInput(writeOff);
        if (writeOff.itemId) {
          itemIds = [writeOff.itemId];
        } else if (writeOff.serializedAssetId) {
          const asset = await manager.findOne(SerializedAsset, {
            where: { id: writeOff.serializedAssetId, tenantId },
          });
          itemIds = asset?.inventoryItemId ? [asset.inventoryItemId] : [];
        } else {
          itemIds = [];
        }
        beforeByItem = await this.domainEventPublisher.captureItemSnapshots(
          manager,
          tenantId,
          itemIds,
        );

        const movementResult = await this.stockLedgerService.recordWriteOffWithManager(
          manager,
          tenantId,
          ledgerInput,
          actor,
        );
        // El movimiento de esta baja nace aquí: uno anterior con su clave es de otra operación.
        if (!movementResult.created) {
          throw new ConflictException(
            `Esta baja comparte su clave con el movimiento ${movementResult.movement.movementNumber}. ` +
              'Recházala y solicítala de nuevo.',
          );
        }

        writeOff.status = WriteOffStatus.COMPLETED;
        writeOff.approvedByUserId = actor.sub;
        writeOff.approvedAt = new Date();
        writeOff.stockMovementId = movementResult.movement.id;

        const saved = await manager.save(InventoryWriteOff, writeOff);
        shouldPublish = movementResult.created;

        return {
          writeOff: await this.enrichWriteOff(manager, tenantId, saved, withResponders),
          movementResult,
        };
      });

      if (shouldPublish && itemIds.length > 0) {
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

      return result;
    });
  }

  async reject(
    id: string,
    input: RejectWriteOffInput,
    actor: JwtPayload,
    withResponders = false,
  ): Promise<WriteOffDetail> {
    const validated = RejectWriteOffSchema.parse(input);
    const { tenantId, schemaName } = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, schemaName, async (qr) =>
      withTransaction(qr.manager, async (manager) => {
        const writeOff = await manager
          .createQueryBuilder(InventoryWriteOff, 'writeOff')
          .setLock('pessimistic_write')
          .where('writeOff.id = :id', { id })
          .andWhere('writeOff.tenant_id = :tenantId', { tenantId })
          .getOne();

        if (!writeOff) {
          throw new NotFoundException('La solicitud de baja no existe.');
        }

        if (writeOff.status !== WriteOffStatus.PENDING_APPROVAL) {
          throw new BadRequestException('La solicitud no está pendiente de aprobación.');
        }

        this.assertApproverDistinct(writeOff.requestedByUserId, actor);
        await this.responders.assertCanDecideWithManager(manager, tenantId, id, actor.sub);

        writeOff.status = WriteOffStatus.REJECTED;
        writeOff.rejectedByUserId = actor.sub;
        writeOff.rejectedAt = new Date();
        writeOff.rejectionNotes = validated.notes ?? null;

        const saved = await manager.save(InventoryWriteOff, writeOff);

        return this.enrichWriteOff(manager, tenantId, saved, withResponders);
      }),
    );
  }
}
