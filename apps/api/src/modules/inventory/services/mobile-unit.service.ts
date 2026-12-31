import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  AccessPermissionKey,
  AssetLifecycleEventType,
  AuditAction,
  CreateMobileUnitSchema,
  InventoryItemCategory,
  InventoryResponsibleType,
  SerializedAssetStatus,
  StockBalanceCondition,
  StockLocationStatus,
  StockLocationType,
  StockMovementOrigin,
  UpdateMobileUnitSchema,
  UserRole,
  resolveNextStockLocationCode,
  type CreateMobileUnitInput,
  type MobileUnitCandidatesResponse,
  type MobileUnitContentLine,
  type MobileUnitDetail,
  type MobileUnitHistoryEntry,
  type MobileUnitIndicators,
  type MobileUnitListResponse,
  type MobileUnitListStatus,
  type MobileUnitMemberRole,
  type MobileUnitRecord,
  type MobileUnitTeam,
  type UpdateMobileUnitInput,
} from '@iwana/shared';
import {
  MobileUnitAbsence,
  MobileUnitMember,
  SerializedAsset,
  StockLocation,
  TenantContext,
  runInTenantSchema,
} from '@iwana/db';
import { DataSource, EntityManager } from 'typeorm';
import { buildPageMeta, clampPage, escapePickerLikePattern } from '../../../common/pagination';
import { AuditService } from '../../audit/audit.service';
import type { AuditEntryInput } from '../../audit/interfaces/audit-entry.interface';
import type { ListMobileUnitsQuery } from '../dto/mobile-units.dto';
import { UnitPeoplePort, toMobileUnitPerson } from '../ports/unit-people.port';
import { InventoryDomainEventPublisher } from './inventory-domain-event-publisher.service';
import { acquireLocationCodeLock, isPostgresUniqueViolation } from './inventory-postgres.util';
import { MobileUnitConfirmationService } from './mobile-unit-confirmation.service';
import { MobileUnitRecordService, contentsVersion } from './mobile-unit-record.service';
import {
  lockMobileUnitPeopleWithManager,
  lockMovementTargetsWithManager,
} from './movement-locks.util';
import { SerializedGroupValidator } from './serialized-group.validator';
import { StockLedgerService } from './stock-ledger.service';
import { StockLocationService } from './stock-location.service';
import { GONE_ASSET_STATUSES, SERIAL_TRACKING } from './stock-overview.service';

export interface MobileUnitActor {
  userId: string;
  sessionJti: string | null;
  ipAddress: string | null;
  userAgent: string | null;
}

interface UnitRow {
  id: string;
  code: string;
  name: string;
  status: StockLocationStatus;
  leadId: string | null;
  vehicleId: string | null;
  vehicleName: string | null;
  vehicleSerial: string | null;
  equipment: number;
  materials: number;
  tools: number;
  pendingDeliveries: number;
  deliveriesWithDifference: number;
  handoverOpen: boolean;
}

const UNIT_TYPE = `'${StockLocationType.MOBILE_TECHNICIAN}'`;
const ACTIVE = `'${StockLocationStatus.ACTIVE}'`;
const IS_TOOL = `i.category = '${InventoryItemCategory.TOOLS}'`;
/** Una entrega sigue abierta mientras alguien no la confirme, aunque esté fuera. */
const UNCONFIRMED = `('PENDING', 'ON_RETURN')`;

/**
 * Unidades de `$1` con lo que muestra cada tarjeta. El vehículo solo aparece mientras siga ubicado
 * en la unidad, y no cuenta como equipo.
 */
const UNITS_SQL = `
  SELECT l.id, l.code, l.name, l.status,
         CASE WHEN l.status = ${ACTIVE} THEN l.responsible_ref_id END AS "leadId",
         v.id AS "vehicleId", vi.name AS "vehicleName", v.serial_number AS "vehicleSerial",
         serial.equipment, bulk.materials, serial.tools + bulk.tools AS tools,
         delivery.pending AS "pendingDeliveries", delivery.difference AS "deliveriesWithDifference",
         EXISTS (SELECT 1 FROM mobile_unit_handovers h
                  WHERE h.tenant_id = $1 AND h.location_id = l.id AND h.status = 'OPEN')
           AS "handoverOpen"
    FROM stock_locations l
    LEFT JOIN serialized_assets v
      ON v.tenant_id = $1 AND v.id = l.vehicle_asset_id AND v.current_location_id = l.id
    LEFT JOIN inventory_items vi ON vi.tenant_id = $1 AND vi.id = v.inventory_item_id
    CROSS JOIN LATERAL (
      SELECT COUNT(*) FILTER (WHERE NOT (${IS_TOOL}))::int AS equipment,
             COUNT(*) FILTER (WHERE ${IS_TOOL})::int AS tools
        FROM serialized_assets a
        JOIN inventory_items i ON i.tenant_id = $1 AND i.id = a.inventory_item_id
       WHERE a.tenant_id = $1 AND a.current_location_id = l.id
         AND a.id IS DISTINCT FROM l.vehicle_asset_id
         AND a.current_status NOT IN (${GONE_ASSET_STATUSES})
    ) serial
    CROSS JOIN LATERAL (
      SELECT COUNT(DISTINCT i.id) FILTER (WHERE NOT (${IS_TOOL}))::int AS materials,
             COUNT(DISTINCT i.id) FILTER (WHERE ${IS_TOOL})::int AS tools
        FROM stock_balances b
        JOIN inventory_items i
          ON i.tenant_id = $1 AND i.id = b.item_id AND i.tracking_mode NOT IN (${SERIAL_TRACKING})
       WHERE b.tenant_id = $1 AND b.location_id = l.id AND b.quantity_on_hand > 0
    ) bulk
    CROSS JOIN LATERAL (
      SELECT COUNT(DISTINCT c.movement_id) FILTER (WHERE c.status IN ${UNCONFIRMED})::int AS pending,
             COUNT(DISTINCT c.movement_id) FILTER (WHERE c.status = 'DIFFERENCE')::int AS difference
        FROM mobile_unit_confirmations c
       WHERE c.tenant_id = $1 AND c.location_id = l.id AND c.subject = 'DELIVERY'
    ) delivery
   WHERE l.tenant_id = $1 AND l.type = ${UNIT_TYPE}`;

/** Un solo criterio para cada indicador y su filtro. */
const LIST_STATUS_SQL: Record<MobileUnitListStatus, string> = {
  PENDING_DELIVERIES: `u."pendingDeliveries" > 0`,
  WITH_DIFFERENCE: `u."deliveriesWithDifference" > 0`,
  OPEN_HANDOVER: `u."handoverOpen"`,
};

const canManageUnits = (permissions: readonly AccessPermissionKey[] | undefined): boolean =>
  permissions?.includes(AccessPermissionKey.INVENTORY_MOBILE_UNITS_MANAGE) === true;

/** Para buscar por nombre sin distinguir tildes ni mayúsculas. */
const foldText = (text: string): string =>
  text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

const iso = (value: Date): string => new Date(value).toISOString();

/**
 * Dueño de las unidades móviles y de sus vigencias (ADR-123 D2). `responsible_ref_id` y los
 * integrantes se escriben juntos y solo aquí.
 */
@Injectable()
export class MobileUnitService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly people: UnitPeoplePort,
    private readonly locations: StockLocationService,
    private readonly ledger: StockLedgerService,
    private readonly serialValidator: SerializedGroupValidator,
    private readonly events: InventoryDomainEventPublisher,
    private readonly confirmations: MobileUnitConfirmationService,
    private readonly records: MobileUnitRecordService,
    private readonly audit: AuditService,
  ) {}

  async list(
    query: ListMobileUnitsQuery,
    permissions: readonly AccessPermissionKey[] | undefined,
  ): Promise<MobileUnitListResponse> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const { page, limit } = clampPage(query.page, query.limit);
    const withTeam = canManageUnits(permissions);

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const params: unknown[] = [tenantId];
      const conditions = query.status ? [LIST_STATUS_SQL[query.status]] : [];
      if (query.search) {
        const like = `$${params.push(`%${escapePickerLikePattern(query.search)}%`)}`;
        const ids = `$${params.push(
          await this.findUnitIdsByPerson(qr.manager, tenantId, query.search, withTeam),
        )}`;
        conditions.push(`(u.name ILIKE ${like} OR u.code ILIKE ${like}
                    OR u."vehicleSerial" ILIKE ${like} OR u.id = ANY(${ids}::uuid[]))`);
      }
      const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const active = `WITH u AS (${UNITS_SQL} AND l.status = ${ACTIVE})`;
      const [indicators] = (await qr.manager.query(
        `${active}
         SELECT COUNT(*)::int AS active,
                COUNT(*) FILTER (WHERE ${LIST_STATUS_SQL.PENDING_DELIVERIES})::int AS "withPendingDeliveries",
                COUNT(*) FILTER (WHERE ${LIST_STATUS_SQL.WITH_DIFFERENCE})::int AS "withDifference",
                COUNT(*) FILTER (WHERE ${LIST_STATUS_SQL.OPEN_HANDOVER})::int AS "withOpenHandover"
           FROM u`,
        [tenantId],
      )) as [MobileUnitIndicators];
      const [{ total }] = (await qr.manager.query(
        `${active} SELECT COUNT(*)::int AS total FROM u ${where}`,
        params,
      )) as [{ total: number }];
      const rows = (await qr.manager.query(
        `${active} SELECT * FROM u ${where}
          ORDER BY LOWER(u.name), u.id LIMIT ${limit} OFFSET ${(page - 1) * limit}`,
        params,
      )) as UnitRow[];

      return {
        data: await this.toRecords(qr.manager, tenantId, rows, withTeam),
        meta: buildPageMeta({ total, page, limit }),
        indicators,
      };
    });
  }

  async get(
    id: string,
    permissions: readonly AccessPermissionKey[] | undefined,
  ): Promise<MobileUnitDetail> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    return runInTenantSchema(this.dataSource, schemaName, (qr) =>
      this.loadDetail(qr.manager, tenantId, id, canManageUnits(permissions)),
    );
  }

  async listPeople(): Promise<MobileUnitCandidatesResponse> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const people = await this.people.listFieldPeople(qr.manager, tenantId);
      const ids = people.map(({ id }) => id);
      const taken = await this.loadTaken(qr.manager, tenantId, ids);
      const cannotLeave = await this.loadCannotLeave(qr.manager, tenantId, ids);
      const sentence = (reason: string | undefined) =>
        reason ? `${reason.charAt(0).toUpperCase()}${reason.slice(1)}` : null;
      return {
        data: people.map(({ id, displayName, category }) => ({
          userId: id,
          displayName,
          category,
          canAssist: category === UserRole.TECHNICIAN,
          unavailableReason: sentence(taken.get(id)),
          supportUnavailableReason:
            category === UserRole.TECHNICIAN
              ? sentence(cannotLeave.get(id))
              : 'Solo un técnico puede apoyar a otra unidad',
        })),
      };
    });
  }

  async create(input: CreateMobileUnitInput, actor: MobileUnitActor): Promise<MobileUnitDetail> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const { name, leadUserId, assistantUserIds, vehicleAssetId } =
      CreateMobileUnitSchema.parse(input);
    let publish = () => {};

    const unit = await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const { manager } = qr;
      // El código va antes que las personas y el vehículo: un consumo también lo toma primero.
      await acquireLocationCodeLock(manager, tenantId);
      const memberIds = [leadUserId, ...assistantUserIds];
      await lockMobileUnitPeopleWithManager(manager, tenantId, memberIds);
      await this.assertEligible(manager, tenantId, leadUserId, assistantUserIds);
      const vehicle = vehicleAssetId
        ? await this.lockVehicle(manager, tenantId, vehicleAssetId)
        : null;

      const location = await this.rejectTakenPeople(async () => {
        const saved = await manager.save(
          StockLocation,
          manager.create(StockLocation, {
            tenantId,
            code: resolveNextStockLocationCode(
              await this.locations.loadTenantLocationCodes(manager, tenantId),
              StockLocationType.MOBILE_TECHNICIAN,
            ),
            name,
            type: StockLocationType.MOBILE_TECHNICIAN,
            status: StockLocationStatus.ACTIVE,
            responsibleRefId: leadUserId,
            maxCapacity: null,
            vehicleAssetId: vehicle?.asset.id ?? null,
          }),
        );
        // Un solo instante para todos. Van antes del traslado: sus confirmaciones los necesitan.
        await manager.query(
          `INSERT INTO mobile_unit_members
             (tenant_id, location_id, user_id, role, started_at, opened_by_user_id)
           SELECT $1, $2, person.id, CASE WHEN person.id = $4 THEN 'LEAD' ELSE 'ASSISTANT' END,
                  moment.now, $5
             FROM unnest($3::uuid[]) AS person(id),
                  (SELECT clock_timestamp() AS now) moment`,
          [tenantId, saved.id, memberIds, leadUserId, actor.userId],
        );
        return saved;
      });
      if (vehicle) {
        publish = await this.transferVehicle(manager, tenantId, location, vehicle, actor.userId);
      }
      await this.writeAudit(manager, actor, AuditAction.CREATE, location.id, {
        newValue: {
          code: location.code,
          leadUserId,
          assistantUserIds,
          vehicleAssetId: vehicle?.asset.id ?? null,
        },
      });
      return this.loadDetail(manager, tenantId, location.id, true);
    });
    publish();
    return unit;
  }

  async update(
    id: string,
    input: UpdateMobileUnitInput,
    actor: MobileUnitActor,
  ): Promise<MobileUnitDetail> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const { name, vehicleAssetId } = UpdateMobileUnitSchema.parse(input);

    return runInTenantSchema(this.dataSource, schemaName, async ({ manager }) => {
      const unit = await this.lockActiveUnit(manager, tenantId, id);
      const before = { name: unit.name, vehicleAssetId: unit.vehicleAssetId };
      if (vehicleAssetId) {
        const asset = await manager.findOne(SerializedAsset, {
          where: { tenantId, id: vehicleAssetId, currentLocationId: unit.id },
        });
        if (!asset?.serialNumber) {
          throw new BadRequestException(
            'El vehículo debe ser un equipo con serial que ya esté en la unidad.',
          );
        }
      }
      unit.name = name ?? unit.name;
      unit.vehicleAssetId = vehicleAssetId === undefined ? unit.vehicleAssetId : vehicleAssetId;
      await manager.save(StockLocation, unit);
      // El nombre puede llevar el de una persona: se registra que cambió, no su valor.
      await this.writeAudit(manager, actor, AuditAction.UPDATE, unit.id, {
        oldValue: { vehicleAssetId: before.vehicleAssetId },
        newValue: { vehicleAssetId: unit.vehicleAssetId },
        changedFields: [
          ...(before.name === unit.name ? [] : ['name']),
          ...(before.vehicleAssetId === unit.vehicleAssetId ? [] : ['vehicleAssetId']),
        ],
      });
      return this.loadDetail(manager, tenantId, unit.id, true);
    });
  }

  async close(id: string, actor: MobileUnitActor): Promise<MobileUnitDetail> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, schemaName, async ({ manager }) => {
      const unit = await this.lockActiveUnit(manager, tenantId, id);
      const [open] = (await manager.query(
        `SELECT EXISTS (SELECT 1 FROM stock_balances
                         WHERE tenant_id = $1 AND location_id = $2 AND quantity_on_hand <> 0)
             OR EXISTS (SELECT 1 FROM serialized_assets
                         WHERE tenant_id = $1 AND current_location_id = $2
                           AND current_status NOT IN (${GONE_ASSET_STATUSES})) AS contents,
                EXISTS (SELECT 1 FROM mobile_unit_handovers
                         WHERE tenant_id = $1 AND location_id = $2 AND status = 'OPEN') AS handover,
                -- Quien ya salió de la unidad puede seguir apoyando a otra.
                EXISTS (SELECT 1 FROM mobile_unit_absences a
                         WHERE a.tenant_id = $1 AND a.ended_at IS NULL AND a.voided_at IS NULL
                           AND (a.host_location_id = $2 OR EXISTS (
                             SELECT 1 FROM mobile_unit_members m
                              WHERE m.tenant_id = $1 AND m.location_id = $2 AND m.ended_at IS NULL
                                AND m.user_id = a.user_id))) AS absence`,
        [tenantId, unit.id],
      )) as [{ contents: boolean; handover: boolean; absence: boolean }];
      if (open.contents) {
        throw new ConflictException(
          'La unidad todavía tiene equipos, materiales o herramientas. Devuélvelos a bodega antes de cerrarla.',
        );
      }
      if (open.handover) {
        throw new ConflictException(
          'La unidad tiene un relevo abierto. Ciérralo o descártalo antes.',
        );
      }
      if (open.absence) {
        throw new ConflictException(
          'Alguien de la unidad está fuera o apoyando, o alguien la apoya. Cierra ese registro antes.',
        );
      }
      await manager.query(
        `UPDATE mobile_unit_members SET ended_at = moment.now, closed_by_user_id = $3
           FROM (SELECT clock_timestamp() AS now) moment
          WHERE tenant_id = $1 AND location_id = $2 AND ended_at IS NULL`,
        [tenantId, unit.id, actor.userId],
      );
      await this.confirmations.decideWhereWithManager(
        manager,
        tenantId,
        { from: ['PENDING', 'ON_RETURN'], unitId: unit.id },
        {
          status: 'LEFT_UNCONFIRMED',
          action: 'LEAVE',
          actorUserId: actor.userId,
          sessionJti: actor.sessionJti,
        },
      );
      unit.status = StockLocationStatus.INACTIVE;
      unit.vehicleAssetId = null;
      await manager.save(StockLocation, unit);
      await this.writeAudit(manager, actor, AuditAction.UPDATE, unit.id, {
        oldValue: { status: StockLocationStatus.ACTIVE },
        newValue: { status: unit.status },
      });
      return this.loadDetail(manager, tenantId, unit.id, true);
    });
  }

  /** Contenido de una unidad: cada equipo con serial y la existencia por producto, lote y condición. */
  async loadContents(
    manager: EntityManager,
    tenantId: string,
    locationId: string,
  ): Promise<MobileUnitContentLine[]> {
    return (await manager.query(
      `SELECT i.id AS "itemId", i.name AS "itemName", i.sku, held."group",
              held.asset_id AS "serializedAssetId", held.serial_number AS "serialNumber",
              held.lot_id AS "lotId", lot.lot_number AS "lotNumber", held.condition,
              held.quantity::numeric(20, 2)::text AS quantity,
              i.unit_of_measure AS "unitOfMeasure", held.is_vehicle AS "isVehicle"
         FROM (
           SELECT a.inventory_item_id AS item_id, a.id AS asset_id, a.serial_number, a.lot_id,
                  a.condition, 1 AS quantity, a.id IS NOT DISTINCT FROM l.vehicle_asset_id AS is_vehicle,
                  CASE WHEN ${IS_TOOL} THEN 'TOOL' ELSE 'EQUIPMENT' END AS "group"
             FROM serialized_assets a
             JOIN stock_locations l ON l.tenant_id = $1 AND l.id = a.current_location_id
             JOIN inventory_items i ON i.tenant_id = $1 AND i.id = a.inventory_item_id
            WHERE a.tenant_id = $1 AND a.current_location_id = $2
              AND a.current_status NOT IN (${GONE_ASSET_STATUSES})
           UNION ALL
           SELECT b.item_id, NULL, NULL, b.lot_id, b.condition, b.quantity_on_hand, FALSE,
                  CASE WHEN ${IS_TOOL} THEN 'TOOL' ELSE 'MATERIAL' END
             FROM stock_balances b
             JOIN inventory_items i
               ON i.tenant_id = $1 AND i.id = b.item_id
              AND i.tracking_mode NOT IN (${SERIAL_TRACKING})
            WHERE b.tenant_id = $1 AND b.location_id = $2 AND b.quantity_on_hand > 0
         ) held
         JOIN inventory_items i ON i.tenant_id = $1 AND i.id = held.item_id
         LEFT JOIN stock_lots lot ON lot.tenant_id = $1 AND lot.id = held.lot_id
        ORDER BY held."group", LOWER(i.name), held.serial_number, lot.lot_number, held.condition`,
      [tenantId, locationId],
    )) as MobileUnitContentLine[];
  }

  async loadDetail(
    manager: EntityManager,
    tenantId: string,
    id: string,
    withTeam: boolean,
  ): Promise<MobileUnitDetail> {
    const rows = (await manager.query(`${UNITS_SQL} AND l.id = $2`, [tenantId, id])) as UnitRow[];
    if (rows.length === 0) throw new NotFoundException('La unidad móvil no existe.');
    const [record] = await this.toRecords(manager, tenantId, rows, withTeam);
    const contents = await this.loadContents(manager, tenantId, id);
    return {
      ...record!,
      contents,
      ...(withTeam
        ? {
            contentsVersion: contentsVersion(contents),
            handovers: await this.records.loadHandovers(manager, tenantId, id),
            absences: await this.records.loadAbsences(manager, tenantId, id),
            deliveries: await this.confirmations.loadDeliveries(manager, tenantId, id),
            history: await this.loadHistory(manager, tenantId, id),
          }
        : {}),
    };
  }

  private async toRecords(
    manager: EntityManager,
    tenantId: string,
    rows: UnitRow[],
    withTeam: boolean,
  ): Promise<MobileUnitRecord[]> {
    const teams = withTeam
      ? await this.loadTeams(
          manager,
          tenantId,
          rows.map(({ id }) => id),
        )
      : null;
    const leads = await this.people.findByIds(
      manager,
      tenantId,
      rows.flatMap(({ leadId }) => (leadId ? [leadId] : [])),
    );
    return rows.map((row) => ({
      id: row.id,
      code: row.code,
      name: row.name,
      status: row.status,
      lead: row.leadId ? toMobileUnitPerson(leads, row.leadId) : null,
      vehicle: row.vehicleId
        ? { assetId: row.vehicleId, itemName: row.vehicleName!, serialNumber: row.vehicleSerial }
        : null,
      counts: { equipment: row.equipment, materials: row.materials, tools: row.tools },
      pendingDeliveries: row.pendingDeliveries,
      deliveriesWithDifference: row.deliveriesWithDifference,
      handoverOpen: row.handoverOpen,
      ...(teams ? { team: teams.get(row.id) ?? { members: [], supporters: [] } } : {}),
    }));
  }

  /** Integrantes y apoyos vigentes de cada unidad. */
  async loadTeams(
    manager: EntityManager,
    tenantId: string,
    unitIds: string[],
  ): Promise<Map<string, MobileUnitTeam>> {
    const members = (await manager.query(
      `SELECT location_id AS "unitId", user_id AS "userId", role, started_at AS "startedAt"
         FROM mobile_unit_members
        WHERE tenant_id = $1 AND location_id = ANY($2::uuid[]) AND ended_at IS NULL
        ORDER BY role = 'LEAD' DESC, started_at, id`,
      [tenantId, unitIds],
    )) as Array<{ unitId: string; userId: string; role: MobileUnitMemberRole; startedAt: Date }>;
    const absences = (await manager.query(
      `SELECT a.user_id AS "userId", a.kind, a.started_at AS "startedAt",
              a.expected_return_on::text AS "expectedReturnOn",
              a.home_location_id AS "homeId", home.name AS "homeName",
              a.host_location_id AS "hostId", host.name AS "hostName"
         FROM mobile_unit_absences a
         LEFT JOIN stock_locations home ON home.tenant_id = $1 AND home.id = a.home_location_id
         LEFT JOIN stock_locations host ON host.tenant_id = $1 AND host.id = a.host_location_id
        WHERE a.tenant_id = $1 AND a.ended_at IS NULL AND a.voided_at IS NULL
          AND (a.home_location_id = ANY($2::uuid[]) OR a.host_location_id = ANY($2::uuid[]))
        ORDER BY a.started_at, a.id`,
      [tenantId, unitIds],
    )) as Array<
      Pick<MobileUnitAbsence, 'userId' | 'kind' | 'startedAt' | 'expectedReturnOn'> & {
        homeId: string | null;
        homeName: string | null;
        hostId: string | null;
        hostName: string | null;
      }
    >;
    const people = await this.people.findByIds(
      manager,
      tenantId,
      [...members, ...absences].map(({ userId }) => userId),
    );

    return new Map(
      unitIds.map((unitId) => [
        unitId,
        {
          members: members
            .filter((member) => member.unitId === unitId)
            .map(({ userId, role, startedAt }) => {
              const away = absences.find((a) => a.userId === userId && a.homeId === unitId);
              return {
                ...toMobileUnitPerson(people, userId),
                role,
                startedAt: iso(startedAt),
                away: away
                  ? {
                      kind: away.kind,
                      host: away.hostId ? { id: away.hostId, name: away.hostName! } : null,
                      startedAt: iso(away.startedAt),
                      expectedReturnOn: away.expectedReturnOn,
                    }
                  : null,
              };
            }),
          supporters: absences
            .filter(({ hostId }) => hostId === unitId)
            .map((support) => ({
              ...toMobileUnitPerson(people, support.userId),
              home: support.homeId ? { id: support.homeId, name: support.homeName! } : null,
              startedAt: iso(support.startedAt),
              expectedReturnOn: support.expectedReturnOn,
            })),
        },
      ]),
    );
  }

  private async loadHistory(
    manager: EntityManager,
    tenantId: string,
    unitId: string,
  ): Promise<MobileUnitHistoryEntry[]> {
    const periods = await manager.find(MobileUnitMember, {
      where: { tenantId, locationId: unitId },
      order: { startedAt: 'DESC', role: 'DESC', id: 'ASC' },
    });
    const people = await this.people.findByIds(
      manager,
      tenantId,
      periods.map(({ userId }) => userId),
    );
    return periods.map(({ userId, role, startedAt, endedAt }) => ({
      ...toMobileUnitPerson(people, userId),
      role,
      startedAt: iso(startedAt),
      endedAt: endedAt ? iso(endedAt) : null,
    }));
  }

  /** Sin permiso para ver integrantes solo se busca entre responsables: lo contrario los revelaría. */
  private async findUnitIdsByPerson(
    manager: EntityManager,
    tenantId: string,
    search: string,
    withTeam: boolean,
  ): Promise<string[]> {
    const links = (await manager.query(
      withTeam
        ? `SELECT location_id AS "unitId", user_id AS "userId" FROM mobile_unit_members
            WHERE tenant_id = $1 AND ended_at IS NULL`
        : `SELECT id AS "unitId", responsible_ref_id AS "userId" FROM stock_locations
            WHERE tenant_id = $1 AND type = ${UNIT_TYPE} AND status = ${ACTIVE}
              AND responsible_ref_id IS NOT NULL`,
      [tenantId],
    )) as Array<{ unitId: string; userId: string }>;
    const people = await this.people.findByIds(
      manager,
      tenantId,
      links.map(({ userId }) => userId),
    );
    const term = foldText(search);
    return links
      .filter(({ userId }) => foldText(people.get(userId)?.displayName ?? '').includes(term))
      .map(({ unitId }) => unitId);
  }

  /** Quién ya integra una unidad, apoya a una o entra a una con un relevo abierto (R2, R13). */
  private async loadTaken(
    manager: EntityManager,
    tenantId: string,
    userIds: string[],
  ): Promise<Map<string, string>> {
    const rows = (await manager.query(
      `SELECT line.user_id AS "userId", 'entra a ' || l.name || ' con un relevo abierto' AS reason
         FROM mobile_unit_handover_lines line
         JOIN mobile_unit_handovers h
           ON h.tenant_id = $1 AND h.id = line.handover_id AND h.status = 'OPEN'
         JOIN stock_locations l ON l.tenant_id = $1 AND l.id = h.location_id
        WHERE line.tenant_id = $1 AND line.user_id = ANY($2::uuid[])
          AND line.line_kind = 'MEMBER_IN'
       UNION ALL
       SELECT a.user_id, 'está apoyando a ' || l.name
         FROM mobile_unit_absences a
         JOIN stock_locations l ON l.tenant_id = $1 AND l.id = a.host_location_id
        WHERE a.tenant_id = $1 AND a.user_id = ANY($2::uuid[]) AND a.kind = 'SUPPORT'
          AND a.ended_at IS NULL AND a.voided_at IS NULL
       UNION ALL
       SELECT m.user_id, 'ya está en ' || l.name
         FROM mobile_unit_members m
         JOIN stock_locations l ON l.tenant_id = $1 AND l.id = m.location_id
        WHERE m.tenant_id = $1 AND m.user_id = ANY($2::uuid[]) AND m.ended_at IS NULL`,
      [tenantId, userIds],
    )) as Array<{ userId: string; reason: string }>;
    // La unidad propia manda sobre el apoyo.
    return new Map(rows.map(({ userId, reason }) => [userId, reason]));
  }

  /** Quién no puede irse a apoyar ni quedar fuera hoy, con su motivo. */
  async loadCannotLeave(
    manager: EntityManager,
    tenantId: string,
    userIds: readonly string[],
  ): Promise<Map<string, string>> {
    const rows = (await manager.query(
      `SELECT m.user_id AS "userId", 'es responsable de ' || l.name AS reason
         FROM mobile_unit_members m
         JOIN stock_locations l ON l.tenant_id = $1 AND l.id = m.location_id
        WHERE m.tenant_id = $1 AND m.user_id = ANY($2::uuid[]) AND m.ended_at IS NULL
          AND m.role = 'LEAD'
       UNION ALL
       SELECT person.id, person.verb || l.name || ' con un relevo abierto'
         FROM mobile_unit_handovers h
         JOIN stock_locations l ON l.tenant_id = $1 AND l.id = h.location_id
        CROSS JOIN LATERAL (
          SELECT h.next_lead_user_id AS id, 'entra o queda a cargo de ' AS verb
          UNION SELECT line.user_id, CASE line.line_kind WHEN 'MEMBER_OUT' THEN 'sale de '
                                       ELSE 'entra o queda a cargo de ' END FROM mobile_unit_handover_lines line
                 WHERE line.tenant_id = $1 AND line.handover_id = h.id
                   AND line.line_kind IN ('MEMBER_IN', 'MEMBER_OUT')
        ) person
        WHERE h.tenant_id = $1 AND h.status = 'OPEN' AND person.id = ANY($2::uuid[])
       UNION ALL
       SELECT a.user_id, CASE WHEN a.kind = 'SUPPORT' THEN 'está apoyando a ' || l.name
                              ELSE 'está fuera temporalmente' END
         FROM mobile_unit_absences a
         LEFT JOIN stock_locations l ON l.tenant_id = $1 AND l.id = a.host_location_id
        WHERE a.tenant_id = $1 AND a.user_id = ANY($2::uuid[])
          AND a.ended_at IS NULL AND a.voided_at IS NULL`,
      [tenantId, userIds],
    )) as Array<{ userId: string; reason: string }>;
    return new Map(rows.map(({ userId, reason }) => [userId, reason]));
  }

  /** `current`: quienes ya integran la unidad que cambia, que no cuentan como ocupados. */
  async assertEligible(
    manager: EntityManager,
    tenantId: string,
    leadId: string,
    assistantIds: readonly string[],
    current: readonly string[] = [],
  ): Promise<void> {
    const ids = [leadId, ...assistantIds];
    const people = await this.people.findByIds(manager, tenantId, ids);
    if (ids.some((id) => !people.get(id)?.active)) {
      throw new BadRequestException('Una de las personas no existe o su usuario está inactivo.');
    }
    const leadCategory = people.get(leadId)!.category;
    if (leadCategory !== UserRole.TECHNICIAN && leadCategory !== UserRole.CONTRACTOR) {
      throw new BadRequestException('El responsable debe ser Técnico o Contratista.');
    }
    if (leadCategory === UserRole.CONTRACTOR && assistantIds.length > 0) {
      throw new BadRequestException('Una unidad a cargo de un contratista no lleva auxiliares.');
    }
    if (assistantIds.some((id) => people.get(id)!.category !== UserRole.TECHNICIAN)) {
      throw new BadRequestException('Los auxiliares deben ser técnicos.');
    }
    const [taken] = (
      await this.loadTaken(
        manager,
        tenantId,
        ids.filter((id) => !current.includes(id)),
      )
    ).values();
    if (taken) {
      // Sin su nombre: el mensaje de un rechazo puede quedar en los registros del servidor.
      throw new ConflictException(`Una de las personas ${taken}.`);
    }
  }

  /** Bloquea el vehículo y su saldo, y comprueba que pueda salir de su bodega. */
  private async lockVehicle(
    manager: EntityManager,
    tenantId: string,
    assetId: string,
  ): Promise<LockedVehicle> {
    const found = await manager.findOne(SerializedAsset, { where: { tenantId, id: assetId } });
    if (!found?.serialNumber || !found.currentLocationId) {
      throw new BadRequestException(
        'El vehículo debe ser un equipo con serial disponible en una bodega.',
      );
    }
    const sourceId = found.currentLocationId;
    // Antes de bloquear: las unidades van antes que las personas, y aquí ya se tomaron estas.
    const source = await manager.findOne(StockLocation, { where: { tenantId, id: sourceId } });
    if (!source || source.type === StockLocationType.MOBILE_TECHNICIAN) {
      throw new BadRequestException(
        'El vehículo debe ser un equipo con serial disponible en una bodega.',
      );
    }
    await lockMovementTargetsWithManager(
      manager,
      tenantId,
      Object.values(StockBalanceCondition).map((condition) => ({
        serializedAssetId: assetId,
        locationIds: [sourceId],
        condition,
      })),
    );
    // Se valida lo que quedó tras el bloqueo: otra salida pudo llevárselo mientras tanto.
    await this.serialValidator.assertGroupsIntegrity(
      manager,
      tenantId,
      [{ itemId: found.inventoryItemId, requestedQty: 1, serializedAssetIds: [assetId] }],
      sourceId,
    );
    // El saldo que lo lleva: el de su lote o, en los antiguos, el que quedó sin lote.
    const [balance] = (await manager.query(
      `SELECT lot_id AS "lotId", condition FROM stock_balances
        WHERE tenant_id = $1 AND item_id = $2 AND location_id = $3
          AND (lot_id = $4 OR lot_id IS NULL)
          AND condition <> '${StockBalanceCondition.DAMAGED}'
          AND quantity_on_hand - quantity_reserved >= 1
        ORDER BY (condition::text IS NOT DISTINCT FROM $5) DESC, lot_id NULLS LAST LIMIT 1`,
      [tenantId, found.inventoryItemId, sourceId, found.lotId, found.condition],
    )) as Array<{ lotId: string | null; condition: StockBalanceCondition }>;
    if (!balance) {
      throw new ConflictException('El vehículo no tiene existencia disponible en su bodega.');
    }
    return { asset: found, sourceId, balance };
  }

  /**
   * El vehículo entra por el mismo traslado de Inventario, en la transacción del alta: si falla, no
   * queda la unidad a medias. Devuelve la publicación de eventos para después del commit.
   */
  private async transferVehicle(
    manager: EntityManager,
    tenantId: string,
    unit: StockLocation,
    { asset, sourceId, balance }: LockedVehicle,
    actorUserId: string,
  ): Promise<() => void> {
    const itemIds = [asset.inventoryItemId];
    const beforeByItem = await this.events.captureItemSnapshots(manager, tenantId, itemIds);
    const result = await this.ledger.recordMovementWithManager(
      manager,
      tenantId,
      {
        origin: StockMovementOrigin.TRANSFER,
        originContext: 'inventory.transfer',
        originRefId: asset.id,
        idempotencyKey: `mobile-unit-vehicle:${unit.id}`,
        notes: `Vehículo entregado al crear la unidad ${unit.code}`,
        lines: [
          { locationId: sourceId, quantity: -1 },
          { locationId: unit.id, quantity: 1 },
        ].map((side) => ({
          ...side,
          ...balance,
          itemId: asset.inventoryItemId,
          serializedAssetId: asset.id,
        })),
        assetTransitions: [
          {
            serializedAssetId: asset.id,
            toStatus: SerializedAssetStatus.ASSIGNED_TO_TECHNICIAN,
            currentLocationId: unit.id,
            currentResponsibleType: InventoryResponsibleType.TECHNICIAN,
            currentResponsibleRefId: unit.responsibleRefId,
            eventType: AssetLifecycleEventType.TRANSFERRED,
          },
        ],
      },
      { sub: actorUserId },
    );
    const afterByItem = await this.events.captureItemSnapshots(manager, tenantId, itemIds);
    return () =>
      this.events.publishAfterCommittedMovement({
        tenantId,
        actorUserId,
        beforeByItem,
        afterByItem,
        ...result,
      });
  }

  /** Respaldo de los índices únicos: una persona ya integrada en otra unidad. */
  async rejectTakenPeople<T>(save: () => Promise<T>): Promise<T> {
    try {
      return await save();
    } catch (error) {
      if (isPostgresUniqueViolation(error)) {
        throw new ConflictException('Una de las personas ya está en otra unidad móvil.');
      }
      throw error;
    }
  }

  async lockUnit(manager: EntityManager, tenantId: string, id: string): Promise<StockLocation> {
    const unit = await manager.findOne(StockLocation, {
      where: { tenantId, id, type: StockLocationType.MOBILE_TECHNICIAN },
      lock: { mode: 'pessimistic_write' },
    });
    if (!unit) throw new NotFoundException('La unidad móvil no existe.');
    return unit;
  }

  async lockActiveUnit(
    manager: EntityManager,
    tenantId: string,
    id: string,
  ): Promise<StockLocation> {
    const unit = await this.lockUnit(manager, tenantId, id);
    if (unit.status !== StockLocationStatus.ACTIVE) {
      throw new ConflictException('La unidad móvil está cerrada.');
    }
    return unit;
  }

  private async writeAudit(
    manager: EntityManager,
    { userId, ipAddress, userAgent }: MobileUnitActor,
    action: AuditAction,
    entityId: string,
    change: Pick<AuditEntryInput, 'oldValue' | 'newValue' | 'changedFields'>,
  ): Promise<void> {
    await this.audit.logWithin(
      { action, entityType: 'MobileUnit', entityId, userId, ipAddress, userAgent, ...change },
      manager,
    );
  }
}

interface LockedVehicle {
  asset: SerializedAsset;
  sourceId: string;
  balance: { lotId: string | null; condition: StockBalanceCondition };
}
