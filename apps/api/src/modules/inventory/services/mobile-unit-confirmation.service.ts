import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  StockLocationStatus,
  StockLocationType,
  StockMovementOrigin,
  type MobileUnitConfirmationAction,
  type MobileUnitConfirmationStatus,
  type MobileUnitConfirmationSubject,
  type MobileUnitDelivery,
  type MobileUnitEntryLine,
} from '@iwana/shared';
import type { EntityManager } from 'typeorm';
import { UnitPeoplePort, toMobileUnitPerson } from '../ports/unit-people.port';
import { lockMobileUnitsWithManager } from './movement-locks.util';
import { SERIAL_TRACKING } from './stock-overview.service';

/** Qué pasa cuando un movimiento suma en una unidad móvil (ADR-123 D3). */
export type UnitEntryRule =
  /** Pide confirmación a cada persona de la unidad. */
  | 'CONFIRM'
  /** Se muestra como «sin entrega confirmada». */
  | 'SHOW'
  /** Pide confirmación solo si las personas de la unidad ya no son las mismas. */
  | 'IF_TEAM_CHANGED'
  /** No puede sumar en una unidad. */
  | 'REJECT';

/** Exhaustivo a propósito: un origen nuevo sin clasificar no compila. */
export const UNIT_ENTRY_RULES: Record<StockMovementOrigin, UnitEntryRule> = {
  [StockMovementOrigin.TRANSFER]: 'CONFIRM',
  [StockMovementOrigin.PURCHASE_RECEIPT]: 'CONFIRM',
  [StockMovementOrigin.COUNTER_PURCHASE]: 'CONFIRM',
  [StockMovementOrigin.EXECUTION_ORDER]: 'SHOW',
  [StockMovementOrigin.ADJUSTMENT]: 'SHOW',
  // Cambia la condición de lo que ya está en la unidad: su suma es cero y no llega a mostrarse.
  [StockMovementOrigin.REFURBISH]: 'SHOW',
  [StockMovementOrigin.EXECUTION_ORDER_REVERSAL]: 'IF_TEAM_CHANGED',
  [StockMovementOrigin.RETURN]: 'REJECT',
  [StockMovementOrigin.SALE]: 'REJECT',
  [StockMovementOrigin.INTERNAL_CONSUMPTION]: 'REJECT',
  [StockMovementOrigin.WRITE_OFF]: 'REJECT',
};

const SHOWN_ORIGINS = Object.values(StockMovementOrigin).filter(
  (origin) => UNIT_ENTRY_RULES[origin] === 'SHOW',
);

/** El trabajo de campo no se detiene por el estado de la unidad: tiene sus propias reglas. */
const WORK_ORDER_ORIGINS: readonly StockMovementOrigin[] = [
  StockMovementOrigin.EXECUTION_ORDER,
  StockMovementOrigin.EXECUTION_ORDER_REVERSAL,
];

/** Las que faltan se muestran siempre; de las demás, las más recientes. */
const RECENT_LIMIT = 50;

export const RETURN_TO_UNIT_MESSAGE =
  'Una devolución va a bodega. Para llevar el material a una unidad, trasládalo desde allí.';

/** Última diferencia de `c` y la respuesta que recibió, si ya la tiene. */
export const CONFIRMATION_NOTES_SQL = `
  LEFT JOIN LATERAL (
    SELECT e.note, e.occurred_at FROM mobile_unit_confirmation_events e
     WHERE e.confirmation_id = c.id AND e.action = 'DIFFERENCE'
     ORDER BY e.occurred_at DESC LIMIT 1
  ) difference ON TRUE
  LEFT JOIN LATERAL (
    SELECT e.note FROM mobile_unit_confirmation_events e
     WHERE e.confirmation_id = c.id AND e.action = 'RESOLVE'
       AND e.occurred_at > difference.occurred_at
     ORDER BY e.occurred_at DESC LIMIT 1
  ) resolution ON TRUE`;

interface UnitState {
  id: string;
  status: StockLocationStatus;
  leadId: string | null;
  handoverOpen: boolean;
}

/** Unidades que toca un movimiento y, de ellas, las que reciben. */
export interface TouchedUnits {
  all: string[];
  receiving: string[];
}

/** El hecho al que pertenece una confirmación: una entrega, un relevo o un apoyo de una unidad. */
export interface ConfirmationFact {
  locationId: string;
  movementId: string | null;
  handoverId: string | null;
  absenceId: string | null;
}

export interface LockedConfirmation extends ConfirmationFact {
  id: string;
  userId: string;
  subject: MobileUnitConfirmationSubject;
  status: MobileUnitConfirmationStatus;
}

interface ConfirmationDecision {
  status: MobileUnitConfirmationStatus;
  action: MobileUnitConfirmationAction;
  note?: string | null;
  actorUserId: string;
  sessionJti: string | null;
}

export interface UnitEntry {
  movementId: string;
  locationId: string;
}

const entryKey = ({ movementId, locationId }: UnitEntry): string => `${movementId}:${locationId}`;

/**
 * Lo que un movimiento exige a la unidad móvil que toca y las confirmaciones que abre
 * (ADR-123 D3). No abre transacciones: trabaja siempre dentro de la de quien llama.
 */
@Injectable()
export class MobileUnitConfirmationService {
  constructor(private readonly people: UnitPeoplePort) {}

  /** Antes de escribir el movimiento. Las unidades ya vienen bloqueadas; aquí se asegura. */
  async assertMovementWithManager(
    manager: EntityManager,
    tenantId: string,
    origin: StockMovementOrigin,
    lines: ReadonlyArray<{ locationId: string; quantity: number }>,
  ): Promise<TouchedUnits> {
    await lockMobileUnitsWithManager(
      manager,
      tenantId,
      lines.map((line) => line.locationId),
    );
    // La baja de un equipo en tránsito cita su última ubicación sin mover nada de ella.
    const locationIds = [
      ...new Set(lines.filter(({ quantity }) => quantity !== 0).map((line) => line.locationId)),
    ];
    if (locationIds.length === 0) return { all: [], receiving: [] };
    const units = (await manager.query(
      `SELECT l.id, l.status, l.responsible_ref_id AS "leadId",
              EXISTS (SELECT 1 FROM mobile_unit_handovers h
                       WHERE h.tenant_id = $1 AND h.location_id = l.id AND h.status = 'OPEN')
                AS "handoverOpen"
         FROM stock_locations l
        WHERE l.tenant_id = $1 AND l.id = ANY($2::uuid[])
          AND l.type IN ('${StockLocationType.MOBILE_TECHNICIAN}', '${StockLocationType.MOBILE_CREW}')`,
      [tenantId, locationIds],
    )) as UnitState[];
    const receiving = units.filter(
      ({ id }) =>
        lines.reduce((net, line) => net + (line.locationId === id ? line.quantity : 0), 0) > 0,
    );

    if (receiving.length > 0 && UNIT_ENTRY_RULES[origin] === 'REJECT') {
      throw new BadRequestException(RETURN_TO_UNIT_MESSAGE);
    }
    if (!WORK_ORDER_ORIGINS.includes(origin)) {
      this.assertNoOpenHandover(units);
      if (receiving.some(({ status }) => status !== StockLocationStatus.ACTIVE)) {
        throw new ConflictException('La unidad móvil está cerrada y no puede recibir material.');
      }
    }
    if (UNIT_ENTRY_RULES[origin] === 'CONFIRM' && receiving.length > 0) {
      const leadIds = receiving.flatMap(({ leadId }) => (leadId ? [leadId] : []));
      const people = await this.people.findByIds(manager, tenantId, leadIds);
      if (receiving.some(({ leadId }) => !leadId || !people.get(leadId)?.active)) {
        throw new ConflictException(
          'La persona responsable de la unidad está inactiva. Cambia el responsable antes de entregar.',
        );
      }
    }
    return { all: units.map(({ id }) => id), receiving: receiving.map(({ id }) => id) };
  }

  /** Mientras se cuenta lo que hay, nada entra, sale ni se da de baja. */
  async assertNoOpenHandoverWithManager(
    manager: EntityManager,
    tenantId: string,
    locationId: string,
  ): Promise<void> {
    const open = (await manager.query(
      `SELECT TRUE AS "handoverOpen" FROM mobile_unit_handovers
        WHERE tenant_id = $1 AND location_id = $2 AND status = 'OPEN'`,
      [tenantId, locationId],
    )) as Array<Pick<UnitState, 'handoverOpen'>>;
    this.assertNoOpenHandover(open);
  }

  private assertNoOpenHandover(units: ReadonlyArray<Pick<UnitState, 'handoverOpen'>>): void {
    if (units.some(({ handoverOpen }) => handoverOpen)) {
      throw new ConflictException(
        'La unidad móvil tiene un relevo abierto. Ciérralo o descártalo antes de mover su material.',
      );
    }
  }

  /** Al terminar un movimiento nuevo, en su misma transacción. */
  async applyMovementWithManager(
    manager: EntityManager,
    tenantId: string,
    movement: { id: string; origin: StockMovementOrigin; originRefId?: string | null },
    units: TouchedUnits,
  ): Promise<void> {
    if (units.all.length === 0) return;
    // El vehículo que salió deja de ser el de la unidad.
    await manager.query(
      `UPDATE stock_locations l SET vehicle_asset_id = NULL, updated_at = now()
        WHERE l.tenant_id = $1 AND l.id = ANY($2::uuid[]) AND l.vehicle_asset_id IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM serialized_assets a
                           WHERE a.tenant_id = $1 AND a.id = l.vehicle_asset_id
                             AND a.current_location_id = l.id)`,
      [tenantId, units.all],
    );

    const rule = UNIT_ENTRY_RULES[movement.origin];
    for (const unitId of units.receiving) {
      if (
        rule === 'CONFIRM' ||
        (rule === 'IF_TEAM_CHANGED' &&
          (await this.teamChangedSince(manager, tenantId, unitId, movement.originRefId!)))
      ) {
        await this.openDelivery(manager, tenantId, movement.id, unitId);
      }
    }
  }

  /** Una por integrante y por quien apoya; quien está fuera la confirma al volver. */
  private async openDelivery(
    manager: EntityManager,
    tenantId: string,
    movementId: string,
    unitId: string,
  ): Promise<void> {
    await manager.query(
      `INSERT INTO mobile_unit_confirmations
         (tenant_id, location_id, user_id, subject, movement_id, status)
       SELECT $1, $2, person.user_id, 'DELIVERY', $3, person.status
         FROM (
           SELECT m.user_id,
                  CASE WHEN EXISTS (
                    SELECT 1 FROM mobile_unit_absences a
                     WHERE a.tenant_id = $1 AND a.user_id = m.user_id AND a.home_location_id = $2
                       AND a.ended_at IS NULL AND a.voided_at IS NULL
                  ) THEN 'ON_RETURN' ELSE 'PENDING' END AS status
             FROM mobile_unit_members m
            WHERE m.tenant_id = $1 AND m.location_id = $2 AND m.ended_at IS NULL
           UNION ALL
           SELECT a.user_id, 'PENDING'
             FROM mobile_unit_absences a
            WHERE a.tenant_id = $1 AND a.host_location_id = $2
              AND a.ended_at IS NULL AND a.voided_at IS NULL
         ) person`,
      [tenantId, unitId, movementId],
    );
  }

  /**
   * Quién puede devolver un consumo a la unidad (ADR-123 D5): el responsable de hoy, el que lo era
   * al consumir o, si la unidad aún no tenía vigencias, quien consumió. El motivo de rechazo no
   * distingue los casos.
   */
  async hadCustodyWithManager(
    manager: EntityManager,
    tenantId: string,
    unit: { id: string; responsibleRefId: string | null },
    consumption: { id: string; actorUserId: string | null },
    personId: string,
  ): Promise<boolean> {
    if (unit.responsibleRefId === personId) return true;
    const [held] = (await manager.query(
      `SELECT COALESCE(BOOL_OR(m.role = 'LEAD' AND m.user_id::text = $4
                AND m.started_at <= movement.created_at
                AND (m.ended_at IS NULL OR m.ended_at > movement.created_at)), FALSE) AS "wasLead",
              COALESCE(MIN(m.started_at) > MIN(movement.created_at), FALSE) AS "beforeFirst"
         FROM stock_movements movement
         JOIN mobile_unit_members m ON m.tenant_id = $1 AND m.location_id = $2
        WHERE movement.tenant_id = $1 AND movement.id = $3`,
      [tenantId, unit.id, consumption.id, personId],
    )) as [{ wasLead: boolean; beforeFirst: boolean }];
    return held.wasLead || (held.beforeFirst && consumption.actorUserId === personId);
  }

  /** Compara quiénes estaban al consumir (integrantes y apoyos) con quienes están hoy. */
  private async teamChangedSince(
    manager: EntityManager,
    tenantId: string,
    unitId: string,
    originalMovementId: string,
  ): Promise<boolean> {
    // atajo: `created_at` es el inicio de la transacción del consumo; si un relevo cerró mientras
    // esperaba, se compara con el equipo anterior. Guardar la hora del bloqueo si llega a importar.
    const [result] = (await manager.query(
      `WITH consumed AS (
         -- Un consumo anterior a la primera vigencia se compara con esa primera.
         SELECT GREATEST(movement.created_at, (SELECT MIN(started_at) FROM mobile_unit_members
                                                WHERE tenant_id = $1 AND location_id = $2)) AS at
           FROM stock_movements movement WHERE movement.tenant_id = $1 AND movement.id = $3
       ), present AS (
         SELECT user_id, started_at, ended_at FROM mobile_unit_members
          WHERE tenant_id = $1 AND location_id = $2
         UNION ALL
         SELECT user_id, started_at, ended_at FROM mobile_unit_absences
          WHERE tenant_id = $1 AND host_location_id = $2 AND voided_at IS NULL
       ), before AS (
         SELECT DISTINCT user_id FROM present, consumed
          WHERE started_at <= consumed.at AND (ended_at IS NULL OR ended_at > consumed.at)
       ), today AS (
         SELECT DISTINCT user_id FROM present WHERE ended_at IS NULL
       )
       SELECT EXISTS (SELECT 1 FROM before FULL JOIN today USING (user_id)
                       WHERE before.user_id IS NULL OR today.user_id IS NULL) AS changed`,
      [tenantId, unitId, originalMovementId],
    )) as [{ changed: boolean }];
    return result.changed;
  }

  /** Deja la decisión y su evento; quien llama ya tiene bloqueada la confirmación. */
  async recordDecisionWithManager(
    manager: EntityManager,
    tenantId: string,
    confirmationIds: readonly string[],
    decision: ConfirmationDecision,
  ): Promise<void> {
    await manager.query(
      `UPDATE mobile_unit_confirmations
          SET status = $3::varchar,
              decided_at = CASE WHEN $3::varchar IN ('PENDING', 'ON_RETURN') THEN NULL
                                ELSE clock_timestamp() END
        WHERE tenant_id = $1 AND id = ANY($2::uuid[])`,
      [tenantId, confirmationIds, decision.status],
    );
    await manager.query(
      `INSERT INTO mobile_unit_confirmation_events
         (tenant_id, confirmation_id, actor_user_id, action, note, session_jti)
       SELECT $1, confirmation.id, $3, $4, $5, $6
         FROM unnest($2::uuid[]) AS confirmation(id)`,
      [
        tenantId,
        confirmationIds,
        decision.actorUserId,
        decision.action,
        decision.note ?? null,
        decision.sessionJti,
      ],
    );
  }

  /** Deja la misma decisión en las confirmaciones que estén en `from` y cumplan el filtro. */
  async decideWhereWithManager(
    manager: EntityManager,
    tenantId: string,
    filter: {
      from: readonly MobileUnitConfirmationStatus[];
      unitId?: string;
      userIds?: readonly string[];
      subjects?: readonly MobileUnitConfirmationSubject[];
      handoverId?: string;
      absenceId?: string;
    },
    decision: ConfirmationDecision,
  ): Promise<number> {
    const rows = (await manager.query(
      `SELECT id FROM mobile_unit_confirmations
        WHERE tenant_id = $1 AND status = ANY($2::text[])
          AND ($3::uuid IS NULL OR location_id = $3)
          AND ($4::uuid[] IS NULL OR user_id = ANY($4))
          AND ($5::text[] IS NULL OR subject = ANY($5))
          AND ($6::uuid IS NULL OR handover_id = $6)
          AND ($7::uuid IS NULL OR absence_id = $7)
        ORDER BY id FOR UPDATE`,
      [
        tenantId,
        filter.from,
        filter.unitId ?? null,
        filter.userIds ?? null,
        filter.subjects ?? null,
        filter.handoverId ?? null,
        filter.absenceId ?? null,
      ],
    )) as Array<{ id: string }>;
    if (rows.length > 0) {
      await this.recordDecisionWithManager(
        manager,
        tenantId,
        rows.map(({ id }) => id),
        decision,
      );
    }
    return rows.length;
  }

  /**
   * Bloquea la confirmación y, antes, las unidades de su hecho. Con `userId`, solo si es suya: lo
   * ajeno y lo inexistente responden el mismo 404. Decidir la propia entrega no toca la unidad.
   */
  async lockConfirmationWithManager(
    manager: EntityManager,
    tenantId: string,
    id: string,
    userId: string | null = null,
  ): Promise<LockedConfirmation> {
    const find = async (tail: string) =>
      (
        (await manager.query(
          `SELECT c.id, c.user_id AS "userId", c.subject, c.status, c.location_id AS "locationId",
                  c.movement_id AS "movementId", c.handover_id AS "handoverId",
                  c.absence_id AS "absenceId",
                  (SELECT a.home_location_id FROM mobile_unit_absences a
                    WHERE a.tenant_id = $1 AND a.id = c.absence_id) AS "homeId"
             FROM mobile_unit_confirmations c
            WHERE c.tenant_id = $1 AND c.id = $2 AND ($3::uuid IS NULL OR c.user_id = $3) ${tail}`,
          [tenantId, id, userId],
        )) as Array<LockedConfirmation & { homeId: string | null }>
      )[0];
    const found = await find('');
    if (!found) throw new NotFoundException('No encontramos esa confirmación.');
    if (!userId || found.subject !== 'DELIVERY') {
      await lockMobileUnitsWithManager(manager, tenantId, [found.locationId, found.homeId]);
    }
    return (await find('FOR UPDATE OF c'))!;
  }

  /**
   * Nadie es juez y parte (ADR-123 D11): es parte a quien se le pidió confirmar ese hecho y quien
   * hoy integra o apoya esa unidad.
   */
  async assertNotPartyWithManager(
    manager: EntityManager,
    tenantId: string,
    fact: ConfirmationFact,
    userId: string,
    message = 'Haces parte de este hecho. Debe decidirlo otra persona que gestione unidades.',
  ): Promise<void> {
    const [{ party }] = (await manager.query(
      `SELECT EXISTS (SELECT 1 FROM mobile_unit_confirmations
                       WHERE tenant_id = $1 AND user_id = $2 AND location_id = $3
                         AND (movement_id = $4 OR handover_id = $5 OR absence_id = $6))
           OR EXISTS (SELECT 1 FROM mobile_unit_members
                       WHERE tenant_id = $1 AND user_id = $2 AND location_id = $3
                         AND ended_at IS NULL)
           OR EXISTS (SELECT 1 FROM mobile_unit_absences
                       WHERE tenant_id = $1 AND user_id = $2 AND host_location_id = $3
                         AND ended_at IS NULL AND voided_at IS NULL) AS party`,
      [tenantId, userId, fact.locationId, fact.movementId, fact.handoverId, fact.absenceId],
    )) as [{ party: boolean }];
    if (party) {
      throw new ForbiddenException(message);
    }
  }

  /** Entregas de una unidad con el estado de cada persona, para quien la gestiona. */
  async loadDeliveries(
    manager: EntityManager,
    tenantId: string,
    unitId: string,
  ): Promise<MobileUnitDelivery[]> {
    const rows = (await manager.query(
      `WITH delivery AS (
         SELECT m.id, m.movement_number, m.created_at,
                BOOL_OR(c.status IN ('PENDING', 'ON_RETURN', 'DIFFERENCE')) AS open,
                ROW_NUMBER() OVER (ORDER BY m.created_at DESC, m.id DESC) AS position
           FROM mobile_unit_confirmations c
           JOIN stock_movements m ON m.tenant_id = $1 AND m.id = c.movement_id
          WHERE c.tenant_id = $1 AND c.location_id = $2 AND c.subject = 'DELIVERY'
          GROUP BY m.id, m.movement_number, m.created_at
       )
       SELECT d.id AS "movementId", d.movement_number AS "movementNumber",
              d.created_at AS "deliveredAt", c.id AS "confirmationId", c.user_id AS "userId",
              c.status, c.decided_at AS "decidedAt", difference.note AS "differenceNote",
              resolution.note AS "resolutionNote"
         FROM delivery d
         JOIN mobile_unit_confirmations c ON c.tenant_id = $1 AND c.movement_id = d.id
          AND c.location_id = $2
         ${CONFIRMATION_NOTES_SQL}
        WHERE d.open OR d.position <= ${RECENT_LIMIT}
        ORDER BY d.position, c.created_at, c.id`,
      [tenantId, unitId],
    )) as Array<{
      movementId: string;
      movementNumber: string;
      deliveredAt: Date;
      confirmationId: string;
      userId: string;
      status: MobileUnitConfirmationStatus;
      decidedAt: Date | null;
      differenceNote: string | null;
      resolutionNote: string | null;
    }>;
    const people = await this.people.findByIds(
      manager,
      tenantId,
      rows.map(({ userId }) => userId),
    );
    const lines = await this.loadEntryLines(
      manager,
      tenantId,
      rows.map(({ movementId }) => ({ movementId, locationId: unitId })),
    );

    const deliveries = new Map<string, MobileUnitDelivery>();
    for (const row of rows) {
      const { movementId, movementNumber, deliveredAt } = row;
      const delivery = deliveries.get(movementId) ?? {
        movementId,
        movementNumber,
        deliveredAt: deliveredAt.toISOString(),
        lines: lines({ movementId, locationId: unitId }),
        confirmations: [],
      };
      delivery.confirmations.push({
        ...toMobileUnitPerson(people, row.userId),
        confirmationId: row.confirmationId,
        status: row.status,
        decidedAt: row.decidedAt?.toISOString() ?? null,
        differenceNote: row.differenceNote,
        resolutionNote: row.resolutionNote,
      });
      deliveries.set(movementId, delivery);
    }
    return [...deliveries.values()];
  }

  /** Movimientos que sumaron en la unidad sin pedir confirmación, el más reciente primero. */
  async loadEntriesWithoutDelivery(
    manager: EntityManager,
    tenantId: string,
    unitId: string,
    since: Date,
  ): Promise<Array<{ movementId: string; enteredAt: Date }>> {
    return (await manager.query(
      `SELECT m.id AS "movementId", m.created_at AS "enteredAt"
         FROM stock_movements m
        WHERE m.tenant_id = $1 AND m.created_at >= $3 AND m.origin = ANY($4)
          AND m.reversed_by_movement_id IS NULL
          AND EXISTS (SELECT 1 FROM stock_movement_lines l
                       WHERE l.tenant_id = $1 AND l.movement_id = m.id AND l.location_id = $2
                       GROUP BY l.item_id HAVING SUM(l.quantity) > 0)
        ORDER BY m.created_at DESC, m.id DESC LIMIT ${RECENT_LIMIT}`,
      [tenantId, unitId, since, SHOWN_ORIGINS],
    )) as Array<{ movementId: string; enteredAt: Date }>;
  }

  /** Lo que sumó cada movimiento en su unidad: por equipo con serial o por producto. */
  async loadEntryLines(
    manager: EntityManager,
    tenantId: string,
    entries: readonly UnitEntry[],
  ): Promise<(entry: UnitEntry) => MobileUnitEntryLine[]> {
    const unique = [...new Map(entries.map((entry) => [entryKey(entry), entry])).values()];
    // Un traslado pedido por serial no guarda el equipo en su línea: lo dice su historial.
    const rows = (await manager.query(
      `SELECT l.movement_id AS "movementId", l.location_id AS "locationId", i.id AS "itemId",
              i.name AS "itemName", serial.number AS "serialNumber",
              SUM(l.quantity)::numeric(20, 2)::text AS quantity,
              i.unit_of_measure AS "unitOfMeasure"
         FROM unnest($2::uuid[], $3::uuid[]) AS entry(movement_id, location_id)
         JOIN stock_movement_lines l ON l.tenant_id = $1 AND l.movement_id = entry.movement_id
          AND l.location_id = entry.location_id
         JOIN inventory_items i ON i.tenant_id = $1 AND i.id = l.item_id
         LEFT JOIN LATERAL (
           SELECT a.serial_number AS number FROM serialized_assets a
            WHERE a.tenant_id = $1 AND i.tracking_mode IN (${SERIAL_TRACKING})
              AND a.id = COALESCE(l.serialized_asset_id, (
                SELECT e.serialized_asset_id FROM asset_lifecycle_events e
                 WHERE e.tenant_id = $1 AND e.stock_movement_id = l.movement_id LIMIT 1))
         ) serial ON TRUE
        GROUP BY l.movement_id, l.location_id, i.id, i.name, serial.number, i.unit_of_measure
       HAVING SUM(l.quantity) > 0
        ORDER BY LOWER(i.name), serial.number`,
      [
        tenantId,
        unique.map(({ movementId }) => movementId),
        unique.map(({ locationId }) => locationId),
      ],
    )) as Array<UnitEntry & MobileUnitEntryLine>;
    const byEntry = new Map<string, MobileUnitEntryLine[]>();
    for (const { movementId, locationId, ...line } of rows) {
      const key = entryKey({ movementId, locationId });
      byEntry.set(key, [...(byEntry.get(key) ?? []), line]);
    }
    return (entry) => byEntry.get(entryKey(entry)) ?? [];
  }
}
