import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  AuditAction,
  EndMobileUnitAbsenceSchema,
  MobileUnitReasonSchema,
  OpenMobileUnitAbsenceSchema,
  UpdateMobileUnitAbsenceSchema,
  UserRole,
  type EndMobileUnitAbsenceInput,
  type MobileUnitAbsenceKind,
  type MobileUnitContentLine,
  type MobileUnitDetail,
  type MobileUnitReasonInput,
  type OpenMobileUnitAbsenceInput,
  type UpdateMobileUnitAbsenceInput,
} from '@iwana/shared';
import { TenantContext, runInTenantSchema } from '@iwana/db';
import { DataSource, type EntityManager } from 'typeorm';
import { AuditService } from '../../audit/audit.service';
import type { AuditEntryInput } from '../../audit/interfaces/audit-entry.interface';
import { UnitPeoplePort } from '../ports/unit-people.port';
import { MobileUnitConfirmationService } from './mobile-unit-confirmation.service';
import { MobileUnitHandoverService } from './mobile-unit-handover.service';
import { MobileUnitService, type MobileUnitActor } from './mobile-unit.service';
import { lockMobileUnitPeopleWithManager, lockMobileUnitsWithManager } from './movement-locks.util';
import { WriteOffRespondersService } from './write-off-responders.service';

interface AbsenceRow {
  id: string;
  kind: MobileUnitAbsenceKind;
  userId: string;
  homeId: string | null;
  hostId: string | null;
  endRequested: boolean;
  open: boolean;
}

export type SupportPhase = 'SUPPORT_START' | 'SUPPORT_END';

/** Lista que confirmó cada persona, tal como la vio (ADR-123 D4). */
export interface ConfirmedContents {
  userId: string;
  confirmedAt: string;
  lines: MobileUnitContentLine[];
}

/** Dónde queda la lista confirmada en cada paso de un apoyo. */
export const SUPPORT_CONTENTS_COLUMN: Record<SupportPhase, 'start_contents' | 'end_contents'> = {
  SUPPORT_START: 'start_contents',
  SUPPORT_END: 'end_contents',
};

/** Apoyo temporal a otra unidad y «Fuera temporalmente» (ADR-123 D4). */
@Injectable()
export class MobileUnitAbsenceService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly people: UnitPeoplePort,
    private readonly units: MobileUnitService,
    private readonly confirmations: MobileUnitConfirmationService,
    private readonly handovers: MobileUnitHandoverService,
    private readonly responders: WriteOffRespondersService,
    private readonly audit: AuditService,
  ) {}

  /** `unitId`: la unidad que recibe el apoyo o, en «Fuera temporalmente», la de la persona. */
  async open(
    kind: MobileUnitAbsenceKind,
    unitId: string,
    input: OpenMobileUnitAbsenceInput,
    actor: MobileUnitActor,
  ): Promise<MobileUnitDetail> {
    const { userId, expectedReturnOn } = OpenMobileUnitAbsenceSchema.parse(input);
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const timezone = await this.responders.loadTimezone(tenantId);

    return runInTenantSchema(this.dataSource, schemaName, async ({ manager }) => {
      const homeId = await this.findHome(manager, tenantId, userId);
      await lockMobileUnitsWithManager(manager, tenantId, [unitId, homeId]);
      const unit = await this.units.lockActiveUnit(manager, tenantId, unitId);
      await lockMobileUnitPeopleWithManager(manager, tenantId, [userId]);
      if ((await this.findHome(manager, tenantId, userId)) !== homeId) {
        throw new ConflictException('Esa persona acaba de cambiar de unidad. Vuelve a intentarlo.');
      }
      await this.assertReturnDate(manager, timezone, expectedReturnOn);

      const leadId = unit.responsibleRefId!;
      const people = await this.people.findByIds(manager, tenantId, [userId, leadId]);
      const person = people.get(userId);
      if (!person?.active || person.category !== UserRole.TECHNICIAN) {
        throw new BadRequestException('Debe ser un técnico con su usuario activo.');
      }
      const support = kind === 'SUPPORT';
      if (support && people.get(leadId)?.category === UserRole.CONTRACTOR) {
        throw new BadRequestException('Una unidad a cargo de un contratista no recibe apoyo.');
      }
      if (support && homeId === unitId) {
        throw new ConflictException('Esa persona ya es de esta unidad.');
      }
      if (!support && homeId !== unitId) {
        throw new ConflictException('Esa persona no es de esta unidad.');
      }
      const reason = (await this.units.loadCannotLeave(manager, tenantId, [userId])).get(userId);
      if (reason) throw new ConflictException(`Esa persona ${reason}.`);

      const [{ id }] = (await manager.query(
        `INSERT INTO mobile_unit_absences
           (tenant_id, user_id, kind, home_location_id, host_location_id, started_by_user_id,
            expected_return_on)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [tenantId, userId, kind, homeId, support ? unitId : null, actor.userId, expectedReturnOn],
      )) as [{ id: string }];
      if (support) {
        await this.requestConfirmations(manager, tenantId, id, unitId, 'SUPPORT_START', [
          userId,
          leadId,
        ]);
        await this.handovers.includeSupporterWithManager(manager, tenantId, unitId, userId);
      }
      await this.writeAudit(manager, actor, AuditAction.CREATE, id, {
        newValue: { kind, userId, homeLocationId: homeId, hostLocationId: support ? unitId : null },
      });
      if (homeId) {
        // Sigue en su unidad, pero fuera: el relevo abierto allí deja de esperarle.
        const waived = await this.confirmations.decideWhereWithManager(
          manager,
          tenantId,
          { from: ['PENDING'], unitId: homeId, userIds: [userId], subjects: ['HANDOVER'] },
          { ...this.by(actor), status: 'ON_RETURN', action: 'LEAVE' },
        );
        if (waived > 0) {
          await this.handovers.closeIfCompleteWithManager(
            manager,
            tenantId,
            timezone,
            homeId,
            actor,
          );
        }
      }
      return this.units.loadDetail(manager, tenantId, unitId, true);
    });
  }

  async update(
    absenceId: string,
    input: UpdateMobileUnitAbsenceInput,
    actor: MobileUnitActor,
  ): Promise<MobileUnitDetail> {
    const { expectedReturnOn } = UpdateMobileUnitAbsenceSchema.parse(input);
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const timezone = await this.responders.loadTimezone(tenantId);

    return runInTenantSchema(this.dataSource, schemaName, async ({ manager }) => {
      const absence = await this.lockOpen(manager, tenantId, absenceId);
      await this.assertReturnDate(manager, timezone, expectedReturnOn);
      await manager.query(
        `UPDATE mobile_unit_absences SET expected_return_on = $3 WHERE tenant_id = $1 AND id = $2`,
        [tenantId, absenceId, expectedReturnOn],
      );
      await this.writeAudit(manager, actor, AuditAction.UPDATE, absenceId, {
        newValue: { expectedReturnOn },
      });
      return this.loadUnit(manager, tenantId, absence);
    });
  }

  /** Pide las confirmaciones del cierre o, con motivo, cierra sin las que falten. */
  async end(
    absenceId: string,
    input: EndMobileUnitAbsenceInput | undefined,
    actor: MobileUnitActor,
  ): Promise<MobileUnitDetail> {
    const { reason } = EndMobileUnitAbsenceSchema.parse(input);
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const timezone = await this.responders.loadTimezone(tenantId);

    return runInTenantSchema(this.dataSource, schemaName, async ({ manager }) => {
      const absence = await this.lockOpen(manager, tenantId, absenceId);
      if (absence.kind === 'AWAY') {
        if (reason) {
          throw new BadRequestException('«Fuera temporalmente» termina sin motivo.');
        }
        await this.finish(manager, tenantId, timezone, absence, actor, null);
      } else if (reason) {
        await this.confirmations.assertNotPartyWithManager(
          manager,
          tenantId,
          this.fact(absence),
          actor.userId,
        );
        const closed = await this.confirmations.decideWhereWithManager(
          manager,
          tenantId,
          { from: ['PENDING', 'DIFFERENCE'], absenceId },
          { ...this.by(actor), status: 'CLOSED_WITHOUT', action: 'CLOSE_WITHOUT', note: reason },
        );
        if (closed === 0) {
          throw new ConflictException('Nadie falta por confirmar. Pide el cierre sin motivo.');
        }
        await this.finish(manager, tenantId, timezone, absence, actor, reason);
      } else {
        await this.requestEnd(manager, tenantId, absence, actor);
      }
      return this.loadUnit(manager, tenantId, absence);
    });
  }

  /** Un apoyo registrado por error: solo antes de que quien apoya confirme. */
  async void(
    absenceId: string,
    input: MobileUnitReasonInput,
    actor: MobileUnitActor,
  ): Promise<MobileUnitDetail> {
    const { reason } = MobileUnitReasonSchema.parse(input);
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const timezone = await this.responders.loadTimezone(tenantId);

    return runInTenantSchema(this.dataSource, schemaName, async ({ manager }) => {
      const absence = await this.lockOpen(manager, tenantId, absenceId);
      if (absence.kind === 'AWAY') {
        throw new BadRequestException('Solo se anula un apoyo.');
      }
      await this.confirmations.assertNotPartyWithManager(
        manager,
        tenantId,
        this.fact(absence),
        actor.userId,
      );
      const { userId, hostId } = absence;
      const [{ confirmed }] = (await manager.query(
        `SELECT EXISTS (SELECT 1 FROM mobile_unit_confirmations
                         WHERE tenant_id = $1 AND absence_id = $2 AND user_id = $3
                           AND status = 'CONFIRMED') AS confirmed`,
        [tenantId, absenceId, userId],
      )) as [{ confirmed: boolean }];
      if (confirmed) {
        throw new ConflictException('Quien apoya ya confirmó. Cierra el apoyo en vez de anularlo.');
      }
      await manager.query(
        `UPDATE mobile_unit_absences
            SET voided_at = clock_timestamp(), voided_by_user_id = $3, void_reason = $4
          WHERE tenant_id = $1 AND id = $2`,
        [tenantId, absenceId, actor.userId, reason],
      );
      const voiding = {
        ...this.by(actor),
        status: 'VOIDED',
        action: 'VOID',
        note: reason,
      } as const;
      await this.confirmations.decideWhereWithManager(
        manager,
        tenantId,
        { from: ['PENDING', 'DIFFERENCE'], absenceId },
        voiding,
      );
      await this.confirmations.decideWhereWithManager(
        manager,
        tenantId,
        {
          from: ['PENDING'],
          unitId: hostId!,
          userIds: [userId],
          subjects: ['DELIVERY', 'HANDOVER'],
        },
        voiding,
      );
      await this.writeAudit(manager, actor, AuditAction.UPDATE, absenceId, {
        newValue: { voided: true },
      });
      await this.comeBack(manager, tenantId, timezone, absence, actor);
      return this.loadUnit(manager, tenantId, absence);
    });
  }

  /** Lo que se confirma hoy: el contenido de la unidad que recibe el apoyo. */
  async storeConfirmedWithManager(
    manager: EntityManager,
    tenantId: string,
    absenceId: string,
    phase: SupportPhase,
    userId: string,
    lines: readonly MobileUnitContentLine[],
  ): Promise<void> {
    const column = SUPPORT_CONTENTS_COLUMN[phase];
    // Se añade a lo que ya haya: la lista de la otra persona no cambia.
    await manager.query(
      `UPDATE mobile_unit_absences
          SET ${column} = COALESCE(${column}, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
                'userId', $3::text, 'confirmedAt', clock_timestamp(), 'lines', $4::jsonb))
        WHERE tenant_id = $1 AND id = $2`,
      [tenantId, absenceId, userId, JSON.stringify(lines)],
    );
  }

  /** Con el cierre confirmado por ambos, el apoyo termina solo. */
  async finishIfConfirmedWithManager(
    manager: EntityManager,
    tenantId: string,
    timezone: string,
    absenceId: string,
    actor: MobileUnitActor,
  ): Promise<void> {
    const absence = await this.lockOpen(manager, tenantId, absenceId);
    if (!absence.endRequested || (await this.isWaiting(manager, tenantId, absenceId))) return;
    await this.finish(manager, tenantId, timezone, absence, actor, null);
  }

  private async requestEnd(
    manager: EntityManager,
    tenantId: string,
    absence: AbsenceRow,
    actor: MobileUnitActor,
  ): Promise<void> {
    if (absence.endRequested) {
      throw new ConflictException('Ya se pidió el cierre. Falta que confirmen.');
    }
    if (await this.isWaiting(manager, tenantId, absence.id)) {
      throw new ConflictException(
        'Falta confirmar el inicio del apoyo. Espera, ciérralo con un motivo o anúlalo.',
      );
    }
    const [host] = (await manager.query(
      `UPDATE mobile_unit_absences a
          SET end_requested_at = clock_timestamp(), end_requested_by_user_id = $3
         FROM stock_locations l
        WHERE a.tenant_id = $1 AND a.id = $2 AND l.tenant_id = $1 AND l.id = a.host_location_id
        RETURNING l.responsible_ref_id AS "leadId"`,
      [tenantId, absence.id, actor.userId],
    )) as [Array<{ leadId: string }>, number];
    await this.requestConfirmations(manager, tenantId, absence.id, absence.hostId!, 'SUPPORT_END', [
      absence.userId,
      host[0]!.leadId,
    ]);
    await this.writeAudit(manager, actor, AuditAction.UPDATE, absence.id, {
      newValue: { endRequested: true },
    });
  }

  private async finish(
    manager: EntityManager,
    tenantId: string,
    timezone: string,
    absence: AbsenceRow,
    actor: MobileUnitActor,
    reason: string | null,
  ): Promise<void> {
    await manager.query(
      `UPDATE mobile_unit_absences
          SET ended_at = clock_timestamp(), ended_by_user_id = $3, end_reason = $4
        WHERE tenant_id = $1 AND id = $2`,
      [tenantId, absence.id, actor.userId, reason],
    );
    if (absence.hostId) {
      await this.confirmations.decideWhereWithManager(
        manager,
        tenantId,
        {
          from: ['PENDING'],
          unitId: absence.hostId,
          userIds: [absence.userId],
          subjects: ['DELIVERY', 'HANDOVER'],
        },
        { ...this.by(actor), status: 'LEFT_UNCONFIRMED', action: 'LEAVE' },
      );
    }
    await this.writeAudit(manager, actor, AuditAction.UPDATE, absence.id, {
      newValue: { ended: true, withoutConfirmation: reason !== null },
    });
    await this.comeBack(manager, tenantId, timezone, absence, actor);
  }

  /** Lo que esperaba en su unidad queda por confirmar, y el relevo que le esperaba en la otra sigue. */
  private async comeBack(
    manager: EntityManager,
    tenantId: string,
    timezone: string,
    { userId, homeId, hostId }: AbsenceRow,
    actor: MobileUnitActor,
  ): Promise<void> {
    if (homeId) {
      await this.confirmations.decideWhereWithManager(
        manager,
        tenantId,
        { from: ['ON_RETURN'], unitId: homeId, userIds: [userId] },
        { ...this.by(actor), status: 'PENDING', action: 'RETURN' },
      );
    }
    if (hostId) {
      await this.handovers.closeIfCompleteWithManager(manager, tenantId, timezone, hostId, actor);
    }
  }

  private async lockOpen(
    manager: EntityManager,
    tenantId: string,
    absenceId: string,
  ): Promise<AbsenceRow> {
    const find = async (tail: string) =>
      (
        (await manager.query(
          `SELECT id, kind, user_id AS "userId", home_location_id AS "homeId",
                  host_location_id AS "hostId", end_requested_at IS NOT NULL AS "endRequested",
                  ended_at IS NULL AND voided_at IS NULL AS open
             FROM mobile_unit_absences WHERE tenant_id = $1 AND id = $2 ${tail}`,
          [tenantId, absenceId],
        )) as AbsenceRow[]
      )[0];
    const found = await find('');
    if (!found) throw new NotFoundException('Ese apoyo o ausencia no existe.');
    await lockMobileUnitsWithManager(manager, tenantId, [found.homeId, found.hostId]);
    const absence = (await find('FOR UPDATE'))!;
    if (!absence.open) throw new ConflictException('Ese apoyo o ausencia ya terminó.');
    return absence;
  }

  private async isWaiting(
    manager: EntityManager,
    tenantId: string,
    absenceId: string,
  ): Promise<boolean> {
    const [{ waiting }] = (await manager.query(
      `SELECT EXISTS (SELECT 1 FROM mobile_unit_confirmations
                       WHERE tenant_id = $1 AND absence_id = $2
                         AND status IN ('PENDING', 'DIFFERENCE')) AS waiting`,
      [tenantId, absenceId],
    )) as [{ waiting: boolean }];
    return waiting;
  }

  private async findHome(
    manager: EntityManager,
    tenantId: string,
    userId: string,
  ): Promise<string | null> {
    const [home] = (await manager.query(
      `SELECT location_id AS id FROM mobile_unit_members
        WHERE tenant_id = $1 AND user_id = $2 AND ended_at IS NULL`,
      [tenantId, userId],
    )) as Array<{ id: string }>;
    return home?.id ?? null;
  }

  private async assertReturnDate(
    manager: EntityManager,
    timezone: string,
    expectedReturnOn: string,
  ): Promise<void> {
    const [{ past }] = (await manager.query(
      `SELECT $1::date < (clock_timestamp() AT TIME ZONE $2)::date AS past`,
      [expectedReturnOn, timezone],
    )) as [{ past: boolean }];
    if (past) throw new BadRequestException('El regreso no puede ser antes de hoy.');
  }

  private async requestConfirmations(
    manager: EntityManager,
    tenantId: string,
    absenceId: string,
    unitId: string,
    phase: SupportPhase,
    userIds: readonly string[],
  ): Promise<void> {
    await manager.query(
      `INSERT INTO mobile_unit_confirmations (tenant_id, location_id, user_id, subject, absence_id)
       SELECT $1, $2, person.id, $3, $4 FROM unnest($5::uuid[]) AS person(id)`,
      [tenantId, unitId, phase, absenceId, userIds],
    );
  }

  /** La unidad a la que se apoya o, en «Fuera temporalmente», la de la persona. */
  private loadUnit(
    manager: EntityManager,
    tenantId: string,
    { homeId, hostId }: AbsenceRow,
  ): Promise<MobileUnitDetail> {
    return this.units.loadDetail(manager, tenantId, (hostId ?? homeId)!, true);
  }

  private fact({ id, hostId }: AbsenceRow) {
    return { locationId: hostId!, movementId: null, handoverId: null, absenceId: id };
  }

  private by({ userId, sessionJti }: MobileUnitActor) {
    return { actorUserId: userId, sessionJti };
  }

  /** Solo identificadores y estados: los motivos quedan en su registro. */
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
        entityType: 'MobileUnitAbsence',
        entityId,
        userId,
        ipAddress,
        userAgent,
        ...change,
      },
      manager,
    );
  }
}
