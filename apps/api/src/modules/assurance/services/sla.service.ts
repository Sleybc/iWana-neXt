import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { SupportTicket, TenantContext, TicketSlaPolicy, runInTenantSchema } from '@iwana/db';
import { AuditService } from '../../audit/audit.service';
import type { AuditEntryInput } from '../../audit/interfaces/audit-entry.interface';
import {
  AuditAction,
  CreateSlaPolicySchema,
  SLA_POLICY_ERROR_CODES,
  SLA_POLICY_MAX_MINUTES,
  SLA_POLICY_RESOLUTION_BEFORE_RESPONSE_MESSAGE,
  SLA_POLICY_TICKET_TYPES,
  UpdateSlaPolicySchema,
  type CreateSlaPolicyInput,
  type UpdateSlaPolicyInput,
  SlaBreachStatus,
  TicketPriority,
  TicketStatus,
  TicketType,
  colombiaHolidays,
} from '@iwana/shared';

/** Calendario de la empresa para el plazo PQR (spec 2026-11-29 §3.7). */
export interface PqrBusinessCalendar {
  saturdayIsBusinessDay: boolean;
}

/** Fracción restante de la ventana SLA que marca AT_RISK (espejo SQL en tickets.list). */
export const AT_RISK_THRESHOLD_RATIO = 0.2;

export type AuditActor = Pick<AuditEntryInput, 'userId' | 'ipAddress' | 'userAgent'>;

// Mismas etiquetas que ve el portal; el nombre alimenta el selector al registrar un caso.
const TYPE_NAMES: Record<Exclude<TicketType, TicketType.PQR>, string> = {
  [TicketType.CUSTOMER_INCIDENT]: 'Incidente de cliente',
  [TicketType.QUESTION]: 'Consulta',
  [TicketType.SERVICE_REQUEST]: 'Solicitud de servicio',
  [TicketType.INTERNAL]: 'Caso interno',
  [TicketType.INTERNAL_SUPPORT]: 'Soporte interno',
  [TicketType.OPERATIONAL_TASK]: 'Tarea operativa',
  [TicketType.INQUIRY]: 'Información',
};
const PRIORITY_NAMES: Record<TicketPriority, string> = {
  [TicketPriority.LOW]: 'Prioridad baja',
  [TicketPriority.NORMAL]: 'Prioridad normal',
  [TicketPriority.HIGH]: 'Prioridad alta',
  [TicketPriority.URGENT]: 'Prioridad urgente',
  [TicketPriority.CRITICAL]: 'Prioridad crítica',
};

function derivePolicyName(type: TicketType | null, priority: TicketPriority | null): string {
  const parts = [
    type ? TYPE_NAMES[type as keyof typeof TYPE_NAMES] : null,
    priority ? PRIORITY_NAMES[priority] : null,
  ].filter(Boolean);
  return parts.join(' · ') || 'Todos los demás casos';
}

function isApplicableScope(policy: TicketSlaPolicy): boolean {
  const { appliesToType: type, appliesToPriority: priority } = policy;
  return (
    (type === null || (SLA_POLICY_TICKET_TYPES as string[]).includes(type)) &&
    (priority === null || (Object.values(TicketPriority) as string[]).includes(priority))
  );
}

function hasDeadlinesInRange(policy: TicketSlaPolicy): boolean {
  return [policy.firstResponseMinutes, policy.resolutionMinutes].every(
    (value) => value >= 1 && value <= SLA_POLICY_MAX_MINUTES,
  );
}

function auditSnapshot(policy: TicketSlaPolicy): Record<string, unknown> {
  return {
    // Sin `name`: es texto libre y este historial no se borra.
    appliesToType: policy.appliesToType,
    appliesToPriority: policy.appliesToPriority,
    firstResponseMinutes: policy.firstResponseMinutes,
    resolutionMinutes: policy.resolutionMinutes,
    isActive: policy.isActive,
  };
}

@Injectable()
export class SlaService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly auditService: AuditService,
  ) {}

  async findApplicablePolicy(
    manager: EntityManager,
    tenantId: string,
    type: TicketType,
    priority: TicketPriority,
  ): Promise<TicketSlaPolicy | null> {
    const byBoth = await manager
      .createQueryBuilder(TicketSlaPolicy, 'p')
      .where('p.tenant_id = :tenantId', { tenantId })
      .andWhere('p.applies_to_type = :type', { type })
      .andWhere('p.applies_to_priority = :priority', { priority })
      .andWhere('p.is_active = TRUE')
      .getOne();

    if (byBoth) {
      return byBoth;
    }

    const byType = await manager
      .createQueryBuilder(TicketSlaPolicy, 'p')
      .where('p.tenant_id = :tenantId', { tenantId })
      .andWhere('p.applies_to_type = :type', { type })
      .andWhere('p.applies_to_priority IS NULL')
      .andWhere('p.is_active = TRUE')
      .getOne();

    if (byType) {
      return byType;
    }

    const byPriority = await manager
      .createQueryBuilder(TicketSlaPolicy, 'p')
      .where('p.tenant_id = :tenantId', { tenantId })
      .andWhere('p.applies_to_type IS NULL')
      .andWhere('p.applies_to_priority = :priority', { priority })
      .andWhere('p.is_active = TRUE')
      .getOne();

    if (byPriority) {
      return byPriority;
    }

    return (
      (await manager
        .createQueryBuilder(TicketSlaPolicy, 'p')
        .where('p.tenant_id = :tenantId', { tenantId })
        .andWhere('p.applies_to_type IS NULL')
        .andWhere('p.applies_to_priority IS NULL')
        .andWhere('p.is_active = TRUE')
        .getOne()) ?? null
    );
  }

  calculateDeadlines(
    policy: TicketSlaPolicy | null,
    createdAt: Date,
  ): { slaFirstResponseAt: Date | null; slaResolveByAt: Date | null } {
    if (!policy) {
      return { slaFirstResponseAt: null, slaResolveByAt: null };
    }

    return {
      slaFirstResponseAt: new Date(createdAt.getTime() + policy.firstResponseMinutes * 60_000),
      slaResolveByAt: new Date(createdAt.getTime() + policy.resolutionMinutes * 60_000),
    };
  }

  /**
   * Plazo de 15 días hábiles «siguientes a su presentación» (2.1.24.3), en America/Bogota, desde
   * el día hábil siguiente y hasta el final del día 15. Domingos y festivos nacionales nunca son
   * hábiles; el sábado, según el horario de atención de la empresa (spec 2026-11-29 §3.7).
   */
  // atajo: festivos por ley vigente (C-CAL-1); revisar si el Congreso crea uno nuevo.
  calculatePqrDeadline(receivedAt: Date, calendar: PqrBusinessCalendar): Date {
    const offsetMs = 5 * 60 * 60 * 1000; // Bogotá = UTC-5, sin horario de verano
    const local = new Date(receivedAt.getTime() - offsetMs);
    const day = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()));
    let remaining = 15;
    while (remaining > 0) {
      day.setUTCDate(day.getUTCDate() + 1);
      const dow = day.getUTCDay();
      const businessDay =
        dow !== 0 &&
        (dow !== 6 || calendar.saturdayIsBusinessDay) &&
        !colombiaHolidays(day.getUTCFullYear()).includes(day.toISOString().slice(0, 10));
      if (businessDay) remaining -= 1;
    }
    // Fin del día en Bogotá = 23:59:59.999 locales = día siguiente 04:59:59.999Z.
    return new Date(day.getTime() + 24 * 60 * 60 * 1000 - 1 + offsetMs);
  }

  deriveBreachStatus(
    ticket: Pick<
      SupportTicket,
      | 'createdAt'
      | 'status'
      | 'slaFirstResponseAt'
      | 'slaResolveByAt'
      | 'firstRespondedAt'
      | 'resolvedAt'
    > &
      Partial<Pick<SupportTicket, 'pqrReceivedAt'>>,
  ): SlaBreachStatus {
    if (
      ticket.status === TicketStatus.CANCELLED ||
      ticket.status === TicketStatus.CLOSED ||
      ticket.status === TicketStatus.RESOLVED
    ) {
      // Resolution breach takes precedence over first response breach
      if (ticket.resolvedAt && ticket.slaResolveByAt && ticket.resolvedAt > ticket.slaResolveByAt) {
        return SlaBreachStatus.RESOLUTION_BREACHED;
      }
      if (
        ticket.firstRespondedAt &&
        ticket.slaFirstResponseAt &&
        ticket.firstRespondedAt > ticket.slaFirstResponseAt
      ) {
        return SlaBreachStatus.FIRST_RESPONSE_BREACHED;
      }
      return SlaBreachStatus.OK;
    }

    const now = new Date();

    if (!ticket.firstRespondedAt && ticket.slaFirstResponseAt) {
      return this._deriveWindowStatus(
        ticket.createdAt,
        ticket.slaFirstResponseAt,
        now,
        SlaBreachStatus.FIRST_RESPONSE_BREACHED,
      );
    }

    // Activo: `resolvedAt` se ignora; al reabrir conserva la resolución anterior (HLD-MOD02 §8.4).
    if (ticket.slaResolveByAt) {
      // El plazo de una PQR corre desde su presentación, que puede ser anterior al registro.
      return this._deriveWindowStatus(
        ticket.pqrReceivedAt ?? ticket.createdAt,
        ticket.slaResolveByAt,
        now,
        SlaBreachStatus.RESOLUTION_BREACHED,
      );
    }

    return SlaBreachStatus.OK;
  }

  /** Solo las activas que pueden aplicar, por precedencia (la misma de `findApplicablePolicy`). */
  async listPolicies(): Promise<TicketSlaPolicy[]> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();

    const policies = await runInTenantSchema(this.dataSource, schemaName, (qr) =>
      qr.manager.find(TicketSlaPolicy, {
        where: { tenantId, isActive: true },
        order: { createdAt: 'ASC', id: 'ASC' },
      }),
    );
    // Sin tope: el índice único limita las activas a una por combinación. Las filas antiguas
    // con PQR o valores libres nunca aplican y no se muestran.
    const rank = (p: TicketSlaPolicy) =>
      (p.appliesToType === null ? 2 : 0) + (p.appliesToPriority === null ? 1 : 0);
    return policies.filter(isApplicableScope).sort((a, b) => rank(a) - rank(b));
  }

  async createPolicy(input: CreateSlaPolicyInput, actor: AuditActor): Promise<TicketSlaPolicy> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const validated = CreateSlaPolicySchema.parse(input);
    const appliesToType = validated.appliesToType ?? null;
    const appliesToPriority = validated.appliesToPriority ?? null;

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const saved = await this.saveRejectingTakenScope(
        qr.manager,
        qr.manager.create(TicketSlaPolicy, {
          tenantId,
          name: validated.name ?? derivePolicyName(appliesToType, appliesToPriority),
          appliesToType,
          appliesToPriority,
          firstResponseMinutes: validated.firstResponseMinutes,
          resolutionMinutes: validated.resolutionMinutes,
          isActive: validated.isActive,
        }),
      );
      await this.auditService.logWithin(
        {
          ...actor,
          action: AuditAction.CREATE,
          entityType: 'TicketSlaPolicy',
          entityId: saved.id,
          newValue: auditSnapshot(saved),
        },
        qr.manager,
      );
      return saved;
    });
  }

  async updatePolicy(
    id: string,
    input: UpdateSlaPolicyInput,
    actor: AuditActor,
  ): Promise<TicketSlaPolicy> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const { expectedUpdatedAt, ...changes } = UpdateSlaPolicySchema.parse(input);

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const policy = await qr.manager.findOne(TicketSlaPolicy, {
        where: { id, tenantId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!policy) throw new NotFoundException('Regla de tiempos de atención no encontrada.');
      if (policy.updatedAt.getTime() !== new Date(expectedUpdatedAt).getTime()) {
        throw new ConflictException({
          code: SLA_POLICY_ERROR_CODES.CHANGED,
          message: 'Otra persona cambió esta regla. No guardamos nada.',
        });
      }
      const previous = auditSnapshot(policy);
      policy.firstResponseMinutes = changes.firstResponseMinutes ?? policy.firstResponseMinutes;
      policy.resolutionMinutes = changes.resolutionMinutes ?? policy.resolutionMinutes;
      policy.isActive = changes.isActive ?? policy.isActive;

      if (changes.isActive === true && !isApplicableScope(policy)) {
        throw new BadRequestException({
          code: SLA_POLICY_ERROR_CODES.SCOPE_NOT_ALLOWED,
          message: 'Esta regla no puede aplicarse a ningún caso. Crea otra.',
        });
      }
      // Una regla antigua puede tener plazos fuera de rango: no vuelve a activarse así.
      if (changes.isActive === true && !hasDeadlinesInRange(policy)) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: 'Los plazos deben estar entre 1 minuto y un año (8.760 horas).',
        });
      }
      // Desactivar una regla antigua con plazos incoherentes debe seguir siendo posible.
      const checksDeadlines =
        changes.isActive === true ||
        changes.firstResponseMinutes !== undefined ||
        changes.resolutionMinutes !== undefined;
      if (checksDeadlines && policy.resolutionMinutes < policy.firstResponseMinutes) {
        throw new BadRequestException({
          code: SLA_POLICY_ERROR_CODES.RESOLUTION_BEFORE_RESPONSE,
          message: SLA_POLICY_RESOLUTION_BEFORE_RESPONSE_MESSAGE,
        });
      }

      const next = auditSnapshot(policy);
      if (Object.keys(next).every((key) => next[key] === previous[key])) return policy;

      const saved = await this.saveRejectingTakenScope(qr.manager, policy);
      await this.auditService.logWithin(
        {
          ...actor,
          action: AuditAction.UPDATE,
          entityType: 'TicketSlaPolicy',
          entityId: saved.id,
          oldValue: previous,
          newValue: auditSnapshot(saved),
        },
        qr.manager,
      );
      return saved;
    });
  }

  private async saveRejectingTakenScope(
    manager: EntityManager,
    policy: TicketSlaPolicy,
  ): Promise<TicketSlaPolicy> {
    try {
      return await manager.save(TicketSlaPolicy, policy);
    } catch (error) {
      const driver = (error as { driverError?: { code?: string; constraint?: string } })
        .driverError;
      if (driver?.code === '23505' && driver.constraint === 'uq_ticket_sla_policies_active_scope') {
        throw new ConflictException({
          code: SLA_POLICY_ERROR_CODES.SCOPE_TAKEN,
          message: 'Ya hay una regla activa para esos casos. Cambia esa regla.',
        });
      }
      throw error;
    }
  }

  private _deriveWindowStatus(
    createdAt: Date,
    deadlineAt: Date,
    now: Date,
    breachedStatus: SlaBreachStatus,
  ): SlaBreachStatus {
    const totalWindowMs = deadlineAt.getTime() - createdAt.getTime();
    const remainingMs = deadlineAt.getTime() - now.getTime();

    if (remainingMs <= 0) {
      return breachedStatus;
    }

    if (totalWindowMs > 0 && remainingMs <= totalWindowMs * AT_RISK_THRESHOLD_RATIO) {
      return SlaBreachStatus.AT_RISK;
    }

    return SlaBreachStatus.OK;
  }
}
