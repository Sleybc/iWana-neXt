import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  AuditAction,
  InventoryResponsibleType,
  MobileUnitReasonSchema,
  OpenMobileUnitHandoverSchema,
  ResolveMobileUnitDifferenceSchema,
  UserRole,
  WriteOffReason,
  WriteOffStatus,
  type MobileUnitContentLine,
  type MobileUnitDetail,
  type MobileUnitHandoverStatus,
  type MobileUnitReasonInput,
  type OpenMobileUnitHandoverInput,
  type ResolveMobileUnitDifferenceInput,
} from '@iwana/shared';
import { InventoryWriteOff, StockLocation, TenantContext, runInTenantSchema } from '@iwana/db';
import { DataSource, type EntityManager } from 'typeorm';
import { AuditService } from '../../audit/audit.service';
import type { AuditEntryInput } from '../../audit/interfaces/audit-entry.interface';
import { UnitPeoplePort } from '../ports/unit-people.port';
import { MobileUnitConfirmationService } from './mobile-unit-confirmation.service';
import { contentsVersion } from './mobile-unit-record.service';
import { MobileUnitService, type MobileUnitActor } from './mobile-unit.service';
import { lockMobileUnitPeopleWithManager } from './movement-locks.util';
import { GONE_ASSET_STATUSES } from './stock-overview.service';
import { WriteOffRespondersService } from './write-off-responders.service';

/** Lo que alguien aún puede confirmar. */
const UNCONFIRMED = ['PENDING', 'ON_RETURN'] as const;

const RESOLVED_WRITE_OFFS = `'${WriteOffStatus.COMPLETED}', '${WriteOffStatus.REJECTED}'`;

interface HandoverRow {
  id: string;
  status: MobileUnitHandoverStatus;
  unitId: string;
  nextLeadId: string;
  openedById: string;
}

interface Team {
  members: Array<{ userId: string; role: 'LEAD' | 'ASSISTANT'; away: boolean }>;
  supporterIds: string[];
}

/** Clave de una línea del conteo: el equipo, o el producto con su lote y condición. */
const lineKey = (line: {
  serializedAssetId?: string | null;
  itemId?: string;
  lotId?: string | null;
  condition?: string | null;
}): string =>
  line.serializedAssetId ?? [line.itemId, line.lotId ?? '', line.condition ?? ''].join('|');

/**
 * Relevo (ADR-123 D4): cambia integrantes contando todo lo que hay. El equipo cambia solo al cerrar,
 * y el relevo se cierra solo cuando ya no falta ninguna confirmación.
 */
@Injectable()
export class MobileUnitHandoverService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly people: UnitPeoplePort,
    private readonly units: MobileUnitService,
    private readonly confirmations: MobileUnitConfirmationService,
    private readonly responders: WriteOffRespondersService,
    private readonly audit: AuditService,
  ) {}

  async open(
    unitId: string,
    input: OpenMobileUnitHandoverInput,
    actor: MobileUnitActor,
  ): Promise<MobileUnitDetail> {
    const request = OpenMobileUnitHandoverSchema.parse(input);
    const { leadUserId, assistantUserIds } = request;
    const nextTeam = [leadUserId, ...assistantUserIds];
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const timezone = await this.responders.loadTimezone(tenantId);

    return runInTenantSchema(this.dataSource, schemaName, async ({ manager }) => {
      await this.units.lockActiveUnit(manager, tenantId, unitId);
      if (await this.findOpen(manager, tenantId, unitId)) {
        throw new ConflictException('La unidad ya tiene un relevo abierto.');
      }
      const { members, supporterIds } = await this.loadTeam(manager, tenantId, unitId);
      const current = members.map(({ userId }) => userId);
      await lockMobileUnitPeopleWithManager(manager, tenantId, [...current, ...nextTeam]);

      const entering = nextTeam.filter((id) => !current.includes(id));
      const leaving = current.filter((id) => !nextTeam.includes(id));
      const lead = members.find(({ role }) => role === 'LEAD');
      if (entering.length === 0 && leaving.length === 0 && lead?.userId === leadUserId) {
        throw new BadRequestException('El equipo queda igual. Cambia a alguien para relevar.');
      }
      await this.units.assertEligible(manager, tenantId, leadUserId, assistantUserIds, current);
      if (members.some(({ userId, away }) => userId === leadUserId && away)) {
        throw new ConflictException(
          'Quien quedaría a cargo está fuera o apoyando a otra unidad. Cierra antes ese registro.',
        );
      }
      if (supporterIds.length > 0 && (await this.isContractor(manager, tenantId, leadUserId))) {
        throw new ConflictException(
          'Alguien apoya a la unidad, y un contratista no recibe apoyo. Cierra antes ese apoyo.',
        );
      }

      const contents = await this.units.loadContents(manager, tenantId, unitId);
      if (contentsVersion(contents) !== request.contentsVersion) {
        throw new ConflictException(
          'Lo que hay en la unidad cambió mientras contabas. Revisa la lista y vuelve a contar.',
        );
      }
      const counted = this.matchCount(contents, request);

      const [{ id }] = (await manager.query(
        `INSERT INTO mobile_unit_handovers (tenant_id, location_id, next_lead_user_id, opened_by_user_id)
         VALUES ($1, $2, $3, $4) RETURNING id`,
        [tenantId, unitId, leadUserId, actor.userId],
      )) as [{ id: string }];
      await manager.query(
        `INSERT INTO mobile_unit_handover_lines
           (tenant_id, handover_id, line_kind, user_id, serialized_asset_id, item_id, lot_id,
            condition, expected_quantity, counted_quantity)
         SELECT $1, $2, line.kind, line.user_id, line.asset_id, line.item_id, line.lot_id,
                line.condition, line.expected, line.counted
           FROM jsonb_to_recordset($3::jsonb) AS line(
             kind text, user_id uuid, asset_id uuid, item_id uuid, lot_id uuid,
             condition stock_balance_condition, expected numeric, counted numeric)`,
        [
          tenantId,
          id,
          JSON.stringify([
            ...leaving.map((user_id) => ({ kind: 'MEMBER_OUT', user_id })),
            ...entering.map((user_id) => ({ kind: 'MEMBER_IN', user_id })),
            ...counted.map(({ line, quantity }) => ({
              kind: line.serializedAssetId ? 'ASSET' : 'STOCK',
              asset_id: line.serializedAssetId,
              item_id: line.itemId,
              lot_id: line.lotId,
              condition: line.condition,
              expected: line.quantity,
              counted: quantity,
            })),
          ]),
        ],
      );
      if (contents.length > 0) {
        // Quien sigue y está fuera confirma al volver; quien sale no volverá a esta unidad.
        const returning = members
          .filter(({ userId, away }) => away && !leaving.includes(userId))
          .map(({ userId }) => userId);
        await this.requestConfirmations(
          manager,
          tenantId,
          { unitId, handoverId: id },
          [...current, ...entering, ...supporterIds],
          returning,
        );
      }
      await this.writeAudit(manager, actor, AuditAction.CREATE, id, {
        newValue: { locationId: unitId, leadUserId, leaving, entering, lines: contents.length },
      });
      await this.closeIfCompleteWithManager(manager, tenantId, timezone, unitId, actor);
      return this.units.loadDetail(manager, tenantId, unitId, true);
    });
  }

  /** Para volver a contar. Lo que alguien ya confirmó se conserva. */
  async cancel(
    unitId: string,
    handoverId: string,
    input: MobileUnitReasonInput,
    actor: MobileUnitActor,
  ): Promise<MobileUnitDetail> {
    const { reason } = MobileUnitReasonSchema.parse(input);
    const { tenantId, schemaName } = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, schemaName, async ({ manager }) => {
      await this.units.lockUnit(manager, tenantId, unitId);
      const [found] = (await manager.query(
        `SELECT status FROM mobile_unit_handovers
          WHERE tenant_id = $1 AND location_id = $2 AND id = $3`,
        [tenantId, unitId, handoverId],
      )) as Array<Pick<HandoverRow, 'status'>>;
      if (!found) throw new NotFoundException('El relevo no existe.');
      await this.confirmations.assertNotPartyWithManager(
        manager,
        tenantId,
        { locationId: unitId, movementId: null, handoverId, absenceId: null },
        actor.userId,
      );
      if (found.status !== 'OPEN') {
        throw new ConflictException('El relevo ya se cerró o se descartó.');
      }
      await manager.query(
        `UPDATE mobile_unit_handovers
            SET status = 'CANCELLED', cancelled_at = clock_timestamp(), cancelled_by_user_id = $3,
                cancel_reason = $4
          WHERE tenant_id = $1 AND id = $2`,
        [tenantId, handoverId, actor.userId, reason],
      );
      await this.confirmations.decideWhereWithManager(
        manager,
        tenantId,
        { from: [...UNCONFIRMED, 'DIFFERENCE'], handoverId },
        { ...this.by(actor), status: 'VOIDED', action: 'VOID', note: reason },
      );
      await this.writeAudit(manager, actor, AuditAction.UPDATE, handoverId, {
        oldValue: { status: 'OPEN' },
        newValue: { status: 'CANCELLED' },
      });
      return this.units.loadDetail(manager, tenantId, unitId, true);
    });
  }

  /**
   * Cierra con motivo la confirmación de un relevo (R7). Una entrega siempre la confirma su persona,
   * y un apoyo se cierra o se anula completo.
   */
  async closeWithout(
    confirmationId: string,
    input: MobileUnitReasonInput,
    actor: MobileUnitActor,
  ): Promise<MobileUnitDetail> {
    const { reason } = MobileUnitReasonSchema.parse(input);
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const timezone = await this.responders.loadTimezone(tenantId);

    return runInTenantSchema(this.dataSource, schemaName, async ({ manager }) => {
      const found = await this.confirmations.lockConfirmationWithManager(
        manager,
        tenantId,
        confirmationId,
      );
      await this.confirmations.assertNotPartyWithManager(manager, tenantId, found, actor.userId);
      if (found.subject !== 'HANDOVER') {
        throw new ConflictException('Solo la confirmación de un relevo se cierra con un motivo.');
      }
      if (found.status !== 'PENDING') {
        throw new ConflictException(
          found.status === 'DIFFERENCE'
            ? 'Esa persona reportó una diferencia. Resuélvela antes.'
            : 'Esa confirmación no está pendiente.',
        );
      }
      const open = await this.findOpen(manager, tenantId, found.locationId);
      if (open?.nextLeadId === found.userId) {
        const { members } = await this.loadTeam(manager, tenantId, found.locationId);
        if (!members.some(({ userId }) => userId === found.userId)) {
          throw new ConflictException(
            'Quien entra a cargo de la unidad debe confirmar. Si no lo hará, descarta el relevo.',
          );
        }
      }
      await this.confirmations.recordDecisionWithManager(manager, tenantId, [found.id], {
        ...this.by(actor),
        status: 'CLOSED_WITHOUT',
        action: 'CLOSE_WITHOUT',
        note: reason,
      });
      await this.writeConfirmationAudit(manager, actor, found.id, found.status, 'CLOSED_WITHOUT');
      await this.closeIfCompleteWithManager(manager, tenantId, timezone, found.locationId, actor);
      return this.units.loadDetail(manager, tenantId, found.locationId, true);
    });
  }

  /** La persona vuelve a confirmar; si ya no es de la unidad, queda «salió sin confirmar». */
  async resolveDifference(
    confirmationId: string,
    input: ResolveMobileUnitDifferenceInput,
    actor: MobileUnitActor,
  ): Promise<MobileUnitDetail> {
    const { note } = ResolveMobileUnitDifferenceSchema.parse(input);
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const timezone = await this.responders.loadTimezone(tenantId);

    return runInTenantSchema(this.dataSource, schemaName, async ({ manager }) => {
      const found = await this.confirmations.lockConfirmationWithManager(
        manager,
        tenantId,
        confirmationId,
      );
      await this.confirmations.assertNotPartyWithManager(manager, tenantId, found, actor.userId);
      if (found.status !== 'DIFFERENCE') {
        throw new ConflictException('Esa confirmación no tiene una diferencia por resolver.');
      }
      await this.confirmations.recordDecisionWithManager(manager, tenantId, [found.id], {
        ...this.by(actor),
        status: 'PENDING',
        action: 'RESOLVE',
        note,
      });
      const [{ belongs }] = (await manager.query(
        `SELECT EXISTS (SELECT 1 FROM mobile_unit_members
                         WHERE tenant_id = $1 AND location_id = $2 AND user_id = $3
                           AND ended_at IS NULL)
             OR EXISTS (SELECT 1 FROM mobile_unit_absences
                         WHERE tenant_id = $1 AND host_location_id = $2 AND user_id = $3
                           AND ended_at IS NULL AND voided_at IS NULL)
             OR EXISTS (SELECT 1 FROM mobile_unit_handovers h
                          JOIN mobile_unit_handover_lines line
                            ON line.tenant_id = $1 AND line.handover_id = h.id
                         WHERE h.tenant_id = $1 AND h.id = $4 AND h.status = 'OPEN'
                           AND line.user_id = $3) AS belongs`,
        [tenantId, found.locationId, found.userId, found.handoverId],
      )) as [{ belongs: boolean }];
      if (!belongs) {
        await this.confirmations.recordDecisionWithManager(manager, tenantId, [found.id], {
          ...this.by(actor),
          status: 'LEFT_UNCONFIRMED',
          action: 'LEAVE',
        });
      }
      await this.writeConfirmationAudit(
        manager,
        actor,
        found.id,
        found.status,
        belongs ? 'PENDING' : 'LEFT_UNCONFIRMED',
      );
      await this.closeIfCompleteWithManager(manager, tenantId, timezone, found.locationId, actor);
      return this.units.loadDetail(manager, tenantId, found.locationId, true);
    });
  }

  /** Quien empieza a apoyar con un relevo abierto también lo confirma. */
  async includeSupporterWithManager(
    manager: EntityManager,
    tenantId: string,
    unitId: string,
    userId: string,
  ): Promise<void> {
    const open = await this.findOpen(manager, tenantId, unitId);
    if (!open) return;
    if (await this.isContractor(manager, tenantId, open.nextLeadId)) {
      throw new ConflictException(
        'La unidad quedará a cargo de un contratista, que no recibe apoyo.',
      );
    }
    await this.requestConfirmations(
      manager,
      tenantId,
      { unitId, handoverId: open.id },
      [userId],
      [],
    );
  }

  /**
   * Cierra el relevo abierto de la unidad, ya bloqueada, si nadie falta por confirmar. Todo ocurre
   * en un mismo instante: vigencias, responsable de la unidad y de sus equipos, y las bajas.
   */
  async closeIfCompleteWithManager(
    manager: EntityManager,
    tenantId: string,
    timezone: string,
    unitId: string,
    actor: MobileUnitActor,
  ): Promise<void> {
    const handover = await this.findOpen(manager, tenantId, unitId);
    if (!handover) return;
    const [{ waiting }] = (await manager.query(
      `SELECT EXISTS (SELECT 1 FROM mobile_unit_confirmations
                       WHERE tenant_id = $1 AND handover_id = $2
                         AND status IN ('PENDING', 'DIFFERENCE')) AS waiting`,
      [tenantId, handover.id],
    )) as [{ waiting: boolean }];
    if (waiting) return;

    // Antes de cambiar el equipo: la baja es de quienes respondían al contar.
    const writeOffIds = await this.requestMissing(manager, tenantId, timezone, handover);

    const [{ now }] = (await manager.query(`SELECT clock_timestamp()::text AS now`)) as [
      { now: string },
    ];
    const { members } = await this.loadTeam(manager, tenantId, unitId);
    const moving = (await manager.query(
      `SELECT line.line_kind AS kind, line.user_id AS "userId",
              COALESCE(c.status = 'CONFIRMED', TRUE) AS accepted
         FROM mobile_unit_handover_lines line
         LEFT JOIN mobile_unit_confirmations c
           ON c.tenant_id = $1 AND c.handover_id = line.handover_id AND c.user_id = line.user_id
        WHERE line.tenant_id = $1 AND line.handover_id = $2 AND line.user_id IS NOT NULL`,
      [tenantId, handover.id],
    )) as Array<{ kind: 'MEMBER_OUT' | 'MEMBER_IN'; userId: string; accepted: boolean }>;
    const leaving = moving.filter(({ kind }) => kind === 'MEMBER_OUT').map(({ userId }) => userId);
    // Quien entra y no confirmó no queda como integrante.
    const entering = moving
      .filter(({ kind, accepted }) => kind === 'MEMBER_IN' && accepted)
      .map(({ userId }) => userId);
    const previousLead = members.find(({ role }) => role === 'LEAD')?.userId ?? null;
    const leadChanges = previousLead !== handover.nextLeadId;
    // Cambiar de papel también cierra una vigencia y abre otra.
    const changingRole = leadChanges
      ? members
          .map(({ userId }) => userId)
          .filter(
            (id) => !leaving.includes(id) && (id === previousLead || id === handover.nextLeadId),
          )
      : [];

    await manager.query(
      `UPDATE mobile_unit_members SET ended_at = $4::timestamptz, closed_by_user_id = $5
        WHERE tenant_id = $1 AND location_id = $2 AND user_id = ANY($3::uuid[])
          AND ended_at IS NULL`,
      [tenantId, unitId, [...leaving, ...changingRole], now, actor.userId],
    );
    await this.units.rejectTakenPeople(() =>
      manager.query(
        `INSERT INTO mobile_unit_members
           (tenant_id, location_id, user_id, role, started_at, opened_by_user_id, handover_id)
         SELECT $1, $2, person.id, CASE WHEN person.id = $4 THEN 'LEAD' ELSE 'ASSISTANT' END,
                $5::timestamptz, $6, $7
           FROM unnest($3::uuid[]) AS person(id)`,
        [
          tenantId,
          unitId,
          [...entering, ...changingRole],
          handover.nextLeadId,
          now,
          actor.userId,
          handover.id,
        ],
      ),
    );
    await manager.query(
      `UPDATE mobile_unit_handovers
          SET status = 'CLOSED', closed_at = $3::timestamptz, closed_by_user_id = $4
        WHERE tenant_id = $1 AND id = $2`,
      [tenantId, handover.id, now, actor.userId],
    );
    // Quien se va deja de estar «fuera» de esta unidad; si apoya a otra, ese apoyo sigue.
    await manager.query(
      `UPDATE mobile_unit_absences SET ended_at = $4::timestamptz, ended_by_user_id = $5
        WHERE tenant_id = $1 AND home_location_id = $2 AND user_id = ANY($3::uuid[])
          AND kind = 'AWAY' AND ended_at IS NULL AND voided_at IS NULL`,
      [tenantId, unitId, leaving, now, actor.userId],
    );
    await this.confirmations.decideWhereWithManager(
      manager,
      tenantId,
      { from: UNCONFIRMED, unitId, userIds: leaving, subjects: ['DELIVERY', 'HANDOVER'] },
      { ...this.by(actor), status: 'LEFT_UNCONFIRMED', action: 'LEAVE' },
    );
    if (leadChanges) {
      await this.changeLead(manager, tenantId, unitId, previousLead, handover.nextLeadId, actor);
    }
    await this.writeAudit(manager, actor, AuditAction.UPDATE, handover.id, {
      oldValue: { status: 'OPEN', leadUserId: previousLead },
      newValue: {
        status: 'CLOSED',
        leadUserId: handover.nextLeadId,
        leaving,
        entering,
        writeOffIds,
      },
    });
  }

  private async changeLead(
    manager: EntityManager,
    tenantId: string,
    unitId: string,
    previousLead: string | null,
    nextLead: string,
    actor: MobileUnitActor,
  ): Promise<void> {
    await manager.update(StockLocation, { tenantId, id: unitId }, { responsibleRefId: nextLead });
    await manager.query(
      `WITH held AS (
         SELECT id FROM serialized_assets
          WHERE tenant_id = $1 AND current_location_id = $2
            AND current_status NOT IN (${GONE_ASSET_STATUSES})
          ORDER BY id FOR UPDATE
       )
       UPDATE serialized_assets a
          SET current_responsible_type = '${InventoryResponsibleType.TECHNICIAN}',
              current_responsible_ref_id = $3, updated_at = now()
         FROM held WHERE a.id = held.id`,
      [tenantId, unitId, nextLead],
    );
    if (!previousLead) return;
    // Lo que el anterior no confirmó de un apoyo lo confirma quien recibe la unidad.
    const pending = (await manager.query(
      `SELECT id, absence_id AS "absenceId", subject FROM mobile_unit_confirmations
        WHERE tenant_id = $1 AND location_id = $2 AND user_id = $3
          AND subject IN ('SUPPORT_START', 'SUPPORT_END') AND status IN ('PENDING', 'DIFFERENCE')
        ORDER BY id FOR UPDATE`,
      [tenantId, unitId, previousLead],
    )) as Array<{ id: string; absenceId: string; subject: string }>;
    if (pending.length === 0) return;
    await this.confirmations.recordDecisionWithManager(
      manager,
      tenantId,
      pending.map(({ id }) => id),
      { ...this.by(actor), status: 'LEFT_UNCONFIRMED', action: 'LEAVE' },
    );
    await manager.query(
      `INSERT INTO mobile_unit_confirmations (tenant_id, location_id, user_id, subject, absence_id)
       SELECT $1, $2, $3, fact.subject, fact.absence_id
         FROM unnest($4::uuid[], $5::text[]) AS fact(absence_id, subject)`,
      [
        tenantId,
        unitId,
        nextLead,
        pending.map(({ absenceId }) => absenceId),
        pending.map(({ subject }) => subject),
      ],
    );
  }

  /**
   * Una baja por cada faltante, a nombre de quien abrió el relevo. Un equipo cuenta si sigue en la
   * unidad y no tiene otra pendiente. De un producto se descuenta lo que salió desde el conteo, que
   * pudo gastarse antes de contar y anotarse después, y lo que ya se pidió dar de baja por pérdida o
   * robo; lo dañado sigue en la unidad y se cuenta.
   */
  private async requestMissing(
    manager: EntityManager,
    tenantId: string,
    timezone: string,
    handover: HandoverRow,
  ): Promise<string[]> {
    const missing = (await manager.query(
      `SELECT line.item_id AS "itemId", line.serialized_asset_id AS "serializedAssetId",
              1::numeric::text AS quantity
         FROM mobile_unit_handover_lines line
         JOIN serialized_assets a ON a.tenant_id = $1 AND a.id = line.serialized_asset_id
        WHERE line.tenant_id = $1 AND line.handover_id = $2 AND line.counted_quantity = 0
          AND a.current_location_id = $3 AND a.current_status NOT IN (${GONE_ASSET_STATUSES})
          AND NOT EXISTS (
            SELECT 1 FROM inventory_write_offs w
             WHERE w.tenant_id = $1 AND w.serialized_asset_id = a.id
               AND w.status NOT IN (${RESOLVED_WRITE_OFFS}))
       UNION ALL
       SELECT counted.item_id, NULL,
              (counted.missing - counted.explained)::text
         FROM (
           SELECT line.item_id, SUM(line.expected_quantity - line.counted_quantity) AS missing,
                  GREATEST(0, SUM(line.expected_quantity) - COALESCE((
                    SELECT SUM(b.quantity_on_hand) FROM stock_balances b
                     WHERE b.tenant_id = $1 AND b.location_id = $3 AND b.item_id = line.item_id), 0))
                  + COALESCE((
                    SELECT SUM(w.quantity) FROM inventory_write_offs w
                     WHERE w.tenant_id = $1 AND w.location_id = $3 AND w.item_id = line.item_id
                       AND w.serialized_asset_id IS NULL
                       AND w.reason IN ('${WriteOffReason.LOST}', '${WriteOffReason.STOLEN}')
                       AND w.status NOT IN (${RESOLVED_WRITE_OFFS})), 0) AS explained
             FROM mobile_unit_handover_lines line
            WHERE line.tenant_id = $1 AND line.handover_id = $2 AND line.line_kind = 'STOCK'
            GROUP BY line.item_id
         ) counted
        WHERE counted.missing > counted.explained`,
      [tenantId, handover.id, handover.unitId],
    )) as Array<{ itemId: string; serializedAssetId: string | null; quantity: string }>;
    if (missing.length === 0) return [];

    const { occurredOn, occurredTime, responders } =
      await this.responders.resolveForHandoverWithManager(manager, tenantId, timezone, handover.id);
    const saved = await manager.save(
      InventoryWriteOff,
      missing.map(({ itemId, serializedAssetId, quantity }) =>
        manager.create(InventoryWriteOff, {
          tenantId,
          itemId,
          serializedAssetId,
          locationId: handover.unitId,
          quantity,
          reason: WriteOffReason.LOST,
          status: WriteOffStatus.PENDING_APPROVAL,
          requestedByUserId: handover.openedById,
          notes: 'Faltó al contar en un relevo de la unidad.',
          handoverId: handover.id,
          occurredOn,
          occurredTime,
          responders,
        }),
      ),
    );
    return saved.map(({ id }) => id);
  }

  /** Todo lo que hay se cuenta, una vez y sin pasarse; un sobrante va por conteo de inventario. */
  private matchCount(
    contents: readonly MobileUnitContentLine[],
    { assets, stock }: ReturnType<typeof OpenMobileUnitHandoverSchema.parse>,
  ): Array<{ line: MobileUnitContentLine; quantity: number }> {
    const counts = new Map<string, number>([
      ...assets.map((asset) => [lineKey(asset), asset.present ? 1 : 0] as const),
      ...stock.map((line) => [lineKey(line), line.countedQuantity] as const),
    ]);
    if (
      counts.size !== assets.length + stock.length ||
      counts.size !== contents.length ||
      contents.some((line) => !counts.has(lineKey(line)))
    ) {
      throw new BadRequestException('Cuenta todo lo que hay en la unidad, cada línea una vez.');
    }
    return contents.map((line) => {
      const quantity = counts.get(lineKey(line))!;
      if (quantity > Number(line.quantity)) {
        throw new BadRequestException(
          'Contaste más de lo que figura en la unidad. Registra el sobrante con un conteo de inventario.',
        );
      }
      return { line, quantity };
    });
  }

  private async requestConfirmations(
    manager: EntityManager,
    tenantId: string,
    { unitId, handoverId }: { unitId: string; handoverId: string },
    userIds: readonly string[],
    returningIds: readonly string[],
  ): Promise<void> {
    await manager.query(
      `INSERT INTO mobile_unit_confirmations
         (tenant_id, location_id, user_id, subject, handover_id, status)
       SELECT $1, $2, person.id, 'HANDOVER', $3,
              CASE WHEN person.id = ANY($5::uuid[]) THEN 'ON_RETURN' ELSE 'PENDING' END
         FROM unnest($4::uuid[]) AS person(id)`,
      [tenantId, unitId, handoverId, userIds, returningIds],
    );
  }

  private async findOpen(
    manager: EntityManager,
    tenantId: string,
    unitId: string,
  ): Promise<HandoverRow | undefined> {
    const [row] = (await manager.query(
      `SELECT id, status, location_id AS "unitId", next_lead_user_id AS "nextLeadId",
              opened_by_user_id AS "openedById"
         FROM mobile_unit_handovers
        WHERE tenant_id = $1 AND location_id = $2 AND status = 'OPEN'`,
      [tenantId, unitId],
    )) as HandoverRow[];
    return row;
  }

  private async loadTeam(manager: EntityManager, tenantId: string, unitId: string): Promise<Team> {
    const members = (await manager.query(
      `SELECT m.user_id AS "userId", m.role,
              EXISTS (SELECT 1 FROM mobile_unit_absences a
                       WHERE a.tenant_id = $1 AND a.user_id = m.user_id
                         AND a.ended_at IS NULL AND a.voided_at IS NULL) AS away
         FROM mobile_unit_members m
        WHERE m.tenant_id = $1 AND m.location_id = $2 AND m.ended_at IS NULL
        ORDER BY m.role DESC, m.started_at, m.id`,
      [tenantId, unitId],
    )) as Team['members'];
    const supporters = (await manager.query(
      `SELECT user_id AS "userId" FROM mobile_unit_absences
        WHERE tenant_id = $1 AND host_location_id = $2 AND ended_at IS NULL AND voided_at IS NULL
        ORDER BY started_at, id`,
      [tenantId, unitId],
    )) as Array<{ userId: string }>;
    return { members, supporterIds: supporters.map(({ userId }) => userId) };
  }

  private async isContractor(
    manager: EntityManager,
    tenantId: string,
    userId: string,
  ): Promise<boolean> {
    const people = await this.people.findByIds(manager, tenantId, [userId]);
    return people.get(userId)?.category === UserRole.CONTRACTOR;
  }

  private by({ userId, sessionJti }: MobileUnitActor) {
    return { actorUserId: userId, sessionJti };
  }

  /** Solo identificadores y estados: motivos y notas quedan en su registro. */
  private writeAudit(
    manager: EntityManager,
    { userId, ipAddress, userAgent }: MobileUnitActor,
    action: AuditAction,
    entityId: string,
    change: Pick<AuditEntryInput, 'oldValue' | 'newValue'>,
  ): Promise<void> {
    return this.audit.logWithin(
      {
        action,
        entityType: 'MobileUnitHandover',
        entityId,
        userId,
        ipAddress,
        userAgent,
        ...change,
      },
      manager,
    );
  }

  private writeConfirmationAudit(
    manager: EntityManager,
    { userId, ipAddress, userAgent }: MobileUnitActor,
    entityId: string,
    before: string,
    after: string,
  ): Promise<void> {
    return this.audit.logWithin(
      {
        action: AuditAction.UPDATE,
        entityType: 'MobileUnitConfirmation',
        entityId,
        userId,
        ipAddress,
        userAgent,
        oldValue: { status: before },
        newValue: { status: after },
      },
      manager,
    );
  }
}
