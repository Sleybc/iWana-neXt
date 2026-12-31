import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  STOCK_ISSUE_SUMMARY_STATUSES,
  type StockIssueSummary,
  StockBalanceCondition,
  StockIssueStatus,
  StockIssueType,
  StockLocationType,
} from '@iwana/shared';
import { DataSource, EntityManager, In } from 'typeorm';
import {
  InventoryItem,
  SerializedAsset,
  StockIssue,
  StockIssueLine,
  StockIssueLineSerial,
  StockLocation,
  StockLot,
  TenantContext,
  runInTenantSchema,
} from '@iwana/db';
import {
  CreateStockIssueInput,
  CreateStockIssueSchema,
  DispatchStockIssueInput,
  DispatchStockIssueSchema,
  ListStockIssuesQueryInput,
  ListStockIssuesQuerySchema,
  UpdateStockIssueInput,
  UpdateStockIssueSchema,
} from '../dto';
import { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { StockBalanceService, formatInsufficientAvailableMessage } from './stock-balance.service';
import {
  InventoryDomainEventPublisher,
  ItemStockThresholdSnapshot,
} from './inventory-domain-event-publisher.service';
import { StockLedgerService } from './stock-ledger.service';
import { assertDeliverableMaterial } from './damaged-stock.util';
import { SerializedGroupValidator } from './serialized-group.validator';
import { lockMovementTargetsWithManager } from './movement-locks.util';
import { normalizeSerialGroup } from './serial-group.utils';
import { hashRequest } from '../utils/request-hash';
import { acquireIdempotencyTransactionLock } from './inventory-postgres.util';
import { buildReservationAvailabilityKey } from './stock-balance.service';
import {
  assertExclusivePageCursor,
  buildCursorMeta,
  buildPageMeta,
  clampInventoryLimit,
  dateIdDescCursorParams,
  dateIdDescCursorWhere,
  sliceDateIdDescPage,
} from '../../../common/pagination';
import { clampPage } from '../../../common/pagination/clamp-page';
import type { ListResponse } from '@iwana/shared';

/** Serial de una línea en la lectura del detalle (MOD12 S2 §5.5): id + número legible. */
export interface StockIssueLineSerialRef {
  id: string;
  serialNumber: string;
}

/** Línea del detalle de una salida: entidad + grupo de seriales legible. */
export type StockIssueDetailLine = StockIssueLine & {
  serializedAssets: StockIssueLineSerialRef[];
  /** Número de lote legible (enriquecido en lectura; ausente = sin lote o lote huérfano). */
  lotNumber?: string | null;
  /** Producto legible (enriquecido en lectura; ausente = ítem huérfano). */
  itemSku?: string | null;
  itemName?: string | null;
  itemBrand?: string | null;
  itemModel?: string | null;
};

export type StockIssueDetail = StockIssue & {
  lines: StockIssueDetailLine[];
  /** Origen legible (enriquecido en lectura; ausente = ubicación huérfana). */
  sourceLocationCode?: string | null;
  sourceLocationName?: string | null;
  destinationLocationCode?: string | null;
  destinationLocationName?: string | null;
};

/** Ítem del listado de salidas: entidad + conteo + origen/destino legibles. */
export type StockIssueListItem = StockIssue & {
  linesCount?: number;
  /** Origen legible (enriquecido en lectura; ausente = ubicación huérfana). */
  sourceLocationCode?: string | null;
  sourceLocationName?: string | null;
  destinationLocationCode?: string | null;
  destinationLocationName?: string | null;
};

interface DispatchLedgerLine {
  itemId: string;
  quantity: number;
  lotId: string | null;
  serializedAssetId: string | null;
  /** Número de serie legible para el kardex (S2.1 · B2: se puebla desde el activo). */
  serialNumber: string | null;
  condition: StockBalanceCondition;
}

/**
 * Ajuste de reserva por tupla (ítem × lote × condición): +N reserva,
 * −N libera. `adjustReservations` los agrega por clave y aplica 1
 * `applyDelta` por clave (CA-S2.1-BE03).
 */
interface ReservationAdjustment {
  itemId: string;
  lotId: string | null;
  condition: StockBalanceCondition;
  delta: number;
}

/**
 * La clave y la huella del alta no van en ninguna respuesta. Las lecturas no las cargan
 * (`select: false`), pero `save` las deja en el objeto con el valor enviado o con `null`.
 */
function withoutRetryData(issue: StockIssue): StockIssue {
  delete issue.idempotencyKey;
  delete issue.creationRequestHash;
  return issue;
}

/** Huella de la petición de alta: sin la clave y con los seriales de cada grupo sin orden. */
function hashCreationRequest({
  idempotencyKey: _key,
  lines,
  ...header
}: CreateStockIssueInput): string {
  return hashRequest({
    ...header,
    lines: lines.map(({ serializedAssetId, serializedAssetIds, ...line }) => ({
      ...line,
      serials: [...(normalizeSerialGroup({ serializedAssetId, serializedAssetIds }) ?? [])].sort(),
    })),
  });
}

@Injectable()
export class StockIssueService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly stockLedgerService: StockLedgerService,
    private readonly stockBalanceService: StockBalanceService,
    private readonly domainEventPublisher: InventoryDomainEventPublisher,
    private readonly serialGroupsValidator: SerializedGroupValidator,
  ) {}

  private toNumeric(value: string | number | null | undefined): number {
    if (typeof value === 'number') {
      return value;
    }

    if (!value) {
      return 0;
    }

    return Number.parseFloat(value);
  }

  private assertDestinationCompatibility(
    type: StockIssueType,
    destinationLocationId: string | null,
  ) {
    if (
      (type === StockIssueType.SALE_DISPATCH || type === StockIssueType.INTERNAL_CONSUMPTION) &&
      destinationLocationId
    ) {
      throw new BadRequestException('Este tipo de salida no permite ubicación destino.');
    }

    if (!destinationLocationId) {
      switch (type) {
        case StockIssueType.TECHNICIAN_CUSTODY:
          throw new BadRequestException('La salida a custodia de técnico requiere destino.');
        case StockIssueType.CREW_CUSTODY:
          throw new BadRequestException('La salida a custodia de cuadrilla requiere destino.');
        case StockIssueType.OFFICE_REPLENISHMENT:
        case StockIssueType.NODE_REPLENISHMENT:
        case StockIssueType.WAREHOUSE_TO_WAREHOUSE:
          throw new BadRequestException('La salida requiere una ubicación destino.');
        default:
          return;
      }
    }
  }

  private assertCommercialRefs(
    type: StockIssueType,
    originRefId: string | null,
    commercialRefId: string | null,
  ) {
    if (type !== StockIssueType.SALE_DISPATCH) {
      return;
    }

    if (!originRefId && !commercialRefId) {
      throw new BadRequestException('Una salida por venta requiere originRefId o commercialRefId.');
    }
  }

  private assertInternalConsumption(
    type: StockIssueType,
    costCenter: string | null,
    reason: string | null,
  ) {
    if (type !== StockIssueType.INTERNAL_CONSUMPTION) {
      return;
    }

    if (!costCenter?.trim()) {
      throw new BadRequestException('El consumo interno requiere costCenter.');
    }

    if (!reason?.trim()) {
      throw new BadRequestException('El consumo interno requiere reason.');
    }
  }

  /**
   * MOD12 S2 · ajuste G1: la aritmética de cantidades la decide el tamaño del
   * grupo de seriales. El singular de transición (`serializedAssetId`) queda
   * fuera de esa aritmética: un grupo vacío es una línea no serializada y usa
   * la cantidad solicitada.
   */
  private resolveLineQuantity(
    line: { requestedQty: string | number },
    serializedAssetCount: number,
  ): number {
    const requestedQty = this.toNumeric(line.requestedQty);
    return serializedAssetCount > 0 ? serializedAssetCount : requestedQty;
  }

  private toReservationAdjustment(
    line: {
      itemId: string;
      lotId?: string | null | undefined;
      condition?: StockBalanceCondition | null | undefined;
    },
    quantity: number,
    sign: 1 | -1,
  ): ReservationAdjustment {
    return {
      itemId: line.itemId,
      lotId: line.lotId ?? null,
      condition: line.condition ?? StockBalanceCondition.NEW,
      delta: sign * quantity,
    };
  }

  /**
   * Ajuste único de reservas (MOD12 S2.1 · B2, CA-S2.1-BE03): agrega los
   * deltas por tupla (ítem, lote, condición), resuelve el disponible de todas
   * las claves con UNA sola consulta agrupada y aplica 1 `applyDelta` por
   * clave. Solo los deltas positivos verifican disponible; liberar nunca
   * bloquea. Sin reserva parcial: si una clave no alcanza, no se aplica nada.
   */
  private async adjustReservations(
    manager: EntityManager,
    tenantId: string,
    locationId: string,
    adjustments: ReservationAdjustment[],
  ): Promise<void> {
    const byKey = new Map<string, ReservationAdjustment>();
    for (const adjustment of adjustments) {
      const key = buildReservationAvailabilityKey(adjustment);
      const aggregated = byKey.get(key);
      if (aggregated) {
        aggregated.delta += adjustment.delta;
      } else {
        byKey.set(key, { ...adjustment });
      }
    }
    const aggregated = [...byKey.values()].filter((entry) => entry.delta !== 0);
    if (aggregated.length === 0) {
      return;
    }

    // En orden fijo y antes de leer: dos salidas con los mismos productos no se cruzan.
    await lockMovementTargetsWithManager(
      manager,
      tenantId,
      aggregated.map((entry) => ({ ...entry, locationIds: [locationId] })),
    );
    const availabilityByKey = await this.stockBalanceService.getAvailabilitiesWithManager(
      manager,
      tenantId,
      locationId,
      aggregated,
    );

    for (const entry of aggregated) {
      if (entry.delta > 0) {
        const availability = availabilityByKey.get(buildReservationAvailabilityKey(entry)) ?? {
          onHand: 0,
          reserved: 0,
          available: 0,
        };
        if (availability.available < entry.delta) {
          throw new BadRequestException(
            formatInsufficientAvailableMessage(availability.onHand, availability.reserved),
          );
        }
      }
    }

    for (const entry of aggregated) {
      await this.stockBalanceService.applyDeltaWithManager(manager, {
        tenantId,
        itemId: entry.itemId,
        locationId,
        lotId: entry.lotId,
        condition: entry.condition,
        delta: 0,
        reservedDelta: entry.delta,
      });
    }
  }

  /**
   * Verificación de disponible sin mover reserva (despacho pre-ledger):
   * el ledger descuenta existencia en la misma transacción, así que aquí
   * solo se comprueba que cada tupla alcanza, con la misma consulta única.
   */
  private async verifyReservationAvailability(
    manager: EntityManager,
    tenantId: string,
    locationId: string,
    requirements: ReservationAdjustment[],
  ): Promise<void> {
    if (requirements.length === 0) {
      return;
    }

    const availabilityByKey = await this.stockBalanceService.getAvailabilitiesWithManager(
      manager,
      tenantId,
      locationId,
      requirements,
    );

    for (const requirement of requirements) {
      const availability = availabilityByKey.get(buildReservationAvailabilityKey(requirement)) ?? {
        onHand: 0,
        reserved: 0,
        available: 0,
      };
      if (availability.available < requirement.delta) {
        throw new BadRequestException(
          formatInsufficientAvailableMessage(availability.onHand, availability.reserved),
        );
      }
    }
  }

  /**
   * Integridad del grupo de seriales en la salida (MOD12 S2 · B3, S2.1 · B2).
   *
   * Delegación fina al validador inyectable por pasos testeables; el servicio
   * conserva la firma para no remover los puntos de llamada de create/update.
   */
  private async assertSerializedGroupsIntegrity(
    manager: EntityManager,
    tenantId: string,
    lines: Array<{
      itemId: string;
      requestedQty: string | number;
      serializedAssetIds: string[];
      lotId?: string | null;
    }>,
    sourceLocationId: string,
    excludeIssueId?: string,
  ): Promise<void> {
    await this.serialGroupsValidator.assertGroupsIntegrity(
      manager,
      tenantId,
      lines,
      sourceLocationId,
      excludeIssueId,
    );
  }

  /** Bloquea la fila: el despacho, la edición y la cancelación de una salida van uno tras otro. */
  private async lockIssue(
    manager: EntityManager,
    tenantId: string,
    id: string,
  ): Promise<StockIssue> {
    const issue = await manager.findOne(StockIssue, {
      where: { id, tenantId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!issue) {
      throw new NotFoundException('La salida solicitada no existe.');
    }
    return issue;
  }

  /** Saldos y equipos que moverá el despacho. */
  private async lockDispatchTargetsWithManager(
    manager: EntityManager,
    tenantId: string,
    issue: StockIssue,
  ): Promise<void> {
    if (issue.stockMovementId) {
      return;
    }
    const where = { issueId: issue.id, tenantId };
    const serials = await this.loadIssueSerials(manager, tenantId, issue.id);
    const lines = await manager.find(StockIssueLine, { where });
    const locationIds = [issue.sourceLocationId, issue.destinationLocationId];
    await lockMovementTargetsWithManager(manager, tenantId, [
      ...lines.map((line) => ({ itemId: line.itemId, condition: line.condition, locationIds })),
      ...serials.map((serial) => ({
        serializedAssetId: serial.serializedAssetId,
        locationIds: [],
      })),
    ]);
  }

  /** Grupo de seriales de la salida: una consulta para todas sus líneas. */
  private async loadIssueSerials(
    manager: EntityManager,
    tenantId: string,
    issueId: string,
  ): Promise<StockIssueLineSerial[]> {
    return (
      (await manager.find(StockIssueLineSerial, {
        where: { tenantId, issueId },
        order: { createdAt: 'ASC' },
      })) ?? []
    );
  }

  private groupSerialAssetIdsByLine(serials: StockIssueLineSerial[]): Map<string, string[]> {
    const groupsByLine = new Map<string, string[]>();
    for (const row of serials) {
      const group = groupsByLine.get(row.lineId) ?? [];
      group.push(row.serializedAssetId);
      groupsByLine.set(row.lineId, group);
    }
    return groupsByLine;
  }

  /**
   * Números de serie legibles por id de activo (una sola consulta batch,
   * acotada al tenant). Alimenta el `serialNumber` del kardex en el despacho.
   */
  private async loadSerialNumbersById(
    manager: EntityManager,
    tenantId: string,
    assetIds: string[],
  ): Promise<Map<string, string>> {
    const result = new Map<string, string>();
    const uniqueIds = [...new Set(assetIds)];
    if (uniqueIds.length === 0) {
      return result;
    }

    const assets =
      (await manager.find(SerializedAsset, {
        where: { tenantId, id: In(uniqueIds) },
      })) ?? [];
    for (const asset of assets) {
      if (asset.serialNumber) {
        result.set(asset.id, asset.serialNumber);
      }
    }
    return result;
  }

  private isUniqueViolationError(error: unknown): boolean {
    const directCode = (error as { code?: string } | null)?.code;
    if (directCode === '23505') {
      return true;
    }
    const driverCode = (error as { driverError?: { code?: string } } | null)?.driverError?.code;
    return driverCode === '23505';
  }

  /**
   * Inserta las filas hijas del grupo. El pre-chequeo de comprometidos es
   * amable; la carrera entre dos salidas la cierra el índice único parcial
   * (`23505`), que aquí se traduce a 400 en español.
   */
  private async insertIssueLineSerials(
    manager: EntityManager,
    serialRows: StockIssueLineSerial[],
  ): Promise<void> {
    if (serialRows.length === 0) {
      return;
    }

    try {
      await manager.save(StockIssueLineSerial, serialRows);
    } catch (error) {
      if (this.isUniqueViolationError(error)) {
        throw new BadRequestException('El activo serializado ya está reservado en otra salida.');
      }
      throw error;
    }
  }

  /**
   * Sincroniza la espejo `issue_status` con la cabecera (set-based, un solo
   * UPDATE) dentro de la transacción del llamador. PostgreSQL no admite
   * predicados inter-tabla en índices parciales: la columna espejo de la propia
   * tabla es la que habilita `uq_stock_issue_line_serials_active_asset`.
   *
   * Todo flujo futuro que ponga un estado terminal en `stock_issues` (hoy nadie
   * pone RECEIVED) DEBE sincronizar esta espejo o el índice parcial bloqueará
   * esos seriales para siempre.
   */
  private async syncSerialMirrorStatus(
    manager: EntityManager,
    tenantId: string,
    issueId: string,
    status: StockIssueStatus,
  ): Promise<void> {
    await manager
      .createQueryBuilder()
      .update(StockIssueLineSerial)
      .set({ issueStatus: status, updatedAt: new Date() })
      .where('issue_id = :issueId', { issueId })
      .andWhere('tenant_id = :tenantId', { tenantId })
      .execute();
  }

  /** Vista legible del grupo (id + número de serie) agrupada por línea. */
  private async buildLineSerialViews(
    manager: EntityManager,
    tenantId: string,
    serials: StockIssueLineSerial[],
  ): Promise<Map<string, StockIssueLineSerialRef[]>> {
    const assetIds = [...new Set(serials.map((row) => row.serializedAssetId))];
    const serialNumberById = new Map<string, string>();
    if (assetIds.length > 0) {
      const assets =
        (await manager.find(SerializedAsset, {
          where: { tenantId, id: In(assetIds) },
        })) ?? [];
      for (const asset of assets) {
        if (asset.serialNumber) {
          serialNumberById.set(asset.id, asset.serialNumber);
        }
      }
    }

    const viewsByLine = new Map<string, StockIssueLineSerialRef[]>();
    for (const row of serials) {
      const views = viewsByLine.get(row.lineId) ?? [];
      views.push({
        id: row.serializedAssetId,
        serialNumber: serialNumberById.get(row.serializedAssetId) ?? '',
      });
      viewsByLine.set(row.lineId, views);
    }
    return viewsByLine;
  }

  private withSerialAssets(
    lines: StockIssueLine[],
    viewsByLine: Map<string, StockIssueLineSerialRef[]>,
  ): StockIssueDetailLine[] {
    return lines.map((line) => ({ ...line, serializedAssets: viewsByLine.get(line.id) ?? [] }));
  }

  /**
   * Número de lote legible en líneas de detalle (lote capturado al registrar
   * la compra). Mismo patrón batch que picking/kardex/saldos: un solo
   * `find(StockLot)` por los `lotId` distintos; huérfano o ausente → `null`.
   */
  private async withLotNumbers(
    manager: EntityManager,
    tenantId: string,
    lines: StockIssueDetailLine[],
  ): Promise<StockIssueDetailLine[]> {
    const lotIds = [...new Set(lines.map((line) => line.lotId).filter((id): id is string => !!id))];
    if (lotIds.length === 0) {
      return lines;
    }
    const lots = await manager.find(StockLot, { where: { tenantId, id: In(lotIds) } });
    const lotById = new Map(lots.map((lot) => [lot.id, lot]));
    return lines.map((line) => ({
      ...line,
      lotNumber: line.lotId ? (lotById.get(line.lotId)?.lotNumber ?? null) : null,
    }));
  }

  /**
   * Producto legible en líneas de detalle (nombre + marca + modelo para la
   * columna Producto del drawer). Mismo patrón batch que lotes: un solo
   * `find(InventoryItem)` por los `itemId` distintos; huérfano → `null` y el
   * cliente degrada a "Producto no disponible".
   */
  private async withItemViews(
    manager: EntityManager,
    tenantId: string,
    lines: StockIssueDetailLine[],
  ): Promise<StockIssueDetailLine[]> {
    const itemIds = [
      ...new Set(lines.map((line) => line.itemId).filter((id): id is string => !!id)),
    ];
    if (itemIds.length === 0) {
      return lines;
    }
    const items = await manager.find(InventoryItem, { where: { tenantId, id: In(itemIds) } });
    const itemById = new Map(items.map((item) => [item.id, item]));
    return lines.map((line) => {
      const item = itemById.get(line.itemId);
      return {
        ...line,
        itemSku: item?.sku ?? null,
        itemName: item?.name ?? null,
        itemBrand: item?.brand ?? null,
        itemModel: item?.model ?? null,
      };
    });
  }

  /**
   * Origen y destino legibles del detalle (código + nombre para la tarjeta
   * Origen/Destino del drawer). Un solo `find(StockLocation)` por los ids
   * distintos; huérfano o ausente → `null` y el cliente degrada sin UUID.
   */
  private async withLocationViews(
    manager: EntityManager,
    tenantId: string,
    issue: StockIssue,
  ): Promise<
    Pick<
      StockIssueDetail,
      | 'sourceLocationCode'
      | 'sourceLocationName'
      | 'destinationLocationCode'
      | 'destinationLocationName'
    >
  > {
    const ids = [issue.sourceLocationId, issue.destinationLocationId].filter(
      (id): id is string => !!id,
    );
    if (ids.length === 0) {
      return {
        sourceLocationCode: null,
        sourceLocationName: null,
        destinationLocationCode: null,
        destinationLocationName: null,
      };
    }
    const locations = await manager.find(StockLocation, { where: { tenantId, id: In(ids) } });
    const locationById = new Map(locations.map((location) => [location.id, location]));
    const source = locationById.get(issue.sourceLocationId);
    const destination = issue.destinationLocationId
      ? locationById.get(issue.destinationLocationId)
      : undefined;
    return {
      sourceLocationCode: source?.code ?? null,
      sourceLocationName: source?.name ?? null,
      destinationLocationCode: destination?.code ?? null,
      destinationLocationName: destination?.name ?? null,
    };
  }

  /**
   * Detalle enriquecido completo (seriales + lote + producto + ubicaciones).
   * Fuente única para create/getById/dispatch/update: mismo batch, mismo
   * fallback `null`, sin N+1.
   */
  private async toEnrichedDetail(
    manager: EntityManager,
    tenantId: string,
    issue: StockIssue,
    lines: StockIssueLine[],
    viewsByLine: Map<string, StockIssueLineSerialRef[]>,
  ): Promise<StockIssueDetail> {
    const withLots = await this.withLotNumbers(
      manager,
      tenantId,
      this.withSerialAssets(lines, viewsByLine),
    );
    const withItems = await this.withItemViews(manager, tenantId, withLots);
    const locationViews = await this.withLocationViews(manager, tenantId, issue);
    return { ...withoutRetryData(issue), ...locationViews, lines: withItems };
  }

  /**
   * Origen y destino legibles para el listado (misma fuente que el detalle).
   * Un solo `find(StockLocation)` por los ids distintos de la página; huérfano
   * o ausente → `null` y el cliente degrada sin exponer el UUID.
   */
  private async withLocationViewsForList(
    manager: EntityManager,
    tenantId: string,
    issues: StockIssue[],
  ): Promise<StockIssueListItem[]> {
    if (issues.length === 0) {
      return [];
    }
    const ids = [
      ...new Set(
        issues.flatMap((issue) =>
          [issue.sourceLocationId, issue.destinationLocationId].filter((id): id is string => !!id),
        ),
      ),
    ];
    const locationById = new Map<string, StockLocation>();
    if (ids.length > 0) {
      const locations = await manager.find(StockLocation, { where: { tenantId, id: In(ids) } });
      for (const location of locations) {
        locationById.set(location.id, location);
      }
    }
    return issues.map((issue) => {
      const source = locationById.get(issue.sourceLocationId);
      const destination = issue.destinationLocationId
        ? locationById.get(issue.destinationLocationId)
        : undefined;
      return {
        ...issue,
        sourceLocationCode: source?.code ?? null,
        sourceLocationName: source?.name ?? null,
        destinationLocationCode: destination?.code ?? null,
        destinationLocationName: destination?.name ?? null,
      };
    });
  }

  /**
   * MOD12 S2 · B4 (ajuste G1), S2.1 · B2: el grupo de seriales explota en N
   * inputs de kardex (uno por serial, cantidad 1, con su número de serie
   * legible) y una línea por cada salida no serializada. Preserva la
   * granularidad del kardex y del `serializedAssetId` en los eventos de
   * dominio, sin tocar el ledger.
   */
  private buildDispatchLedgerLines(
    issueLines: StockIssueLine[],
    serialsByLineId: Map<string, string[]>,
    serialNumberById: Map<string, string>,
  ): DispatchLedgerLine[] {
    const ledgerLines: DispatchLedgerLine[] = [];
    for (const line of issueLines) {
      const group = serialsByLineId.get(line.id) ?? [];
      const condition = line.condition ?? StockBalanceCondition.NEW;
      if (group.length > 0) {
        for (const serializedAssetId of group) {
          ledgerLines.push({
            itemId: line.itemId,
            quantity: 1,
            lotId: line.lotId ?? null,
            serializedAssetId,
            serialNumber: serialNumberById.get(serializedAssetId) ?? null,
            condition,
          });
        }
      } else {
        ledgerLines.push({
          itemId: line.itemId,
          quantity: this.toNumeric(line.requestedQty),
          lotId: line.lotId ?? null,
          serializedAssetId: null,
          serialNumber: null,
          condition,
        });
      }
    }
    return ledgerLines;
  }

  private async resolveLocation(
    manager: EntityManager,
    tenantId: string,
    locationId: string,
  ): Promise<StockLocation> {
    const location = await manager.findOne(StockLocation, { where: { id: locationId, tenantId } });

    if (!location) {
      throw new NotFoundException('La ubicación solicitada no existe.');
    }

    return location;
  }

  private assertSourceIsMainWarehouse(source: StockLocation) {
    if (source.type !== StockLocationType.MAIN_WAREHOUSE) {
      throw new BadRequestException(
        'Las salidas solo pueden originarse desde la bodega principal.',
      );
    }
  }

  private assertDistinctLocations(source: StockLocation, destination: StockLocation | null) {
    if (destination && source.id === destination.id) {
      throw new BadRequestException('La ubicación destino debe ser distinta del origen.');
    }
  }

  private assertDestinationTypeForDispatch(
    issueType: StockIssueType,
    destination: StockLocation | null,
  ) {
    if (
      issueType === StockIssueType.SALE_DISPATCH ||
      issueType === StockIssueType.INTERNAL_CONSUMPTION
    ) {
      if (destination) {
        throw new BadRequestException('Este tipo de salida no permite ubicación destino.');
      }
      return;
    }

    if (!destination) {
      throw new BadRequestException('La salida requiere una ubicación destino.');
    }

    if (destination.type === StockLocationType.CUSTOMER_SITE) {
      throw new BadRequestException('No se permiten salidas manuales hacia sitio de cliente.');
    }

    const type = destination.type;

    switch (issueType) {
      case StockIssueType.TECHNICIAN_CUSTODY:
        if (type !== StockLocationType.MOBILE_TECHNICIAN) {
          throw new BadRequestException(
            'La custodia de técnico requiere destino tipo MOBILE_TECHNICIAN.',
          );
        }
        return;
      case StockIssueType.CREW_CUSTODY:
        if (type !== StockLocationType.MOBILE_CREW) {
          throw new BadRequestException(
            'La custodia de cuadrilla requiere destino tipo MOBILE_CREW.',
          );
        }
        return;
      case StockIssueType.OFFICE_REPLENISHMENT:
        if (type !== StockLocationType.OFFICE_STOCK) {
          throw new BadRequestException(
            'La reposición a oficina requiere destino tipo OFFICE_STOCK.',
          );
        }
        return;
      case StockIssueType.NODE_REPLENISHMENT:
        if (type !== StockLocationType.NODE_STOCK) {
          throw new BadRequestException('La reposición a nodo requiere destino tipo NODE_STOCK.');
        }
        return;
      case StockIssueType.WAREHOUSE_TO_WAREHOUSE: {
        const allowed = new Set<StockLocationType>([
          StockLocationType.OFFICE_STOCK,
          StockLocationType.NODE_STOCK,
          StockLocationType.QUARANTINE,
          StockLocationType.REPAIR,
        ]);
        if (!allowed.has(type)) {
          throw new BadRequestException(
            'La transferencia entre bodegas requiere un destino permitido.',
          );
        }
        return;
      }
      default:
        return;
    }
  }

  /** ADR-123 D1: el tipo se conserva para leer lo histórico; una cuadrilla recibe como técnico. */
  private assertNotCrewCustody(type: StockIssueType): void {
    if (type === StockIssueType.CREW_CUSTODY) {
      throw new BadRequestException(
        'La custodia de cuadrilla ya no se usa. Elige «Custodia técnico» y la unidad móvil.',
      );
    }
  }

  async create(input: CreateStockIssueInput, actor: JwtPayload): Promise<StockIssueDetail> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const validated = CreateStockIssueSchema.parse(input);

    this.assertCommercialRefs(
      validated.type,
      validated.originRefId ?? null,
      validated.commercialRefId ?? null,
    );
    this.assertInternalConsumption(
      validated.type,
      validated.costCenter ?? null,
      validated.reason ?? null,
    );
    this.assertDestinationCompatibility(validated.type, validated.destinationLocationId ?? null);
    this.assertNotCrewCustody(validated.type);

    // Sin clave no se deriva ninguna: dos salidas iguales pueden ser legítimas.
    const idempotencyKey = validated.idempotencyKey || null;
    const creationRequestHash = idempotencyKey ? hashCreationRequest(validated) : null;

    const { detail, replayed } = await runInTenantSchema(this.dataSource, schemaName, async (qr) =>
      qr.manager.transaction(async (manager) => {
        // Antes de validar: el primer intento ya reservó el saldo y comprometió los seriales.
        if (idempotencyKey) {
          await acquireIdempotencyTransactionLock(
            manager,
            `stock-issue:${tenantId}:${idempotencyKey}`,
          );
          const registered = await manager.findOne(StockIssue, {
            where: { tenantId, idempotencyKey },
            select: { id: true, creationRequestHash: true },
          });
          if (registered) {
            if (registered.creationRequestHash !== creationRequestHash) {
              throw new ConflictException(
                'Esta salida ya se registró con otros datos. ' +
                  'Ciérrala y revisa la lista de Salidas antes de crear otra.',
              );
            }
            return {
              detail: await this.loadDetail(manager, tenantId, registered.id),
              replayed: true,
            };
          }
        }

        const sourceLocation = await this.resolveLocation(
          manager,
          tenantId,
          validated.sourceLocationId,
        );
        this.assertSourceIsMainWarehouse(sourceLocation);

        const destinationLocation = validated.destinationLocationId
          ? await this.resolveLocation(manager, tenantId, validated.destinationLocationId)
          : null;
        this.assertDistinctLocations(sourceLocation, destinationLocation);
        this.assertDestinationTypeForDispatch(validated.type, destinationLocation);

        // Antes de validar: una venta o traslado a la vez podría llevarse el equipo.
        await lockMovementTargetsWithManager(
          manager,
          tenantId,
          validated.lines.flatMap(({ itemId, condition, serializedAssetIds }) => [
            { itemId, condition, locationIds: [validated.sourceLocationId] },
            // Sin producto: solo la unidad de destino, que la llave foránea retiene al guardar.
            { locationIds: [validated.destinationLocationId] },
            ...(serializedAssetIds ?? []).map((serializedAssetId) => ({
              serializedAssetId,
              locationIds: [],
            })),
          ]),
        );

        // MOD12 S2 · B3: el grupo de seriales de un ítem serializado es bloqueante desde la creación.
        await this.assertSerializedGroupsIntegrity(
          manager,
          tenantId,
          validated.lines.map((line) => ({
            itemId: line.itemId,
            requestedQty: line.requestedQty,
            serializedAssetIds: normalizeSerialGroup(line) ?? [],
            lotId: line.lotId ?? null,
          })),
          validated.sourceLocationId,
        );

        validated.lines.forEach((line) => assertDeliverableMaterial(line.condition));

        // S2.1 · B2: la autoría viaja en el evento post-commit, no fabricada
        // en la columna (actor.sub no es el id de usuario del tenant).
        const issue = await manager.save(
          StockIssue,
          manager.create(StockIssue, {
            tenantId,
            type: validated.type,
            status: StockIssueStatus.REQUESTED,
            sourceLocationId: validated.sourceLocationId,
            destinationLocationId: validated.destinationLocationId ?? null,
            destinationRefId: validated.destinationRefId ?? null,
            originRefId: validated.originRefId ?? null,
            commercialRefId: validated.commercialRefId ?? null,
            reason: validated.reason ?? null,
            costCenter: validated.costCenter ?? null,
            idempotencyKey,
            creationRequestHash,
          }),
        );

        // El singular de transición se alimenta con el PRIMER serial del grupo
        // (compatibilidad de lecturas); queda fuera de la aritmética de cantidades.
        const lines = await manager.save(
          StockIssueLine,
          validated.lines.map((line) =>
            manager.create(StockIssueLine, {
              tenantId,
              issueId: issue.id,
              itemId: line.itemId,
              requestedQty: line.requestedQty.toFixed(2),
              dispatchedQty: null,
              lotId: line.lotId ?? null,
              serializedAssetId: line.serializedAssetIds?.[0] ?? null,
              condition: line.condition,
            }),
          ),
        );

        // MOD12 S2 · B2: el grupo queda autoritativo en la tabla hija.
        const serialRows: StockIssueLineSerial[] = [];
        lines.forEach((savedLine, index) => {
          const group = validated.lines[index]?.serializedAssetIds ?? [];
          for (const serializedAssetId of group) {
            serialRows.push(
              manager.create(StockIssueLineSerial, {
                tenantId,
                lineId: savedLine.id,
                issueId: issue.id,
                issueStatus: issue.status,
                serializedAssetId,
              }),
            );
          }
        });
        await this.insertIssueLineSerials(manager, serialRows);

        // S2.1 · B2: reserva única agregada por (ítem, lote, condición).
        // MOD12 S2 · ajuste G1: la reserva la decide el tamaño del grupo;
        // una línea sin seriales reserva su cantidad solicitada.
        await this.adjustReservations(
          manager,
          tenantId,
          validated.sourceLocationId,
          validated.lines.map((line) =>
            this.toReservationAdjustment(
              line,
              this.resolveLineQuantity(line, line.serializedAssetIds?.length ?? 0),
              1,
            ),
          ),
        );

        return {
          detail: await this.toEnrichedDetail(manager, tenantId, issue, lines, new Map()),
          replayed: false,
        };
      }),
    );

    if (!replayed) {
      this.domainEventPublisher.emitIssueCreated({
        tenantId,
        issueId: detail.id,
        actorUserId: actor.sub,
      });
    }
    return detail;
  }

  async list(query: ListStockIssuesQueryInput): Promise<ListResponse<StockIssueListItem>> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const validated = ListStockIssuesQuerySchema.parse(query);
    assertExclusivePageCursor(validated);
    const limit = clampInventoryLimit(validated.limit);
    const usePage = validated.page !== undefined;
    const page = usePage ? clampPage(validated.page!, limit).page : 1;

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const qb = qr.manager
        .createQueryBuilder(StockIssue, 'issue')
        .where('issue.tenant_id = :tenantId', { tenantId });

      if (validated.type) {
        qb.andWhere('issue.type = :type', { type: validated.type });
      }

      if (validated.status) {
        qb.andWhere('issue.status = :status', { status: validated.status });
      }

      if (validated.sourceLocationId) {
        qb.andWhere('issue.source_location_id = :sourceLocationId', {
          sourceLocationId: validated.sourceLocationId,
        });
      }

      if (validated.destinationLocationId) {
        qb.andWhere('issue.destination_location_id = :destinationLocationId', {
          destinationLocationId: validated.destinationLocationId,
        });
      }

      const total = await qb.clone().getCount();

      qb.addSelect((subQuery) => {
        return subQuery
          .select('COUNT(1)', 'count')
          .from(StockIssueLine, 'line')
          .where('line.tenant_id = issue.tenant_id')
          .andWhere('line.issue_id = issue.id');
      }, 'lines_count');

      qb.orderBy('issue.created_at', 'DESC').addOrderBy('issue.id', 'DESC');

      if (usePage) {
        const { entities, raw } = await qb
          .skip((page - 1) * limit)
          .take(limit)
          .getRawAndEntities();
        const withCount = entities.map((entity, index) => {
          const count = raw[index]?.lines_count;
          (entity as unknown as { linesCount?: number }).linesCount =
            typeof count === 'string' ? Number.parseInt(count, 10) : Number(count ?? 0);
          return entity;
        });
        const data = await this.withLocationViewsForList(qr.manager, tenantId, withCount);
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
      }

      if (validated.cursor) {
        qb.andWhere(
          dateIdDescCursorWhere('stock_issues', 'issue', 'created_at'),
          dateIdDescCursorParams(validated.cursor),
        );
      }

      const { entities, raw } = await qb.take(limit + 1).getRawAndEntities();
      const entitiesWithCount = entities.map((entity, index) => {
        const count = raw[index]?.lines_count;
        (entity as unknown as { linesCount?: number }).linesCount =
          typeof count === 'string' ? Number.parseInt(count, 10) : Number(count ?? 0);
        return entity;
      });

      const { data: pageData, nextCursor } = sliceDateIdDescPage(
        entitiesWithCount,
        limit,
        (row) => row.createdAt,
      );
      const data = await this.withLocationViewsForList(qr.manager, tenantId, pageData);
      return {
        data,
        meta: buildCursorMeta({
          nextCursor,
          total,
          limit,
        }),
      };
    });
  }

  /** Totales del tenant por estado, con el mismo universo que `list` sin filtros. */
  async getSummary(): Promise<StockIssueSummary> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const rows = await qr.manager
        .createQueryBuilder(StockIssue, 'issue')
        .select('issue.status', 'status')
        .addSelect('COUNT(*)', 'count')
        .where('issue.tenant_id = :tenantId', { tenantId })
        .andWhere('issue.status IN (:...statuses)', { statuses: STOCK_ISSUE_SUMMARY_STATUSES })
        .groupBy('issue.status')
        .getRawMany<{ status: StockIssueStatus; count: string }>();

      const counts = new Map(rows.map((row) => [row.status, Number(row.count)]));

      return Object.fromEntries(
        STOCK_ISSUE_SUMMARY_STATUSES.map((status) => [status, counts.get(status) ?? 0]),
      ) as StockIssueSummary;
    });
  }

  async getById(id: string): Promise<StockIssueDetail> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, schemaName, async (qr) =>
      this.loadDetail(qr.manager, tenantId, id),
    );
  }

  private async loadDetail(
    manager: EntityManager,
    tenantId: string,
    id: string,
  ): Promise<StockIssueDetail> {
    const issue = await manager.findOne(StockIssue, { where: { id, tenantId } });

    if (!issue) {
      throw new NotFoundException('La salida solicitada no existe.');
    }

    const lines = await manager.find(StockIssueLine, {
      where: { issueId: id, tenantId },
      order: { createdAt: 'ASC' },
    });

    // MOD12 S2 · B5: el detalle devuelve el grupo de seriales de cada línea
    // (id + número de serie legible) para que la edición reconstruya el
    // grupo sin heurística de reagrupación.
    const issueSerials = await this.loadIssueSerials(manager, tenantId, id);
    const viewsByLine = await this.buildLineSerialViews(manager, tenantId, issueSerials);

    return this.toEnrichedDetail(manager, tenantId, issue, lines, viewsByLine);
  }

  async dispatch(
    id: string,
    input: DispatchStockIssueInput,
    actor: JwtPayload,
  ): Promise<StockIssueDetail & { stockMovementId: string }> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const validated = DispatchStockIssueSchema.parse(input);

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      type DispatchTxResult = {
        detail: StockIssueDetail & { stockMovementId: string };
        movementResult: Awaited<
          ReturnType<StockLedgerService['recordStockIssueSaleWithManager']>
        > | null;
        beforeByItem: Map<string, ItemStockThresholdSnapshot>;
      };

      const dispatched = await qr.manager.transaction(
        async (manager): Promise<DispatchTxResult> => {
          const issue = await this.lockIssue(manager, tenantId, id);
          // Un movimiento simultáneo sobre los mismos equipos se atiende antes o después, no a la vez.
          await this.lockDispatchTargetsWithManager(manager, tenantId, issue);

          if (issue.stockMovementId) {
            // S2.1 · B3: el replay idempotente exige el MISMO handoff; otro
            // handoff es 409 (reintento con datos de entrega distintos).
            const storedAttachments = issue.handoffAttachments ?? [];
            const incomingAttachments = validated.handoffAttachments ?? [];
            const sameHandoff =
              (issue.handoffMethod ?? null) === validated.handoffMethod &&
              (issue.handoffNotes ?? null) === (validated.handoffNotes ?? null) &&
              JSON.stringify(storedAttachments) === JSON.stringify(incomingAttachments);
            if (!sameHandoff) {
              throw new ConflictException(
                'La salida ya fue despachada con otros datos de entrega; el reintento debe repetir el handoff original.',
              );
            }

            const existingLines = await manager.find(StockIssueLine, {
              where: { issueId: id, tenantId },
              order: { createdAt: 'ASC' },
            });
            const replaySerials = await this.loadIssueSerials(manager, tenantId, id);
            const replayViews = await this.buildLineSerialViews(manager, tenantId, replaySerials);
            const replayDetail = await this.toEnrichedDetail(
              manager,
              tenantId,
              issue,
              existingLines,
              replayViews,
            );
            return {
              detail: {
                ...replayDetail,
                stockMovementId: issue.stockMovementId,
              },
              movementResult: null,
              beforeByItem: new Map<string, ItemStockThresholdSnapshot>(),
            };
          }

          if (
            issue.status === StockIssueStatus.CANCELLED ||
            issue.status === StockIssueStatus.DISPATCHED ||
            issue.status === StockIssueStatus.RECEIVED
          ) {
            throw new BadRequestException('No se puede despachar una salida en estado terminal.');
          }

          const issueLines = await manager.find(StockIssueLine, {
            where: { issueId: id, tenantId },
            order: { createdAt: 'ASC' },
          });

          if (issueLines.length === 0) {
            throw new BadRequestException('La salida debe incluir al menos una línea.');
          }

          // S2.1 · B3: el snapshot previo vive DENTRO de la transacción para
          // que el cruce de umbrales compare contra el estado real al despachar.
          const beforeByItem = await this.domainEventPublisher.captureItemSnapshots(
            manager,
            tenantId,
            [...new Set(issueLines.map((line) => line.itemId))],
          );

          // MOD12 S2: grupo de seriales de la salida (una consulta para todas las líneas).
          const issueSerials = await this.loadIssueSerials(manager, tenantId, id);
          const serialsByLineId = this.groupSerialAssetIdsByLine(issueSerials);

          const sourceLocation = await this.resolveLocation(
            manager,
            tenantId,
            issue.sourceLocationId,
          );
          this.assertSourceIsMainWarehouse(sourceLocation);
          const destinationLocation = issue.destinationLocationId
            ? await this.resolveLocation(manager, tenantId, issue.destinationLocationId)
            : null;

          this.assertDistinctLocations(sourceLocation, destinationLocation);
          this.assertDestinationTypeForDispatch(issue.type, destinationLocation);

          // S2.1 · B2: liberación única de la reserva propia (no bloquea su
          // despacho, D-F3B-5/6) antes del ledger.
          // MOD12 S2 · B4: la verificación "cantidad 1 por serial" vive en el
          // elemento; a nivel de línea la coherencia es cantidad = tamaño del grupo.
          for (const line of issueLines) {
            const requestedQty = this.toNumeric(line.requestedQty);
            const groupSize = serialsByLineId.get(line.id)?.length ?? 0;

            if (groupSize > 0 && requestedQty !== groupSize) {
              throw new BadRequestException(
                'La cantidad solicitada no coincide con el número de seriales de la línea.',
              );
            }
          }

          await this.serialGroupsValidator.assertStillDispatchable(
            manager,
            tenantId,
            issueLines.map((line) => ({
              itemId: line.itemId,
              requestedQty: line.requestedQty,
              serializedAssetIds: serialsByLineId.get(line.id) ?? [],
            })),
            sourceLocation.id,
          );
          issueLines.forEach((line) => assertDeliverableMaterial(line.condition));

          await this.adjustReservations(
            manager,
            tenantId,
            sourceLocation.id,
            issueLines.map((line) =>
              this.toReservationAdjustment(
                line,
                this.resolveLineQuantity(line, serialsByLineId.get(line.id)?.length ?? 0),
                -1,
              ),
            ),
          );

          await this.verifyReservationAvailability(
            manager,
            tenantId,
            sourceLocation.id,
            issueLines.map((line) =>
              this.toReservationAdjustment(
                line,
                this.resolveLineQuantity(line, serialsByLineId.get(line.id)?.length ?? 0),
                1,
              ),
            ),
          );

          // S2.1 · B2: el kardex lleva el número de serie legible por serial.
          const serialNumberById = await this.loadSerialNumbersById(
            manager,
            tenantId,
            [...serialsByLineId.values()].flat(),
          );
          const ledgerLines = this.buildDispatchLedgerLines(
            issueLines,
            serialsByLineId,
            serialNumberById,
          );
          const idempotencyKey = `stock-issue:${issue.id}`;
          const originRefId =
            issue.commercialRefId ??
            issue.originRefId ??
            issue.costCenter ??
            issue.destinationRefId ??
            issue.id;

          const movement =
            issue.type === StockIssueType.SALE_DISPATCH
              ? await this.stockLedgerService.recordStockIssueSaleWithManager(
                  manager,
                  tenantId,
                  {
                    locationId: sourceLocation.id,
                    commercialRefId: issue.commercialRefId ?? issue.originRefId ?? originRefId,
                    idempotencyKey,
                    notes: validated.handoffNotes ?? null,
                    lines: ledgerLines,
                  },
                  actor,
                )
              : issue.type === StockIssueType.INTERNAL_CONSUMPTION
                ? await this.stockLedgerService.recordStockIssueInternalConsumptionWithManager(
                    manager,
                    tenantId,
                    {
                      locationId: sourceLocation.id,
                      costCenterRefId: issue.costCenter ?? originRefId,
                      reason: issue.reason ?? 'Consumo interno',
                      idempotencyKey,
                      notes: validated.handoffNotes ?? null,
                      lines: ledgerLines,
                    },
                    actor,
                  )
                : await this.stockLedgerService.recordStockIssueTransferWithManager(
                    manager,
                    tenantId,
                    {
                      sourceLocationId: sourceLocation.id,
                      destinationLocationId: destinationLocation!.id,
                      idempotencyKey,
                      originRefId,
                      handoffNotes: validated.handoffNotes ?? null,
                      notes: null,
                      lines: ledgerLines,
                    },
                    actor,
                  );

          issue.status = StockIssueStatus.DISPATCHED;
          issue.dispatchedByUserId = actor.sub;
          issue.handoffMethod = validated.handoffMethod;
          issue.handoffNotes = validated.handoffNotes ?? null;
          issue.handoffAttachments = validated.handoffAttachments ?? [];
          issue.stockMovementId = movement.movement.id;
          issue.closedAt = new Date();

          const savedIssue = await manager.save(StockIssue, issue);

          // MOD12 S2: la espejo issue_status se sincroniza en la misma transacción
          // (un solo UPDATE set-based); habilita el reciclaje del índice parcial.
          await this.syncSerialMirrorStatus(
            manager,
            tenantId,
            savedIssue.id,
            StockIssueStatus.DISPATCHED,
          );

          await manager.save(
            StockIssueLine,
            issueLines.map((line) => {
              const groupSize = serialsByLineId.get(line.id)?.length ?? 0;
              const quantity = this.resolveLineQuantity(line, groupSize);
              return { ...line, dispatchedQty: quantity.toFixed(2) };
            }),
          );

          const finalLines = await manager.find(StockIssueLine, {
            where: { issueId: id, tenantId },
            order: { createdAt: 'ASC' },
          });
          const viewsByLine = await this.buildLineSerialViews(manager, tenantId, issueSerials);
          const freshDetail = await this.toEnrichedDetail(
            manager,
            tenantId,
            savedIssue,
            finalLines,
            viewsByLine,
          );

          return {
            detail: {
              ...freshDetail,
              stockMovementId: savedIssue.stockMovementId!,
            },
            movementResult: movement,
            beforeByItem,
          };
        },
      );

      if (dispatched.movementResult) {
        const afterByItem = await this.domainEventPublisher.captureItemSnapshots(
          qr.manager,
          tenantId,
          [...new Set(dispatched.detail.lines.map((line) => line.itemId))],
        );
        this.domainEventPublisher.publishAfterCommittedMovement({
          tenantId,
          actorUserId: actor.sub,
          beforeByItem: dispatched.beforeByItem,
          afterByItem,
          movement: dispatched.movementResult.movement,
          lines: dispatched.movementResult.lines,
          created: dispatched.movementResult.created,
        });
      }

      return dispatched.detail;
    });
  }

  async update(
    id: string,
    input: UpdateStockIssueInput,
    actor: JwtPayload,
  ): Promise<StockIssueDetail> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const validated = UpdateStockIssueSchema.parse(input);

    const updated = await runInTenantSchema(this.dataSource, schemaName, async (qr) =>
      qr.manager.transaction(async (manager) => {
        const issue = await this.lockIssue(manager, tenantId, id);

        if (
          issue.status === StockIssueStatus.CANCELLED ||
          issue.status === StockIssueStatus.DISPATCHED ||
          issue.status === StockIssueStatus.RECEIVED
        ) {
          throw new BadRequestException('No se puede actualizar una salida en estado terminal.');
        }

        const nextType = validated.type ?? issue.type;
        const nextDestinationLocationId =
          validated.destinationLocationId !== undefined
            ? (validated.destinationLocationId ?? null)
            : issue.destinationLocationId;
        const nextOriginRefId =
          validated.originRefId !== undefined ? (validated.originRefId ?? null) : issue.originRefId;
        const nextCommercialRefId =
          validated.commercialRefId !== undefined
            ? (validated.commercialRefId ?? null)
            : issue.commercialRefId;
        const nextCostCenter =
          validated.costCenter !== undefined ? (validated.costCenter ?? null) : issue.costCenter;
        const nextReason =
          validated.reason !== undefined ? (validated.reason ?? null) : issue.reason;

        this.assertCommercialRefs(nextType, nextOriginRefId, nextCommercialRefId);
        this.assertInternalConsumption(nextType, nextCostCenter, nextReason);
        this.assertDestinationCompatibility(nextType, nextDestinationLocationId);
        if (nextType !== issue.type) this.assertNotCrewCustody(nextType);

        const previousSourceLocationId = issue.sourceLocationId;
        const previousLines = await manager.find(StockIssueLine, {
          where: { tenantId, issueId: id },
          order: { createdAt: 'ASC' },
        });
        // Grupo vigente antes de reemplazar: libera por el tamaño real del grupo,
        // no por el singular de transición (MOD12 S2 · ajuste G1).
        const previousSerials = await this.loadIssueSerials(manager, tenantId, id);
        const previousGroups = this.groupSerialAssetIdsByLine(previousSerials);

        issue.type = nextType;
        issue.sourceLocationId = validated.sourceLocationId ?? issue.sourceLocationId;
        issue.destinationLocationId = nextDestinationLocationId;
        issue.destinationRefId =
          validated.destinationRefId !== undefined
            ? (validated.destinationRefId ?? null)
            : issue.destinationRefId;
        issue.originRefId = nextOriginRefId;
        issue.commercialRefId = nextCommercialRefId;
        issue.costCenter = nextCostCenter;
        issue.reason = nextReason;
        issue.status = validated.status ?? issue.status;

        const nextSourceLocation = await this.resolveLocation(
          manager,
          tenantId,
          issue.sourceLocationId,
        );
        this.assertSourceIsMainWarehouse(nextSourceLocation);

        const destinationLocation = nextDestinationLocationId
          ? await this.resolveLocation(manager, tenantId, nextDestinationLocationId)
          : null;
        this.assertDistinctLocations(nextSourceLocation, destinationLocation);
        this.assertDestinationTypeForDispatch(nextType, destinationLocation);

        // Todo lo que se libera y lo que se reserva, de una vez y en orden fijo. Antes de guardar:
        // la llave foránea retiene la bodega de destino, que otros movimientos bloquean después.
        await lockMovementTargetsWithManager(manager, tenantId, [
          ...previousLines.map(({ itemId, condition }) => ({
            itemId,
            condition,
            locationIds: [previousSourceLocationId],
          })),
          ...(validated.lines ?? previousLines).map(({ itemId, condition }) => ({
            itemId,
            condition,
            locationIds: [issue.sourceLocationId],
          })),
          { locationIds: [nextDestinationLocationId] },
          ...(
            validated.lines?.flatMap((line) => line.serializedAssetIds ?? []) ??
            previousSerials.map((serial) => serial.serializedAssetId)
          ).map((serializedAssetId) => ({ serializedAssetId, locationIds: [] })),
        ]);

        const saved = await manager.save(StockIssue, issue);

        if (validated.lines) {
          // MOD12 S2 · B3: al reemplazar líneas se revalida el grupo contra la
          // bodega NUEVA, excluyendo la propia salida del chequeo de comprometidos.
          await this.assertSerializedGroupsIntegrity(
            manager,
            tenantId,
            validated.lines.map((line) => ({
              itemId: line.itemId,
              requestedQty: line.requestedQty,
              serializedAssetIds: normalizeSerialGroup(line) ?? [],
              lotId: line.lotId ?? null,
            })),
            saved.sourceLocationId,
            id,
          );
          validated.lines.forEach((line) => assertDeliverableMaterial(line.condition));

          // S2.1 · B2: liberación única de la reserva vigente (tamaño real del
          // grupo, no el singular de transición).
          await this.adjustReservations(
            manager,
            tenantId,
            previousSourceLocationId,
            previousLines.map((line) =>
              this.toReservationAdjustment(
                line,
                this.resolveLineQuantity(line, previousGroups.get(line.id)?.length ?? 0),
                -1,
              ),
            ),
          );

          // El delete de líneas arrastra las filas hijas por ON DELETE CASCADE:
          // el reemplazo que reusa seriales de la misma salida no auto-colisiona.
          await manager.delete(StockIssueLine, { tenantId, issueId: id });
          const nextLines = await manager.save(
            StockIssueLine,
            validated.lines.map((line) =>
              manager.create(StockIssueLine, {
                tenantId,
                issueId: id,
                itemId: line.itemId,
                requestedQty: line.requestedQty.toFixed(2),
                dispatchedQty: null,
                lotId: line.lotId ?? null,
                serializedAssetId: line.serializedAssetIds?.[0] ?? null,
                condition: line.condition,
              }),
            ),
          );

          // MOD12 S2 · B2: la reinsertión de la hija sincroniza la espejo con el
          // estado actual de la cabecera (no terminal: los estados terminales
          // entran solo por despacho o cancelación).
          const serialRows: StockIssueLineSerial[] = [];
          nextLines.forEach((savedLine, index) => {
            const group = validated.lines?.[index]?.serializedAssetIds ?? [];
            for (const serializedAssetId of group) {
              serialRows.push(
                manager.create(StockIssueLineSerial, {
                  tenantId,
                  lineId: savedLine.id,
                  issueId: id,
                  issueStatus: saved.status,
                  serializedAssetId,
                }),
              );
            }
          });
          await this.insertIssueLineSerials(manager, serialRows);

          // S2.1 · B2: reserva única agregada por (ítem, lote, condición).
          // MOD12 S2 · ajuste G1: la reserva la decide el tamaño del grupo.
          await this.adjustReservations(
            manager,
            tenantId,
            saved.sourceLocationId,
            validated.lines.map((line) =>
              this.toReservationAdjustment(
                line,
                this.resolveLineQuantity(line, line.serializedAssetIds?.length ?? 0),
                1,
              ),
            ),
          );
        } else if (
          validated.sourceLocationId &&
          validated.sourceLocationId !== previousSourceLocationId
        ) {
          // MOD12 S1 · B3: al cambiar de bodega las líneas vigentes deben seguir
          // cumpliendo contra la bodega NUEVA (el serial pudo quedar en el origen anterior).
          await this.assertSerializedGroupsIntegrity(
            manager,
            tenantId,
            previousLines.map((line) => ({
              itemId: line.itemId,
              requestedQty: line.requestedQty,
              serializedAssetIds: previousGroups.get(line.id) ?? [],
            })),
            saved.sourceLocationId,
            id,
          );
          previousLines.forEach((line) => assertDeliverableMaterial(line.condition));

          // S2.1 · B2: el cambio de bodega mueve la reserva vigente en dos
          // ajustes únicos (libera en origen anterior, reserva en la nueva).
          const movedQuantities = previousLines.map((line) =>
            this.resolveLineQuantity(line, previousGroups.get(line.id)?.length ?? 0),
          );
          await this.adjustReservations(
            manager,
            tenantId,
            previousSourceLocationId,
            previousLines.map((line, index) =>
              this.toReservationAdjustment(line, movedQuantities[index] ?? 0, -1),
            ),
          );
          await this.adjustReservations(
            manager,
            tenantId,
            saved.sourceLocationId,
            previousLines.map((line, index) =>
              this.toReservationAdjustment(line, movedQuantities[index] ?? 0, 1),
            ),
          );
        }

        const lines = await manager.find(StockIssueLine, {
          where: { tenantId, issueId: id },
          order: { createdAt: 'ASC' },
        });
        const currentSerials = await this.loadIssueSerials(manager, tenantId, id);
        const viewsByLine = await this.buildLineSerialViews(manager, tenantId, currentSerials);

        // S2.1 · B2: la autoría no se fabrica (sin `?? actor.sub`): viaja en
        // el evento post-commit.
        return this.toEnrichedDetail(manager, tenantId, saved, lines, viewsByLine);
      }),
    );

    this.domainEventPublisher.emitIssueUpdated({
      tenantId,
      issueId: updated.id,
      actorUserId: actor.sub,
    });
    return updated;
  }

  async cancel(id: string, actor: JwtPayload): Promise<StockIssue> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();

    const cancelled = await runInTenantSchema(this.dataSource, schemaName, async (qr) =>
      qr.manager.transaction(async (manager) => {
        const issue = await this.lockIssue(manager, tenantId, id);

        if (
          issue.status === StockIssueStatus.DISPATCHED ||
          issue.status === StockIssueStatus.RECEIVED ||
          issue.status === StockIssueStatus.CANCELLED
        ) {
          throw new BadRequestException('No se puede cancelar una salida en estado terminal.');
        }

        const lines = await manager.find(StockIssueLine, {
          where: { tenantId, issueId: id },
          order: { createdAt: 'ASC' },
        });

        // S2.1 · B2: liberación única agregada por (ítem, lote, condición).
        // MOD12 S2 · ajuste G1: libera por el tamaño real del grupo de seriales.
        const issueSerials = await this.loadIssueSerials(manager, tenantId, id);
        const serialsByLineId = this.groupSerialAssetIdsByLine(issueSerials);
        await this.adjustReservations(
          manager,
          tenantId,
          issue.sourceLocationId,
          lines.map((line) =>
            this.toReservationAdjustment(
              line,
              this.resolveLineQuantity(line, serialsByLineId.get(line.id)?.length ?? 0),
              -1,
            ),
          ),
        );

        issue.status = StockIssueStatus.CANCELLED;
        issue.closedAt = new Date();

        const savedIssue = await manager.save(StockIssue, issue);

        // MOD12 S2: espejo sincronizada en la misma transacción; libera el
        // compromiso de los seriales (reciclaje del índice parcial).
        await this.syncSerialMirrorStatus(manager, tenantId, id, StockIssueStatus.CANCELLED);

        return withoutRetryData(savedIssue);
      }),
    );

    this.domainEventPublisher.emitIssueCancelled({
      tenantId,
      issueId: cancelled.id,
      actorUserId: actor.sub,
    });
    return cancelled;
  }
}
