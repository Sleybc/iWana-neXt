import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { SupportTicket, runInTenantSchema } from '@iwana/db';
import {
  COMPANY_SATURDAY_CHANGED_EVENT,
  type CompanySaturdayChangedEvent,
} from '../../organization/events/company-business-hours.events';
import { PqrBusinessDaysReadPort } from '../../organization/ports/pqr-business-days-read.port';
import {
  OPEN_PQR_WHERE,
  PqrDeadlineShortenService,
} from '../services/pqr-deadline-shorten.service';

/**
 * Al cambiar el sábado hábil de la empresa, recalcula el plazo de las PQR abiertas y se queda con
 * el menor: un plazo en curso nunca se alarga (spec 2026-11-29 §3.7, punto 4).
 */
@Injectable()
export class PqrBusinessDaysListener {
  private readonly logger = new Logger(PqrBusinessDaysListener.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly pqrBusinessDays: PqrBusinessDaysReadPort,
    private readonly deadlineShorten: PqrDeadlineShortenService,
  ) {}

  // Sin suprimir errores: el módulo de organización los registra sin revertir el horario guardado.
  @OnEvent(COMPANY_SATURDAY_CHANGED_EVENT, { suppressErrors: false })
  async onSaturdayChanged(event: CompanySaturdayChangedEvent): Promise<void> {
    const { tenantId, schemaName } = event;
    const calendar = {
      saturdayIsBusinessDay: await this.pqrBusinessDays.isSaturdayBusinessDay({
        tenantId,
        schemaName,
      }),
    };

    const shortened = await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const open = await qr.manager.find(SupportTicket, {
        where: { ...OPEN_PQR_WHERE, tenantId },
        order: { id: 'ASC' },
        lock: { mode: 'pessimistic_write' },
      });

      let count = 0;
      for (const ticket of open) {
        if (await this.deadlineShorten.shortenWithManager(qr.manager, ticket, calendar)) count += 1;
      }
      return count;
    });

    this.logger.log(`[assurance] pqr_deadlines_shortened=${shortened} tenantId=${tenantId}`);
  }
}
