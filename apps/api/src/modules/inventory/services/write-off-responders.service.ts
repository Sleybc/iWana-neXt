import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  StockLocationType,
  type MobileUnitAbsenceKind,
  type MobileUnitRespondersPreview,
  type WriteOffResponder,
  type WriteOffResponderRole,
  type WriteOffResponders,
  type WriteOffSide,
} from '@iwana/shared';
import { TenantContext, runInTenantSchema } from '@iwana/db';
import { DataSource, type EntityManager } from 'typeorm';
import { SettingsPriorityTenantReadPort } from '../../tenant/ports/settings-priority-tenant-read.port';
import { UnitPeoplePort, toMobileUnitPerson } from '../ports/unit-people.port';

/** Copia que guarda la baja: identificadores, nunca nombres ni el motivo de una anulación. */
interface StoredResponder {
  userId: string;
  role: WriteOffResponderRole;
  /** Apoyo por el que figura; su motivo de anulación se lee allí. */
  absenceId: string | null;
  supportConfirmed: boolean | null;
  voided: boolean;
  away: MobileUnitAbsenceKind | null;
  startedThatDay: boolean;
  endedThatDay: boolean;
}

export interface StoredResponders {
  side: WriteOffSide | null;
  chosenByUserId: string | null;
  teams: Array<{ side: WriteOffSide | null; people: StoredResponder[] }>;
}

export interface OccurredAt {
  occurredOn?: string | undefined;
  /** HH:mm, en la zona de la empresa. */
  occurredTime?: string | undefined;
  side?: WriteOffSide | undefined;
}

/** Instantes como texto: un `Date` perdería los microsegundos que separan dos equipos. */
interface Period {
  from: string;
  to: string;
}

type VoidReasons = ReadonlyMap<string, string | null>;
type People = Awaited<ReturnType<UnitPeoplePort['findByIds']>>;

/** Quiénes respondían por una unidad móvil en la fecha de una pérdida (ADR-123 D6 y D11). */
@Injectable()
export class WriteOffRespondersService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly people: UnitPeoplePort,
    private readonly tenantSettings: SettingsPriorityTenantReadPort,
  ) {}

  /** Zona de la empresa. Se pide antes de abrir la transacción: usa otra conexión. */
  async loadTimezone(tenantId: string): Promise<string> {
    return (await this.tenantSettings.getSnapshot({ tenantId })).timezone;
  }

  /**
   * Lo que habrá que elegir al solicitar una baja de la unidad y, con `withTeams`, quiénes
   * respondían. Solo lee: si lo perdido estaba allí se comprueba al solicitarla.
   */
  async preview(
    unitId: string,
    { occurredOn, occurredTime }: { occurredOn: string; occurredTime?: string | undefined },
    withTeams: boolean,
  ): Promise<MobileUnitRespondersPreview> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const timezone = await this.loadTimezone(tenantId);

    return runInTenantSchema(this.dataSource, schemaName, async ({ manager }) => {
      if (!(await this.isMobileUnit(manager, tenantId, unitId))) {
        throw new NotFoundException('La unidad móvil no existe.');
      }
      const day = await this.loadDay(manager, timezone, occurredOn, occurredTime);
      const periods = await this.loadPeriods(manager, tenantId, unitId, day, occurredTime);
      const choice = periods.length > 2 ? 'TIME' : periods.length === 2 ? 'SIDE' : 'NONE';
      if (!withTeams) return { choice };
      const teams =
        choice === 'TIME' ? [] : await this.loadTeams(manager, tenantId, unitId, periods, day);
      const { reasons, people } = await this.loadPresentation(manager, tenantId, teams, []);
      return { choice, teams: this.presentTeams(teams, reasons, people) };
    });
  }

  /**
   * Con la unidad ya bloqueada. Devuelve `null` si la ubicación no es una unidad móvil: allí no hay
   * integrantes que guardar y la fecha sigue siendo opcional.
   */
  async resolveWithManager(
    manager: EntityManager,
    tenantId: string,
    timezone: string,
    { occurredOn, occurredTime, side }: OccurredAt,
    lost: {
      locationId: string | null;
      itemId: string | null;
      serializedAssetId: string | null;
      quantity: number;
    },
    actorUserId: string,
  ): Promise<StoredResponders | null> {
    if (occurredTime && !occurredOn) {
      throw new BadRequestException('Indica la fecha de lo ocurrido, no solo la hora.');
    }
    const day = occurredOn ? await this.loadDay(manager, timezone, occurredOn, occurredTime) : null;
    const unitId =
      lost.locationId && (await this.isMobileUnit(manager, tenantId, lost.locationId))
        ? lost.locationId
        : null;
    if (unitId && !day) {
      throw new BadRequestException(
        'Estaba en una unidad móvil. Indica la fecha en que ocurrió la pérdida o el daño.',
      );
    }

    const periods =
      unitId && day ? await this.loadPeriods(manager, tenantId, unitId, day, occurredTime) : [];
    if (periods.length > 2) {
      throw new BadRequestException('Ese día hubo más de un relevo. Indica la hora.');
    }
    if (periods.length === 2 && !side) {
      throw new BadRequestException(
        'Ese día hubo un relevo. Indica la hora, o si ocurrió antes o después del relevo.',
      );
    }
    if (side && periods.length !== 2) {
      throw new BadRequestException(
        'Solo se elige antes o después de un relevo cuando lo hubo ese día y no hay hora.',
      );
    }
    if (!unitId || !day) return null;

    const chosen = side ? periods[side === 'BEFORE' ? 0 : 1]! : day;
    if (!(await this.wasInUnit(manager, tenantId, unitId, chosen, lost))) {
      throw new BadRequestException('Según el Kardex, eso no estaba en la unidad en esa fecha.');
    }
    const teams = await this.loadTeams(manager, tenantId, unitId, periods, day);
    return { side: side ?? null, chosenByUserId: side ? actorUserId : null, teams };
  }

  /** Quiénes respondían al abrir un relevo, y su fecha y hora en la zona de la empresa. */
  async resolveForHandoverWithManager(
    manager: EntityManager,
    tenantId: string,
    timezone: string,
    handoverId: string,
  ): Promise<{ occurredOn: string; occurredTime: string; responders: StoredResponders }> {
    const [opened] = (await manager.query(
      `SELECT location_id AS "unitId", opened_at::text AS at,
              (opened_at AT TIME ZONE $3)::date::text AS "occurredOn",
              to_char(opened_at AT TIME ZONE $3, 'HH24:MI') AS "occurredTime"
         FROM mobile_unit_handovers WHERE tenant_id = $1 AND id = $2`,
      [tenantId, handoverId, timezone],
    )) as [{ unitId: string; at: string; occurredOn: string; occurredTime: string }];
    const { at, occurredOn, occurredTime } = opened;
    const day = await this.loadDay(manager, timezone, occurredOn);
    return {
      occurredOn,
      occurredTime,
      responders: {
        side: null,
        chosenByUserId: null,
        teams: [
          {
            side: null,
            people: await this.loadTeam(
              manager,
              tenantId,
              opened.unitId,
              { from: at, to: at },
              day,
            ),
          },
        ],
      },
    };
  }

  /** Antes o después del relevo, si al solicitar la baja hubo que elegir. */
  async loadSide(
    manager: EntityManager,
    tenantId: string,
    writeOffId: string,
  ): Promise<WriteOffSide | null> {
    const [row] = (await manager.query(
      `SELECT responders ->> 'side' AS side FROM inventory_write_offs
        WHERE tenant_id = $1 AND id = $2`,
      [tenantId, writeOffId],
    )) as Array<{ side: WriteOffSide | null }>;
    return row?.side ?? null;
  }

  /** Con los nombres de hoy y el motivo vigente de cada apoyo anulado. */
  async loadByWriteOff(
    manager: EntityManager,
    tenantId: string,
    writeOffIds: readonly string[],
  ): Promise<Map<string, WriteOffResponders>> {
    const rows = (await manager.query(
      `SELECT id, responders FROM inventory_write_offs
        WHERE tenant_id = $1 AND id = ANY($2::uuid[]) AND responders IS NOT NULL`,
      [tenantId, writeOffIds],
    )) as Array<{ id: string; responders: StoredResponders }>;
    const { reasons, people } = await this.loadPresentation(
      manager,
      tenantId,
      rows.flatMap(({ responders }) => responders.teams),
      rows.flatMap(({ responders: { chosenByUserId } }) =>
        chosenByUserId ? [chosenByUserId] : [],
      ),
    );
    return new Map(
      rows.map(({ id, responders: { side, chosenByUserId, teams } }) => [
        id,
        {
          side,
          chosenBy: chosenByUserId ? toMobileUnitPerson(people, chosenByUserId) : null,
          teams: this.presentTeams(teams, reasons, people),
        },
      ]),
    );
  }

  /** Motivos de anulación y nombres: se leen siempre de su registro, nunca de la copia. */
  private async loadPresentation(
    manager: EntityManager,
    tenantId: string,
    teams: StoredResponders['teams'],
    otherUserIds: readonly string[],
  ): Promise<{ reasons: VoidReasons; people: People }> {
    const stored = teams.flatMap(({ people }) => people);
    const reasons = new Map(
      (
        (await manager.query(
          `SELECT id, void_reason AS reason FROM mobile_unit_absences
            WHERE tenant_id = $1 AND id = ANY($2::uuid[])`,
          [tenantId, stored.flatMap(({ absenceId }) => (absenceId ? [absenceId] : []))],
        )) as Array<{ id: string; reason: string | null }>
      ).map(({ id, reason }) => [id, reason]),
    );
    const people = await this.people.findByIds(manager, tenantId, [
      ...stored.map(({ userId }) => userId),
      ...otherUserIds,
    ]);
    return { reasons, people };
  }

  private presentTeams(
    teams: StoredResponders['teams'],
    reasons: VoidReasons,
    people: People,
  ): WriteOffResponders['teams'] {
    return teams.map((team) => ({
      side: team.side,
      people: team.people.map(
        ({ userId, absenceId, ...person }): WriteOffResponder => ({
          ...toMobileUnitPerson(people, userId),
          ...person,
          voidReason: person.voided && absenceId ? (reasons.get(absenceId) ?? null) : null,
        }),
      ),
    }));
  }

  /**
   * No decide una baja quien figura entre quienes respondían, en cualquiera de los equipos
   * guardados, ni quien abrió o cerró el relevo que la originó (ADR-123 D11).
   */
  async assertCanDecideWithManager(
    manager: EntityManager,
    tenantId: string,
    writeOffId: string,
    userId: string,
  ): Promise<void> {
    const [{ party }] = (await manager.query(
      `SELECT EXISTS (
                SELECT 1 FROM inventory_write_offs w,
                       jsonb_path_query(w.responders, '$.teams[*].people[*].userId') AS person(id)
                 WHERE w.tenant_id = $1 AND w.id = $2 AND person.id #>> '{}' = $3::text)
           OR EXISTS (
                SELECT 1 FROM inventory_write_offs w
                  JOIN mobile_unit_handovers h ON h.tenant_id = $1 AND h.id = w.handover_id
                 WHERE w.tenant_id = $1 AND w.id = $2
                   AND $3::uuid IN (h.opened_by_user_id, h.closed_by_user_id)) AS party`,
      [tenantId, writeOffId, userId],
    )) as [{ party: boolean }];
    if (party) {
      throw new ForbiddenException(
        'Respondías por lo perdido o llevaste el relevo que lo detectó. Debe decidirlo otra persona.',
      );
    }
  }

  /**
   * El día en la zona de la empresa, o el minuto indicado, sin pasar de ahora. Una hora sin segundos
   * vale hasta el final de su minuto: un relevo de las 8:00 ya cuenta a las 8:00.
   */
  private async loadDay(
    manager: EntityManager,
    timezone: string,
    occurredOn: string,
    occurredTime?: string,
  ): Promise<Period & { start: string; end: string }> {
    const [day] = (await manager.query(
      `WITH bounds AS (
         SELECT $1::date::timestamp AT TIME ZONE $2 AS day_start,
                ($1::date + 1)::timestamp AT TIME ZONE $2 AS day_end,
                ($1::date + COALESCE($3::time, '00:00')) AT TIME ZONE $2 AS started,
                clock_timestamp() AS now
       )
       SELECT day_start::text AS start, day_end::text AS "end", started::text AS "from",
              LEAST(now, CASE WHEN $3::time IS NULL THEN day_end
                              ELSE started + interval '1 minute' END)::text AS "to",
              started > now AS future
         FROM bounds`,
      [occurredOn, timezone, occurredTime ?? null],
    )) as [Period & { start: string; end: string; future: boolean }];
    if (day.future) {
      throw new BadRequestException('La fecha y la hora no pueden ser futuras.');
    }
    return day;
  }

  private async isMobileUnit(
    manager: EntityManager,
    tenantId: string,
    locationId: string,
  ): Promise<boolean> {
    const rows = (await manager.query(
      `SELECT id FROM stock_locations WHERE tenant_id = $1 AND id = $2
          AND type IN ('${StockLocationType.MOBILE_TECHNICIAN}', '${StockLocationType.MOBILE_CREW}')`,
      [tenantId, locationId],
    )) as Array<{ id: string }>;
    return rows.length > 0;
  }

  /** Con hora, solo ese instante; sin ella, cada equipo del día. */
  private async loadPeriods(
    manager: EntityManager,
    tenantId: string,
    unitId: string,
    day: Period,
    occurredTime: string | undefined,
  ): Promise<Period[]> {
    return occurredTime
      ? [{ from: day.to, to: day.to }]
      : this.loadTeamPeriods(manager, tenantId, unitId, day);
  }

  private async loadTeams(
    manager: EntityManager,
    tenantId: string,
    unitId: string,
    periods: readonly Period[],
    day: { start: string; end: string },
  ): Promise<StoredResponders['teams']> {
    const teams: StoredResponders['teams'] = [];
    for (const [index, period] of periods.entries()) {
      teams.push({
        side: periods.length === 2 ? (index === 0 ? 'BEFORE' : 'AFTER') : null,
        people: await this.loadTeam(manager, tenantId, unitId, period, day),
      });
    }
    return teams;
  }

  /**
   * Tramos del día con un mismo equipo. Los que no tienen a nadie no cuentan: el día en que se creó
   * la unidad solo tiene un equipo.
   */
  private async loadTeamPeriods(
    manager: EntityManager,
    tenantId: string,
    unitId: string,
    { from, to }: Period,
  ): Promise<Period[]> {
    const periods = (await manager.query(
      `WITH member AS (
         SELECT started_at, ended_at FROM mobile_unit_members
          WHERE tenant_id = $1 AND location_id = $2
       ), edge AS (
         SELECT $3::timestamptz AS at
         UNION SELECT started_at FROM member WHERE started_at > $3 AND started_at < $4
         UNION SELECT ended_at FROM member WHERE ended_at > $3 AND ended_at < $4
       ), period AS (
         SELECT at AS starts, LEAD(at, 1, $4::timestamptz) OVER (ORDER BY at) AS ends FROM edge
       )
       SELECT starts::text AS "from", ends::text AS "to" FROM period p
        WHERE EXISTS (SELECT 1 FROM member m
                       WHERE m.started_at < p.ends AND (m.ended_at IS NULL OR m.ended_at > p.starts))
        ORDER BY starts`,
      [tenantId, unitId, from, to],
    )) as Period[];
    return periods.length > 0 ? periods : [{ from, to }];
  }

  /** Integrantes del tramo y quienes apoyaban en él; en un tramo de un instante, los de justo antes. */
  private async loadTeam(
    manager: EntityManager,
    tenantId: string,
    unitId: string,
    { from, to }: Period,
    { start, end }: { start: string; end: string },
  ): Promise<StoredResponder[]> {
    return (await manager.query(
      `SELECT person."userId", person.role, person."absenceId", person."supportConfirmed",
              person.voided, person.away,
              COALESCE(person.absence_start >= $5 AND person.absence_start < $6, FALSE)
                AS "startedThatDay",
              COALESCE(person.absence_end >= $5 AND person.absence_end < $6, FALSE) AS "endedThatDay"
         FROM (
           SELECT m.user_id AS "userId", m.role::text AS role, m.started_at, NULL::uuid AS "absenceId",
                  NULL::boolean AS "supportConfirmed", FALSE AS voided, away.kind AS away,
                  away.started_at AS absence_start, away.ended_at AS absence_end
             FROM mobile_unit_members m
             LEFT JOIN LATERAL (
               SELECT a.kind, a.started_at, a.ended_at FROM mobile_unit_absences a
                WHERE a.tenant_id = $1 AND a.home_location_id = $2 AND a.user_id = m.user_id
                  AND a.voided_at IS NULL AND a.started_at < $4
                  AND (a.ended_at IS NULL OR a.ended_at > $3)
                ORDER BY a.started_at DESC LIMIT 1
             ) away ON TRUE
            WHERE m.tenant_id = $1 AND m.location_id = $2 AND m.started_at < $4
              AND (m.ended_at IS NULL OR m.ended_at > $3 OR ($3 = $4 AND m.ended_at = $4))
           UNION ALL
           SELECT a.user_id, 'SUPPORT', a.started_at, a.id,
                  EXISTS (SELECT 1 FROM mobile_unit_confirmations c
                           WHERE c.tenant_id = $1 AND c.absence_id = a.id AND c.user_id = a.user_id
                             AND c.subject = 'SUPPORT_START' AND c.status = 'CONFIRMED'
                             AND c.decided_at < $4),
                  a.voided_at IS NOT NULL, NULL, a.started_at, COALESCE(a.ended_at, a.voided_at)
             FROM mobile_unit_absences a
            WHERE a.tenant_id = $1 AND a.host_location_id = $2 AND a.started_at < $4
              AND (COALESCE(a.ended_at, a.voided_at) IS NULL
                OR COALESCE(a.ended_at, a.voided_at) > $3)
         ) person
        ORDER BY array_position(ARRAY['LEAD', 'ASSISTANT', 'SUPPORT'], person.role),
                 person.started_at, person."userId"`,
      [tenantId, unitId, from, to, start, end],
    )) as StoredResponder[];
  }

  /**
   * Si lo perdido figuraba en la unidad en algún momento del tramo: el equipo, desde su última
   * entrada; el material, con el saldo de hoy menos lo que se movió después.
   */
  private async wasInUnit(
    manager: EntityManager,
    tenantId: string,
    unitId: string,
    { from, to }: Period,
    lost: { itemId: string | null; serializedAssetId: string | null; quantity: number },
  ): Promise<boolean> {
    if (lost.serializedAssetId) {
      const [asset] = (await manager.query(
        `SELECT COALESCE((
                  SELECT MAX(m.created_at) FROM stock_movements m
                   WHERE m.tenant_id = $1
                     AND (EXISTS (SELECT 1 FROM stock_movement_lines l
                                   WHERE l.tenant_id = $1 AND l.movement_id = m.id
                                     AND l.serialized_asset_id = a.id)
                       OR EXISTS (SELECT 1 FROM asset_lifecycle_events e
                                   WHERE e.tenant_id = $1 AND e.stock_movement_id = m.id
                                     AND e.serialized_asset_id = a.id))
                     AND (SELECT SUM(l.quantity) FROM stock_movement_lines l
                           WHERE l.tenant_id = $1 AND l.movement_id = m.id AND l.location_id = $3
                             AND l.item_id = a.inventory_item_id
                             AND (l.serialized_asset_id IS NULL OR l.serialized_asset_id = a.id)) > 0
                ), a.created_at) < $4::timestamptz AS held
           FROM serialized_assets a WHERE a.tenant_id = $1 AND a.id = $2`,
        [tenantId, lost.serializedAssetId, unitId, to],
      )) as Array<{ held: boolean }>;
      return asset?.held === true;
    }
    // atajo: `created_at` es el inicio de la transacción del movimiento, no la hora de su bloqueo;
    // guardar esa hora si algún día importan los segundos.
    const [stock] = (await manager.query(
      `WITH moved AS (
         SELECT m.created_at AS at, SUM(l.quantity) AS quantity
           FROM stock_movement_lines l
           JOIN stock_movements m ON m.tenant_id = $1 AND m.id = l.movement_id
          WHERE l.tenant_id = $1 AND l.location_id = $2 AND l.item_id = $3
            AND m.created_at >= $4::timestamptz
          GROUP BY m.created_at
       ), today AS (
         SELECT COALESCE(SUM(quantity_on_hand), 0) AS quantity FROM stock_balances
          WHERE tenant_id = $1 AND location_id = $2 AND item_id = $3
       ), held AS (
         SELECT today.quantity - COALESCE((SELECT SUM(quantity) FROM moved), 0) AS quantity FROM today
         UNION ALL
         SELECT today.quantity - COALESCE((SELECT SUM(later.quantity) FROM moved later
                                            WHERE later.at > moved.at), 0)
           FROM today, moved WHERE moved.at < $5::timestamptz
       )
       SELECT MAX(quantity) >= $6::numeric AS held FROM held`,
      [tenantId, unitId, lost.itemId, from, to, lost.quantity],
    )) as [{ held: boolean }];
    return stock.held;
  }
}
