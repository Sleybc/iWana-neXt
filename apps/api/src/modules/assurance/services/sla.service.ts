import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { SupportTicket, TenantContext, TicketSlaPolicy, runInTenantSchema } from '@iwana/db';
import { CreateSlaPolicyInput, CreateSlaPolicySchema } from '../dto';
import {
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

@Injectable()
export class SlaService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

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

  async listPolicies(): Promise<TicketSlaPolicy[]> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, schemaName, async (qr) =>
      qr.manager
        .createQueryBuilder(TicketSlaPolicy, 'p')
        .where('p.tenant_id = :tenantId', { tenantId })
        .orderBy('p.created_at', 'DESC')
        .take(100)
        .getMany(),
    );
  }

  async createPolicy(input: CreateSlaPolicyInput): Promise<TicketSlaPolicy> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const validated = CreateSlaPolicySchema.parse(input);

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const policy = qr.manager.create(TicketSlaPolicy, {
        tenantId,
        name: validated.name,
        appliesToType: validated.appliesToType ?? null,
        appliesToPriority: validated.appliesToPriority ?? null,
        firstResponseMinutes: validated.firstResponseMinutes,
        resolutionMinutes: validated.resolutionMinutes,
        isActive: validated.isActive ?? true,
      });

      return qr.manager.save(TicketSlaPolicy, policy);
    });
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
