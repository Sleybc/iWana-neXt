import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager, In } from 'typeorm';
import { StockBalance, StockLot, TenantContext, runInTenantSchema } from '@iwana/db';
import { StockBalanceCondition } from '@iwana/shared';
import { ListStockBalancesQueryInput, ListStockBalancesQuerySchema } from '../dto';
import {
  clampInventoryLimit,
  dateIdDescCursorParams,
  dateIdDescCursorWhere,
  InventoryPaginatedResult,
  sliceDateIdDescPage,
} from '../../../common/pagination';
import { acquireTransactionAdvisoryLock } from './inventory-postgres.util';

export interface ApplyStockDeltaInput {
  tenantId: string;
  itemId: string;
  locationId: string;
  lotId?: string | null;
  condition?: StockBalanceCondition;
  /** Delta de existencia física (puede ser 0 si solo se ajusta reserva). */
  delta: number;
  /** Delta de reserva comprometida (puede ser 0 si solo se ajusta existencia). */
  reservedDelta?: number;
}

export interface StockAvailability {
  onHand: number;
  reserved: number;
  available: number;
}

export interface StockAvailabilityQuery {
  itemId: string;
  locationId: string;
  lotId?: string | null;
  condition?: StockBalanceCondition;
}

/** Disponible de una tupla de stock antes de agregarlo entre lotes. */
export interface StockLotAvailability {
  lotId: string | null;
  onHand: number;
  reserved: number;
  available: number;
  expiryDate: string | null;
  lotCreatedAt: Date | null;
}

/** Balance con número de lote legible (enriquecido en lectura, no persistido). */
export type StockBalanceWithLotNumber = StockBalance & { lotNumber: string | null };

/** Clave de reserva por tupla (ítem × lote × condición) para el batch de disponible. */
export interface ReservationAvailabilityKey {
  itemId: string;
  lotId: string | null;
  condition: StockBalanceCondition;
}

/** Clave determinística de la tupla de reserva (lote ausente = cadena vacía). */
export function buildReservationAvailabilityKey(key: ReservationAvailabilityKey): string {
  return `${key.itemId}|${key.lotId ?? ''}|${key.condition}`;
}

interface ReservationAggregateRaw {
  itemId: string;
  lotId: string | null;
  condition: StockBalanceCondition;
  sumOnHand: string;
  sumReserved: string;
}

/**
 * Parsea una cantidad `numeric` (la entidad la guarda como string) a number.
 * Canónico para todo cálculo de disponible (MOD12 S1 · B1 lo reutiliza).
 */
export function toNumeric(value: string | number | null | undefined): number {
  if (typeof value === 'number') {
    return value;
  }

  if (!value) {
    return 0;
  }

  return Number.parseFloat(value);
}

/** Formatea una cantidad a decimal string con 2 posiciones (`numeric(12,2)`). */
export function toQuantity(value: number): string {
  return value.toFixed(2);
}

function roundQty(value: number): number {
  return Math.round(value * 100) / 100;
}

export function computeAvailable(onHand: number, reserved: number): number {
  return roundQty(onHand - reserved);
}

export function formatInsufficientAvailableMessage(onHand: number, reserved: number): string {
  return `No hay disponible suficiente: ${toQuantity(onHand)} en existencia, ${toQuantity(reserved)} comprometidos.`;
}

/**
 * Clave determinística de serialización por tupla de balance
 * (tenant × ítem × bodega × lote × condición). El lote ausente se normaliza a `null`
 * para que dos llamadas equivalentes produzcan siempre la misma clave.
 */
export function buildStockBalanceLockKey(input: {
  tenantId: string;
  itemId: string;
  locationId: string;
  lotId?: string | null;
  condition?: StockBalanceCondition;
}): string {
  const condition = input.condition ?? StockBalanceCondition.NEW;
  const lotId = input.lotId ?? 'null';
  return `stock-balance:${input.tenantId}:${input.itemId}:${input.locationId}:${lotId}:${condition}`;
}

/**
 * Lock compartido por todas las filas de lote de una tupla (ítem × ubicación ×
 * condición). Permite que una asignación agregada vea un conjunto estable de
 * lotes mientras se valida y se aplica el movimiento.
 */
export function buildStockBalanceLocationLockKey(input: {
  tenantId: string;
  itemId: string;
  locationId: string;
  condition?: StockBalanceCondition;
}): string {
  const condition = input.condition ?? StockBalanceCondition.NEW;
  return `stock-balance-location:${input.tenantId}:${input.itemId}:${input.locationId}:${condition}`;
}

export function formatInvariantViolationMessage(onHand: number, reserved: number): string {
  return `El movimiento dejaría la existencia (${toQuantity(onHand)}) por debajo de lo comprometido (${toQuantity(reserved)}).`;
}

@Injectable()
export class StockBalanceService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async list(
    query: ListStockBalancesQueryInput,
  ): Promise<InventoryPaginatedResult<StockBalanceWithLotNumber>> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const validated = ListStockBalancesQuerySchema.parse(query);
    const limit = clampInventoryLimit(validated.limit);

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const qb = qr.manager
        .createQueryBuilder(StockBalance, 'balance')
        .where('balance.tenant_id = :tenantId', { tenantId });

      if (validated.itemId) {
        qb.andWhere('balance.item_id = :itemId', { itemId: validated.itemId });
      }

      if (validated.locationId) {
        qb.andWhere('balance.location_id = :locationId', { locationId: validated.locationId });
      }

      if (validated.condition) {
        qb.andWhere('balance.condition = :condition', { condition: validated.condition });
      }

      const total = await qb.clone().getCount();

      if (validated.cursor) {
        qb.andWhere(
          dateIdDescCursorWhere('stock_balances', 'balance', 'updated_at'),
          dateIdDescCursorParams(validated.cursor),
        );
      }

      const rows = await qb
        .orderBy('balance.updated_at', 'DESC')
        .addOrderBy('balance.id', 'DESC')
        .take(limit + 1)
        .getMany();

      const { data, nextCursor } = sliceDateIdDescPage(rows, limit, (row) => row.updatedAt);
      return {
        data: await this.withLotNumbers(qr.manager, tenantId, data),
        meta: { nextCursor, total },
      };
    });
  }

  /**
   * Número de lote legible en saldos (lote capturado al registrar la compra).
   * Mismo patrón batch que picking/kardex: un solo `find(StockLot)` por los
   * `lotId` distintos; lote huérfano o ausente → `null` (el cliente degrada).
   */
  private async withLotNumbers(
    manager: EntityManager,
    tenantId: string,
    rows: StockBalance[],
  ): Promise<StockBalanceWithLotNumber[]> {
    const lotIds = [...new Set(rows.map((row) => row.lotId).filter((id): id is string => !!id))];
    if (lotIds.length === 0) {
      return rows.map((row) => ({ ...row, lotNumber: null }));
    }
    const lots = await manager.find(StockLot, { where: { tenantId, id: In(lotIds) } });
    const lotById = new Map(lots.map((lot) => [lot.id, lot]));
    return rows.map((row) => ({
      ...row,
      lotNumber: row.lotId ? (lotById.get(row.lotId)?.lotNumber ?? null) : null,
    }));
  }

  /**
   * Disponible por tupla (ítem × bodega × lote × condición).
   * Único cálculo canónico: available = onHand − reserved.
   */
  async getAvailabilityWithManager(
    manager: EntityManager,
    tenantId: string,
    input: StockAvailabilityQuery,
  ): Promise<StockAvailability> {
    const condition = input.condition ?? StockBalanceCondition.NEW;
    const balances = await manager.find(StockBalance, {
      where: {
        tenantId,
        itemId: input.itemId,
        locationId: input.locationId,
        condition,
      },
    });

    const matching = balances.filter(
      (balance) => (balance.lotId ?? null) === (input.lotId ?? null),
    );
    const onHand = roundQty(
      matching.reduce((total, balance) => total + toNumeric(balance.quantityOnHand), 0),
    );
    const reserved = roundQty(
      matching.reduce((total, balance) => total + toNumeric(balance.quantityReserved), 0),
    );

    return {
      onHand,
      reserved,
      available: computeAvailable(onHand, reserved),
    };
  }

  async getAvailableQuantityWithManager(
    manager: EntityManager,
    tenantId: string,
    input: StockAvailabilityQuery,
  ): Promise<number> {
    const availability = await this.getAvailabilityWithManager(manager, tenantId, input);
    return availability.available;
  }

  /**
   * Disponible agregado de todas las filas de lote, incluido el saldo sin
   * lote. `getAvailabilityWithManager` conserva su búsqueda estricta.
   */
  async getAvailabilityAcrossLotsWithManager(
    manager: EntityManager,
    tenantId: string,
    input: Omit<StockAvailabilityQuery, 'lotId'>,
  ): Promise<StockAvailability> {
    const condition = input.condition ?? StockBalanceCondition.NEW;
    const balances = await manager.find(StockBalance, {
      where: {
        tenantId,
        itemId: input.itemId,
        locationId: input.locationId,
        condition,
      },
    });
    const onHand = roundQty(
      balances.reduce((total, balance) => total + toNumeric(balance.quantityOnHand), 0),
    );
    const reserved = roundQty(
      balances.reduce((total, balance) => total + toNumeric(balance.quantityReserved), 0),
    );

    return { onHand, reserved, available: computeAvailable(onHand, reserved) };
  }

  /** Filas por lote ordenadas FEFO → FIFO, con el saldo sin lote al final. */
  async getLotAvailabilitiesWithManager(
    manager: EntityManager,
    tenantId: string,
    input: Omit<StockAvailabilityQuery, 'lotId'>,
  ): Promise<StockLotAvailability[]> {
    const condition = input.condition ?? StockBalanceCondition.NEW;
    const balances = await manager.find(StockBalance, {
      where: {
        tenantId,
        itemId: input.itemId,
        locationId: input.locationId,
        condition,
      },
    });
    const lotIds = [
      ...new Set(balances.map((balance) => balance.lotId).filter((id): id is string => !!id)),
    ];
    const lots = lotIds.length
      ? await manager.find(StockLot, { where: { tenantId, itemId: input.itemId, id: In(lotIds) } })
      : [];
    const lotById = new Map(lots.map((lot) => [lot.id, lot]));

    return balances
      .map((balance) => {
        const lot = balance.lotId ? lotById.get(balance.lotId) : undefined;
        const onHand = toNumeric(balance.quantityOnHand);
        const reserved = toNumeric(balance.quantityReserved);
        return {
          lotId: balance.lotId ?? null,
          onHand,
          reserved,
          available: computeAvailable(onHand, reserved),
          expiryDate: lot?.expiryDate ?? null,
          lotCreatedAt: lot?.createdAt ?? null,
        };
      })
      .sort(compareLotAvailability);
  }

  /**
   * Disponible batch por tuplas de reserva (MOD12 S2.1 · B2): UNA sola
   * consulta `GROUP BY` (ítem, lote, condición) para todas las claves, en vez
   * de un `getAvailabilityWithManager` por línea. Las tuplas sin filas suman
   * cero. Claves indexadas por `buildReservationAvailabilityKey`.
   */
  async getAvailabilitiesWithManager(
    manager: EntityManager,
    tenantId: string,
    locationId: string,
    keys: ReservationAvailabilityKey[],
  ): Promise<Map<string, StockAvailability>> {
    const result = new Map<string, StockAvailability>();
    for (const key of keys) {
      result.set(buildReservationAvailabilityKey(key), { onHand: 0, reserved: 0, available: 0 });
    }

    const itemIds = [...new Set(keys.map((key) => key.itemId))];
    if (itemIds.length === 0) {
      return result;
    }

    const rows = await manager
      .createQueryBuilder(StockBalance, 'balance')
      .select('balance.item_id', 'itemId')
      .addSelect('balance.lot_id', 'lotId')
      .addSelect('balance.condition', 'condition')
      .addSelect('SUM(balance.quantity_on_hand::numeric)', 'sumOnHand')
      .addSelect('SUM(balance.quantity_reserved::numeric)', 'sumReserved')
      .where('balance.tenant_id = :tenantId', { tenantId })
      .andWhere('balance.location_id = :locationId', { locationId })
      .andWhere('balance.item_id IN (:...availabilityItemIds)', {
        availabilityItemIds: itemIds,
      })
      .groupBy('balance.item_id')
      .addGroupBy('balance.lot_id')
      .addGroupBy('balance.condition')
      .getRawMany<ReservationAggregateRaw>();

    for (const row of rows ?? []) {
      const onHand = roundQty(toNumeric(row.sumOnHand));
      const reserved = roundQty(toNumeric(row.sumReserved));
      result.set(
        buildReservationAvailabilityKey({
          itemId: row.itemId,
          lotId: row.lotId ?? null,
          condition: row.condition,
        }),
        { onHand, reserved, available: computeAvailable(onHand, reserved) },
      );
    }

    return result;
  }

  async applyDeltaWithManager(
    manager: EntityManager,
    input: ApplyStockDeltaInput,
  ): Promise<StockBalance> {
    const condition = input.condition ?? StockBalanceCondition.NEW;
    const reservedDelta = input.reservedDelta ?? 0;

    // Serializa el read-modify-write por tupla de balance ANTES de leer.
    // Sin esto, dos transacciones concurrentes en READ COMMITTED leen el mismo
    // quantity_reserved y la segunda pisa a la primera (lost update → sobre-reserva).
    // Se usa advisory lock en lugar de SELECT ... FOR UPDATE porque también cubre
    // el caso "la fila aún no existe" (dos inserciones concurrentes de la misma tupla);
    // el índice UNIQUE queda como segunda red.
    await acquireTransactionAdvisoryLock(
      manager,
      buildStockBalanceLocationLockKey({
        tenantId: input.tenantId,
        itemId: input.itemId,
        locationId: input.locationId,
        condition,
      }),
    );
    await acquireTransactionAdvisoryLock(
      manager,
      buildStockBalanceLockKey({
        tenantId: input.tenantId,
        itemId: input.itemId,
        locationId: input.locationId,
        lotId: input.lotId ?? null,
        condition,
      }),
    );

    const existingQuery = manager
      .createQueryBuilder(StockBalance, 'balance')
      .where('balance.tenant_id = :tenantId', { tenantId: input.tenantId })
      .andWhere('balance.item_id = :itemId', { itemId: input.itemId })
      .andWhere('balance.location_id = :locationId', { locationId: input.locationId })
      .andWhere('balance.condition = :condition', { condition });

    if (input.lotId) {
      existingQuery.andWhere('balance.lot_id = :lotId', { lotId: input.lotId });
    } else {
      existingQuery.andWhere('balance.lot_id IS NULL');
    }

    const existing = await existingQuery.getOne();

    if (!existing) {
      const nextOnHand = roundQty(input.delta);
      const nextReserved = roundQty(reservedDelta);

      if (nextOnHand < 0) {
        throw new BadRequestException('El movimiento dejaría saldo negativo.');
      }

      if (nextReserved < 0 || nextReserved > nextOnHand) {
        throw new BadRequestException(
          nextReserved > nextOnHand
            ? formatInvariantViolationMessage(nextOnHand, nextReserved)
            : formatInsufficientAvailableMessage(nextOnHand, 0),
        );
      }

      return manager.save(
        StockBalance,
        manager.create(StockBalance, {
          tenantId: input.tenantId,
          itemId: input.itemId,
          locationId: input.locationId,
          lotId: input.lotId ?? null,
          condition,
          quantityOnHand: toQuantity(nextOnHand),
          quantityReserved: toQuantity(nextReserved),
        }),
      );
    }

    const currentOnHand = toNumeric(existing.quantityOnHand);
    const currentReserved = toNumeric(existing.quantityReserved);
    const nextOnHand = roundQty(currentOnHand + input.delta);
    const nextReserved = roundQty(currentReserved + reservedDelta);

    if (nextOnHand < 0) {
      throw new BadRequestException('El movimiento dejaría saldo negativo.');
    }

    if (nextReserved < 0) {
      throw new BadRequestException(
        `No se puede liberar más reserva de la comprometida (${toQuantity(currentReserved)}).`,
      );
    }

    if (nextReserved > nextOnHand) {
      throw new BadRequestException(formatInvariantViolationMessage(nextOnHand, nextReserved));
    }

    existing.quantityOnHand = toQuantity(nextOnHand);
    existing.quantityReserved = toQuantity(nextReserved);
    return manager.save(StockBalance, existing);
  }
}

function compareLotAvailability(left: StockLotAvailability, right: StockLotAvailability): number {
  if (left.lotId === null || right.lotId === null) {
    if (left.lotId === right.lotId) return 0;
    return left.lotId === null ? 1 : -1;
  }

  if (left.expiryDate !== right.expiryDate) {
    if (left.expiryDate === null) return 1;
    if (right.expiryDate === null) return -1;
    const byExpiry = left.expiryDate.localeCompare(right.expiryDate);
    if (byExpiry !== 0) return byExpiry;
  }

  if (left.lotCreatedAt !== right.lotCreatedAt) {
    if (left.lotCreatedAt === null) return 1;
    if (right.lotCreatedAt === null) return -1;
    const byCreation = left.lotCreatedAt.getTime() - right.lotCreatedAt.getTime();
    if (byCreation !== 0) return byCreation;
  }

  return left.lotId.localeCompare(right.lotId);
}
