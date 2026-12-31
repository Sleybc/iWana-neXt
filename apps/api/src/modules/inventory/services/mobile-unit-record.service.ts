import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type {
  MobileUnitAbsenceKind,
  MobileUnitAbsenceRecord,
  MobileUnitConfirmationRecord,
  MobileUnitConfirmationStatus,
  MobileUnitConfirmationSubject,
  MobileUnitContentLine,
  MobileUnitEntryLine,
  MobileUnitHandoverLine,
  MobileUnitHandoverRecord,
  MobileUnitHandoverStatus,
} from '@iwana/shared';
import type { EntityManager } from 'typeorm';
import { UnitPeoplePort, toMobileUnitPerson } from '../ports/unit-people.port';
import { CONFIRMATION_NOTES_SQL } from './mobile-unit-confirmation.service';

const RECENT_HANDOVERS = 20;
const RECENT_ABSENCES = 50;

type VersionedLine = Pick<
  MobileUnitContentLine,
  'itemId' | 'lotId' | 'condition' | 'serializedAssetId' | 'quantity'
>;

/** Cambia si cambia algo de lo que hay, no si cambia un nombre o el orden. */
export function contentsVersion(lines: readonly VersionedLine[]): string {
  const canonical = lines
    .map(({ itemId, lotId, condition, serializedAssetId, quantity }) =>
      [itemId, lotId, condition, serializedAssetId, quantity].join('|'),
    )
    .sort();
  return createHash('sha256').update(canonical.join('\n')).digest('hex');
}

/** Como se muestra a quien confirma: por equipo o por producto, sin lote ni condición. */
export function toEntryLines(lines: readonly MobileUnitEntryLine[]): MobileUnitEntryLine[] {
  const merged = new Map<string, MobileUnitEntryLine>();
  for (const { itemId, itemName, serialNumber, quantity, unitOfMeasure } of lines) {
    const key = `${itemId}:${serialNumber ?? ''}`;
    const total = Number(quantity) + Number(merged.get(key)?.quantity ?? 0);
    if (total > 0) {
      merged.set(key, {
        itemId,
        itemName,
        serialNumber,
        quantity: total.toFixed(2),
        unitOfMeasure,
      });
    }
  }
  return [...merged.values()];
}

const iso = (value: Date | null): string | null => value?.toISOString() ?? null;

export type HandoverChanges = Pick<
  MobileUnitHandoverRecord,
  'nextLead' | 'leaving' | 'entering' | 'lines'
>;

/** Relevos, apoyos y ausencias ya registrados. Solo lee. */
@Injectable()
export class MobileUnitRecordService {
  constructor(private readonly people: UnitPeoplePort) {}

  /** El abierto, los que esperan a alguien y los últimos. */
  async loadHandovers(
    manager: EntityManager,
    tenantId: string,
    unitId: string,
  ): Promise<MobileUnitHandoverRecord[]> {
    const rows = (await manager.query(
      `SELECT * FROM (
         SELECT h.id, h.status, h.opened_at AS "openedAt", h.opened_by_user_id AS "openedById",
                h.closed_at AS "closedAt", h.cancelled_at AS "cancelledAt",
                h.cancel_reason AS "cancelReason",
                ROW_NUMBER() OVER (ORDER BY h.opened_at DESC, h.id DESC) AS position
           FROM mobile_unit_handovers h WHERE h.tenant_id = $1 AND h.location_id = $2
       ) recent
        WHERE status = 'OPEN' OR position <= ${RECENT_HANDOVERS}
           OR EXISTS (SELECT 1 FROM mobile_unit_confirmations c
                       WHERE c.tenant_id = $1 AND c.handover_id = recent.id
                         AND c.status IN ('PENDING', 'ON_RETURN', 'DIFFERENCE'))
        ORDER BY position`,
      [tenantId, unitId],
    )) as Array<{
      id: string;
      status: MobileUnitHandoverStatus;
      openedAt: Date;
      openedById: string;
      closedAt: Date | null;
      cancelledAt: Date | null;
      cancelReason: string | null;
    }>;
    const ids = rows.map(({ id }) => id);
    const changes = await this.loadHandoverChanges(manager, tenantId, ids);
    const confirmations = await this.loadConfirmations(manager, tenantId, 'handover_id', ids);
    const people = await this.people.findByIds(
      manager,
      tenantId,
      rows.map(({ openedById }) => openedById),
    );
    return rows.map((row) => ({
      id: row.id,
      status: row.status,
      openedAt: iso(row.openedAt)!,
      openedBy: toMobileUnitPerson(people, row.openedById),
      closedAt: iso(row.closedAt),
      cancelledAt: iso(row.cancelledAt),
      cancelReason: row.cancelReason,
      ...changes.get(row.id)!,
      confirmations: confirmations.get(row.id) ?? [],
    }));
  }

  /** Quiénes salen y entran en cada relevo, y su conteo. */
  async loadHandoverChanges(
    manager: EntityManager,
    tenantId: string,
    handoverIds: readonly string[],
  ): Promise<Map<string, HandoverChanges>> {
    const leads = (await manager.query(
      `SELECT id, next_lead_user_id AS "userId" FROM mobile_unit_handovers
        WHERE tenant_id = $1 AND id = ANY($2::uuid[])`,
      [tenantId, handoverIds],
    )) as Array<{ id: string; userId: string }>;
    const members = (await manager.query(
      `SELECT handover_id AS "handoverId", line_kind AS kind, user_id AS "userId"
         FROM mobile_unit_handover_lines
        WHERE tenant_id = $1 AND handover_id = ANY($2::uuid[]) AND user_id IS NOT NULL
        ORDER BY id`,
      [tenantId, handoverIds],
    )) as Array<{ handoverId: string; kind: 'MEMBER_OUT' | 'MEMBER_IN'; userId: string }>;
    const lines = (await manager.query(
      `SELECT l.handover_id AS "handoverId", i.id AS "itemId", i.name AS "itemName",
              l.serialized_asset_id AS "serializedAssetId", a.serial_number AS "serialNumber",
              l.lot_id AS "lotId", lot.lot_number AS "lotNumber", l.condition,
              l.expected_quantity::numeric(20, 2)::text AS quantity,
              l.counted_quantity::numeric(20, 2)::text AS "countedQuantity",
              i.unit_of_measure AS "unitOfMeasure"
         FROM mobile_unit_handover_lines l
         JOIN inventory_items i ON i.tenant_id = $1 AND i.id = l.item_id
         LEFT JOIN serialized_assets a ON a.tenant_id = $1 AND a.id = l.serialized_asset_id
         LEFT JOIN stock_lots lot ON lot.tenant_id = $1 AND lot.id = l.lot_id
        WHERE l.tenant_id = $1 AND l.handover_id = ANY($2::uuid[])
        ORDER BY LOWER(i.name), a.serial_number, lot.lot_number, l.condition`,
      [tenantId, handoverIds],
    )) as Array<MobileUnitHandoverLine & { handoverId: string }>;
    const people = await this.people.findByIds(
      manager,
      tenantId,
      [...leads, ...members].map(({ userId }) => userId),
    );
    const moving = (id: string, kind: 'MEMBER_OUT' | 'MEMBER_IN') =>
      members
        .filter((member) => member.handoverId === id && member.kind === kind)
        .map(({ userId }) => toMobileUnitPerson(people, userId));
    return new Map(
      leads.map(({ id, userId }) => [
        id,
        {
          nextLead: toMobileUnitPerson(people, userId),
          leaving: moving(id, 'MEMBER_OUT'),
          entering: moving(id, 'MEMBER_IN'),
          lines: lines
            .filter(({ handoverId }) => handoverId === id)
            .map(({ handoverId: _, ...line }) => line),
        },
      ]),
    );
  }

  /** Apoyos y ausencias de los que la unidad es origen o destino. */
  async loadAbsences(
    manager: EntityManager,
    tenantId: string,
    unitId: string,
  ): Promise<MobileUnitAbsenceRecord[]> {
    const rows = (await manager.query(
      `SELECT * FROM (
         SELECT a.id, a.kind, a.user_id AS "userId", a.started_at AS "startedAt",
                a.expected_return_on::text AS "expectedReturnOn",
                a.end_requested_at AS "endRequestedAt", a.ended_at AS "endedAt",
                a.end_reason AS "endReason", a.voided_at AS "voidedAt",
                a.void_reason AS "voidReason",
                a.home_location_id AS "homeId", home.name AS "homeName",
                a.host_location_id AS "hostId", host.name AS "hostName",
                ROW_NUMBER() OVER (ORDER BY a.started_at DESC, a.id DESC) AS position
           FROM mobile_unit_absences a
           LEFT JOIN stock_locations home ON home.tenant_id = $1 AND home.id = a.home_location_id
           LEFT JOIN stock_locations host ON host.tenant_id = $1 AND host.id = a.host_location_id
          WHERE a.tenant_id = $1 AND $2 IN (a.home_location_id, a.host_location_id)
       ) recent
        WHERE position <= ${RECENT_ABSENCES} OR ("endedAt" IS NULL AND "voidedAt" IS NULL)
        ORDER BY position`,
      [tenantId, unitId],
    )) as Array<{
      id: string;
      kind: MobileUnitAbsenceKind;
      userId: string;
      startedAt: Date;
      expectedReturnOn: string;
      endRequestedAt: Date | null;
      endedAt: Date | null;
      endReason: string | null;
      voidedAt: Date | null;
      voidReason: string | null;
      homeId: string | null;
      homeName: string | null;
      hostId: string | null;
      hostName: string | null;
    }>;
    const confirmations = await this.loadConfirmations(
      manager,
      tenantId,
      'absence_id',
      rows.map(({ id }) => id),
    );
    const people = await this.people.findByIds(
      manager,
      tenantId,
      rows.map(({ userId }) => userId),
    );
    return rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      person: toMobileUnitPerson(people, row.userId),
      home: row.homeId ? { id: row.homeId, name: row.homeName! } : null,
      host: row.hostId ? { id: row.hostId, name: row.hostName! } : null,
      startedAt: iso(row.startedAt)!,
      expectedReturnOn: row.expectedReturnOn,
      endRequestedAt: iso(row.endRequestedAt),
      endedAt: iso(row.endedAt),
      endReason: row.endReason,
      voidedAt: iso(row.voidedAt),
      voidReason: row.voidReason,
      confirmations: confirmations.get(row.id) ?? [],
    }));
  }

  private async loadConfirmations(
    manager: EntityManager,
    tenantId: string,
    column: 'handover_id' | 'absence_id',
    ids: readonly string[],
  ): Promise<Map<string, MobileUnitConfirmationRecord[]>> {
    const rows = (await manager.query(
      `SELECT c.${column} AS "factId", c.id AS "confirmationId", c.user_id AS "userId", c.subject,
              c.status, c.decided_at AS "decidedAt", difference.note AS "differenceNote",
              resolution.note AS "resolutionNote", closing.note AS "closeNote"
         FROM mobile_unit_confirmations c
         ${CONFIRMATION_NOTES_SQL}
         LEFT JOIN LATERAL (
           SELECT e.note FROM mobile_unit_confirmation_events e
            WHERE e.confirmation_id = c.id AND e.action IN ('CLOSE_WITHOUT', 'VOID')
            ORDER BY e.occurred_at DESC LIMIT 1
         ) closing ON TRUE
        WHERE c.tenant_id = $1 AND c.${column} = ANY($2::uuid[])
        ORDER BY c.created_at, c.id`,
      [tenantId, ids],
    )) as Array<{
      factId: string;
      confirmationId: string;
      userId: string;
      subject: MobileUnitConfirmationSubject;
      status: MobileUnitConfirmationStatus;
      decidedAt: Date | null;
      differenceNote: string | null;
      resolutionNote: string | null;
      closeNote: string | null;
    }>;
    const people = await this.people.findByIds(
      manager,
      tenantId,
      rows.map(({ userId }) => userId),
    );
    const byFact = new Map<string, MobileUnitConfirmationRecord[]>();
    for (const { factId, userId, decidedAt, ...row } of rows) {
      byFact.set(factId, [
        ...(byFact.get(factId) ?? []),
        { ...toMobileUnitPerson(people, userId), ...row, decidedAt: iso(decidedAt) },
      ]);
    }
    return byFact;
  }
}
