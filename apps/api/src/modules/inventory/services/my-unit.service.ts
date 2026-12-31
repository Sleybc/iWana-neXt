import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  AuditAction,
  ConfirmMyUnitSchema,
  ReportMyUnitDifferenceSchema,
  type ConfirmMyUnitInput,
  type MobileUnitConfirmationStatus,
  type MobileUnitConfirmationSubject,
  type MobileUnitContentLine,
  type MyUnit,
  type MyUnitConfirmation,
  type MyUnitPlace,
  type ReportMyUnitDifferenceInput,
} from '@iwana/shared';
import { TenantContext, runInTenantSchema } from '@iwana/db';
import { DataSource, type EntityManager } from 'typeorm';
import { AuditService } from '../../audit/audit.service';
import { UnitPeoplePort, toMobileUnitPerson } from '../ports/unit-people.port';
import {
  MobileUnitAbsenceService,
  SUPPORT_CONTENTS_COLUMN,
  type ConfirmedContents,
} from './mobile-unit-absence.service';
import {
  CONFIRMATION_NOTES_SQL,
  MobileUnitConfirmationService,
  type LockedConfirmation,
} from './mobile-unit-confirmation.service';
import { MobileUnitHandoverService } from './mobile-unit-handover.service';
import {
  MobileUnitRecordService,
  contentsVersion,
  toEntryLines,
  type HandoverChanges,
} from './mobile-unit-record.service';
import { MobileUnitService, type MobileUnitActor } from './mobile-unit.service';
import { WriteOffRespondersService } from './write-off-responders.service';

const RECENT_LIMIT = 50;

/** Por qué no se puede decidir ahora; lo que no está aquí ya se cerró. */
const BLOCKED: Partial<Record<MobileUnitConfirmationStatus, string>> = {
  ON_RETURN: 'Estás fuera de la unidad. Confirma al volver.',
  CONFIRMED: 'Ya lo confirmaste.',
  DIFFERENCE: 'Ya reportaste una diferencia. Espera la respuesta de Compras y almacén.',
};

/** Lo que quedó según el conteo: es lo que se confirma en un relevo. */
const countedLines = ({ lines }: HandoverChanges) =>
  lines.map((line) => ({ ...line, quantity: line.countedQuantity }));

/** Lo que la persona de la sesión ve y confirma (ADR-123 D8): nunca recibe de quién es la unidad. */
@Injectable()
export class MyUnitService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly units: MobileUnitService,
    private readonly confirmations: MobileUnitConfirmationService,
    private readonly records: MobileUnitRecordService,
    private readonly handovers: MobileUnitHandoverService,
    private readonly absences: MobileUnitAbsenceService,
    private readonly responders: WriteOffRespondersService,
    private readonly people: UnitPeoplePort,
    private readonly audit: AuditService,
  ) {}

  async get(userId: string): Promise<MyUnit> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    return runInTenantSchema(this.dataSource, schemaName, async ({ manager }) => ({
      places: await this.loadPlaces(manager, tenantId, userId),
      confirmations: await this.loadConfirmations(manager, tenantId, userId),
    }));
  }

  /** Repetirla no deja un segundo evento. */
  confirm(
    id: string,
    input: ConfirmMyUnitInput | undefined,
    actor: MobileUnitActor,
  ): Promise<MyUnitConfirmation> {
    const { version } = ConfirmMyUnitSchema.parse(input);
    return this.decide(id, actor, version, { status: 'CONFIRMED', action: 'CONFIRM' });
  }

  reportDifference(
    id: string,
    input: ReportMyUnitDifferenceInput,
    actor: MobileUnitActor,
  ): Promise<MyUnitConfirmation> {
    const { note, version } = ReportMyUnitDifferenceSchema.parse(input);
    return this.decide(id, actor, version, { status: 'DIFFERENCE', action: 'DIFFERENCE', note });
  }

  private async decide(
    id: string,
    actor: MobileUnitActor,
    version: string | undefined,
    decision: {
      status: MobileUnitConfirmationStatus;
      action: 'CONFIRM' | 'DIFFERENCE';
      note?: string;
    },
  ): Promise<MyUnitConfirmation> {
    const { userId, ipAddress, userAgent, sessionJti } = actor;
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const timezone = await this.responders.loadTimezone(tenantId);

    return runInTenantSchema(this.dataSource, schemaName, async ({ manager }) => {
      const found = await this.confirmations.lockConfirmationWithManager(
        manager,
        tenantId,
        id,
        userId,
      );

      if (!(decision.status === 'CONFIRMED' && found.status === 'CONFIRMED')) {
        if (found.status !== 'PENDING') {
          throw new ConflictException(BLOCKED[found.status] ?? 'Esta confirmación ya se cerró.');
        }
        const contents = await this.assertSeen(manager, tenantId, found, version);
        await this.confirmations.recordDecisionWithManager(manager, tenantId, [id], {
          ...decision,
          actorUserId: userId,
          sessionJti,
        });
        // La nota queda en el evento; la auditoría solo dice qué pasó.
        await this.audit.logWithin(
          {
            action: AuditAction.UPDATE,
            entityType: 'MobileUnitConfirmation',
            entityId: id,
            userId,
            ipAddress,
            userAgent,
            oldValue: { status: found.status },
            newValue: { status: decision.status },
          },
          manager,
        );
        if (decision.status === 'CONFIRMED') {
          await this.applyConfirmed(manager, tenantId, timezone, found, contents, actor);
        }
      }
      const [confirmation] = await this.loadConfirmations(manager, tenantId, userId, id);
      return confirmation!;
    });
  }

  /** En un apoyo o un relevo se decide sobre una lista: debe ser la misma que la persona vio. */
  private async assertSeen(
    manager: EntityManager,
    tenantId: string,
    { subject, locationId, handoverId }: LockedConfirmation,
    version: string | undefined,
  ): Promise<MobileUnitContentLine[]> {
    if (subject === 'DELIVERY') return [];
    if (!version) throw new BadRequestException('Falta la versión de la lista que revisaste.');
    const contents = handoverId ? [] : await this.units.loadContents(manager, tenantId, locationId);
    const current = handoverId
      ? countedLines(
          (await this.records.loadHandoverChanges(manager, tenantId, [handoverId])).get(
            handoverId,
          )!,
        )
      : contents;
    if (contentsVersion(current) !== version) {
      throw new ConflictException('La lista cambió desde que la viste. Revísala de nuevo.');
    }
    return contents;
  }

  private async applyConfirmed(
    manager: EntityManager,
    tenantId: string,
    timezone: string,
    { subject, locationId, absenceId, userId }: LockedConfirmation,
    contents: readonly MobileUnitContentLine[],
    actor: MobileUnitActor,
  ): Promise<void> {
    if (subject === 'HANDOVER') {
      await this.handovers.closeIfCompleteWithManager(
        manager,
        tenantId,
        timezone,
        locationId,
        actor,
      );
    } else if (subject !== 'DELIVERY') {
      await this.absences.storeConfirmedWithManager(
        manager,
        tenantId,
        absenceId!,
        subject,
        userId,
        contents,
      );
      if (subject === 'SUPPORT_END') {
        await this.absences.finishIfConfirmedWithManager(
          manager,
          tenantId,
          timezone,
          absenceId!,
          actor,
        );
      }
    }
  }

  private async loadPlaces(
    manager: EntityManager,
    tenantId: string,
    userId: string,
  ): Promise<MyUnitPlace[]> {
    const rows = (await manager.query(
      `SELECT 'SUPPORT' AS relation, l.id, l.name, a.started_at AS since, FALSE AS away
         FROM mobile_unit_absences a
         JOIN stock_locations l ON l.tenant_id = $1 AND l.id = a.host_location_id
        WHERE a.tenant_id = $1 AND a.user_id = $2 AND a.ended_at IS NULL AND a.voided_at IS NULL
       UNION ALL
       SELECT 'MEMBER', l.id, l.name, m.started_at,
              EXISTS (SELECT 1 FROM mobile_unit_absences a
                       WHERE a.tenant_id = $1 AND a.user_id = $2 AND a.home_location_id = l.id
                         AND a.ended_at IS NULL AND a.voided_at IS NULL)
         FROM mobile_unit_members m
         JOIN stock_locations l ON l.tenant_id = $1 AND l.id = m.location_id
        WHERE m.tenant_id = $1 AND m.user_id = $2 AND m.ended_at IS NULL
        ORDER BY relation DESC`,
      [tenantId, userId],
    )) as Array<{
      relation: MyUnitPlace['relation'];
      id: string;
      name: string;
      since: Date;
      away: boolean;
    }>;
    const teams = await this.units.loadTeams(
      manager,
      tenantId,
      rows.map(({ id }) => id),
    );

    const places: MyUnitPlace[] = [];
    for (const { relation, id, name, since, away } of rows) {
      const entries = await this.confirmations.loadEntriesWithoutDelivery(
        manager,
        tenantId,
        id,
        since,
      );
      const lines = await this.confirmations.loadEntryLines(
        manager,
        tenantId,
        entries.map(({ movementId }) => ({ movementId, locationId: id })),
      );
      places.push({
        relation,
        unit: { id, name },
        away,
        contents: await this.units.loadContents(manager, tenantId, id),
        team: teams.get(id)!,
        entriesWithoutDelivery: entries.map(({ movementId, enteredAt }) => ({
          movementId,
          enteredAt: enteredAt.toISOString(),
          lines: lines({ movementId, locationId: id }),
        })),
      });
    }
    return places;
  }

  /** Solo las de la persona. */
  private async loadConfirmations(
    manager: EntityManager,
    tenantId: string,
    userId: string,
    id: string | null = null,
  ): Promise<MyUnitConfirmation[]> {
    const rows = (await manager.query(
      `SELECT c.id, c.subject, c.status, c.created_at AS "createdAt", c.decided_at AS "decidedAt",
              c.movement_id AS "movementId", c.handover_id AS "handoverId",
              a.user_id AS "supporterId", a.start_contents, a.end_contents, l.id AS "unitId", l.name AS "unitName",
              progress.confirmed AS "confirmedCount", progress.requested AS "requestedCount",
              difference.note AS "differenceNote", resolution.note AS "resolutionNote"
         FROM (
           SELECT mine.*, mine.status IN ('PENDING', 'ON_RETURN', 'DIFFERENCE') AS open,
                  ROW_NUMBER() OVER (ORDER BY mine.created_at DESC, mine.id DESC) AS position
             FROM mobile_unit_confirmations mine
            WHERE mine.tenant_id = $1 AND mine.user_id = $2
              AND ($3::uuid IS NULL OR mine.id = $3::uuid)
         ) c
         JOIN stock_locations l ON l.tenant_id = $1 AND l.id = c.location_id
         LEFT JOIN mobile_unit_absences a ON a.tenant_id = $1 AND a.id = c.absence_id
         CROSS JOIN LATERAL (
           SELECT COUNT(*) FILTER (WHERE peer.status = 'CONFIRMED')::int AS confirmed,
                  COUNT(*)::int AS requested
             FROM mobile_unit_confirmations peer
            WHERE peer.tenant_id = $1
              AND (peer.movement_id = c.movement_id OR peer.handover_id = c.handover_id
                OR (peer.absence_id = c.absence_id AND peer.subject = c.subject))
         ) progress
         ${CONFIRMATION_NOTES_SQL}
        WHERE c.open OR c.position <= ${RECENT_LIMIT}
        ORDER BY c.position`,
      [tenantId, userId, id],
    )) as Array<{
      id: string;
      subject: MobileUnitConfirmationSubject;
      status: MobileUnitConfirmationStatus;
      createdAt: Date;
      decidedAt: Date | null;
      movementId: string | null;
      handoverId: string | null;
      supporterId: string | null;
      start_contents: ConfirmedContents[] | null;
      end_contents: ConfirmedContents[] | null;
      unitId: string;
      unitName: string;
      confirmedCount: number;
      requestedCount: number;
      differenceNote: string | null;
      resolutionNote: string | null;
    }>;
    const delivered = await this.confirmations.loadEntryLines(
      manager,
      tenantId,
      rows.flatMap(({ movementId, unitId }) =>
        movementId ? [{ movementId, locationId: unitId }] : [],
      ),
    );
    const handovers = await this.records.loadHandoverChanges(
      manager,
      tenantId,
      rows.flatMap(({ handoverId }) => (handoverId ? [handoverId] : [])),
    );
    const supporters = await this.people.findByIds(
      manager,
      tenantId,
      rows.flatMap(({ supporterId }) => (supporterId ? [supporterId] : [])),
    );

    const confirmations: MyUnitConfirmation[] = [];
    for (const row of rows) {
      const { subject, status, movementId, unitId, supporterId } = row;
      const changes = row.handoverId ? handovers.get(row.handoverId)! : null;
      let seen: Parameters<typeof contentsVersion>[0] = [];
      let lines: MyUnitConfirmation['lines'] = [];
      if (movementId) {
        lines = delivered({ movementId, locationId: unitId });
      } else if (changes) {
        const counted = countedLines(changes);
        seen = counted;
        lines = toEntryLines(counted);
      } else if (subject === 'SUPPORT_START' || subject === 'SUPPORT_END') {
        const confirmed = row[SUPPORT_CONTENTS_COLUMN[subject]]?.find(
          (entry) => entry.userId === userId,
        );
        // Quien no llegó a confirmar ya no ve lo que hoy tiene la unidad.
        const contents =
          confirmed?.lines ??
          (status === 'PENDING' || status === 'DIFFERENCE'
            ? await this.units.loadContents(manager, tenantId, unitId)
            : []);
        seen = contents;
        lines = toEntryLines(contents);
      }
      confirmations.push({
        id: row.id,
        subject,
        unit: { id: unitId, name: row.unitName },
        status,
        createdAt: row.createdAt.toISOString(),
        decidedAt: row.decidedAt?.toISOString() ?? null,
        lines,
        version: !movementId && status === 'PENDING' ? contentsVersion(seen) : null,
        missing: changes
          ? toEntryLines(
              changes.lines.map((line) => ({
                ...line,
                quantity: String(Number(line.quantity) - Number(line.countedQuantity)),
              })),
            )
          : [],
        supporter: supporterId ? toMobileUnitPerson(supporters, supporterId) : null,
        handover: changes
          ? {
              nextLead: changes.nextLead,
              leaving: changes.leaving,
              entering: changes.entering,
            }
          : null,
        confirmedCount: row.confirmedCount,
        requestedCount: row.requestedCount,
        differenceNote: row.differenceNote,
        resolutionNote: row.resolutionNote,
      });
    }
    return confirmations;
  }
}
