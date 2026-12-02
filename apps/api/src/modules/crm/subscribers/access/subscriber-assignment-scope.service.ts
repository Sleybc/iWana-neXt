import { Injectable, Optional, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { runInTenantSchema, TenantContext } from '@iwana/db';
import { ExecutionOrderAssignmentReadPort } from '../../../tasks/ports/execution-order-assignment-read.port';
import { WfmScheduleAssignmentReadPort } from '../../../wfm/ports/wfm-schedule-assignment-read.port';
import {
  resolveSubscriberAccessSetting,
  SUBSCRIBER_ACCESS_SETTINGS,
} from './subscriber-access.config';

/**
 * Alcance «asignados» (ADR-120 D4, SR-10): el usuario tiene una OT activa como técnico asignado
 * (puerto de tasks) o un evento de agenda activo (puerto de wfm) sobre el suscriptor. CRM solo
 * combina los dos puertos y lee su propio `expediente_id`; no lee tablas ajenas.
 */
@Injectable()
export class SubscriberAssignmentScopeService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Optional() private readonly executionOrders?: ExecutionOrderAssignmentReadPort,
    @Optional() private readonly schedule?: WfmScheduleAssignmentReadPort,
    @Optional() private readonly config?: ConfigService,
  ) {}

  async isAssigned(userId: string, subscriberId: string): Promise<boolean> {
    if (!this.executionOrders || !this.schedule) {
      // Falla cerrado: sin los puertos no se puede confirmar la asignación.
      throw new ServiceUnavailableException({
        code: 'ASSIGNMENT_SCOPE_UNAVAILABLE',
        message: 'No se pudo comprobar tu trabajo asignado. Intenta de nuevo.',
      });
    }
    const canonical = subscriberId.toLowerCase();
    if (
      await this.executionOrders.hasActiveAssignment({
        userId,
        subscriberId: canonical,
        blockedMaxAgeHours: this.setting('blockedMaxAgeHours'),
      })
    ) {
      return true;
    }
    return this.schedule.hasActiveEvent({
      userId,
      subscriberId: canonical,
      expedienteId: await this.expedienteIdOf(canonical),
      windowHours: this.setting('eventWindowHours'),
    });
  }

  /** Un evento de instalación puede apuntar solo al expediente del que nació el suscriptor. */
  private async expedienteIdOf(subscriberId: string): Promise<string | null> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const rows = (await runInTenantSchema(this.dataSource, schemaName, (qr) =>
      qr.query(
        `SELECT expediente_id::text AS expediente_id
           FROM subscribers
          WHERE id = $1::uuid AND tenant_id = $2 AND deleted_at IS NULL`,
        [subscriberId, tenantId],
      ),
    )) as Array<{ expediente_id: string | null }>;
    return rows[0]?.expediente_id ?? null;
  }

  private setting(name: 'blockedMaxAgeHours' | 'eventWindowHours'): number {
    return resolveSubscriberAccessSetting(
      name,
      this.config?.get<string | number>(SUBSCRIBER_ACCESS_SETTINGS[name].env),
    );
  }
}
