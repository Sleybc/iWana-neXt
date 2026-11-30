import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { runInTenantSchema } from '@iwana/db';
import {
  TENANT_PQR_OPERATOR_CODE_SET_EVENT,
  type TenantPqrOperatorCodeSetEvent,
} from '../../tenant/events/tenant-settings.events';
import { PqrCunService } from '../services/pqr-cun.service';

/** Al fijar el IO, compone los CUN que quedaron pendientes (spec 2026-11-29 §3.1.5). */
@Injectable()
export class PqrOperatorCodeListener {
  private readonly logger = new Logger(PqrOperatorCodeListener.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly pqrCunService: PqrCunService,
  ) {}

  // Sin suprimir errores: el módulo de empresas los registra sin revertir el IO guardado.
  @OnEvent(TENANT_PQR_OPERATOR_CODE_SET_EVENT, { suppressErrors: false })
  async onOperatorCodeSet(event: TenantPqrOperatorCodeSetEvent): Promise<void> {
    const composed = await runInTenantSchema(this.dataSource, event.schemaName, (qr) =>
      this.pqrCunService.composePending(qr.manager, event.tenantId),
    );
    this.logger.log(`[assurance] cun_pending_composed=${composed} tenantId=${event.tenantId}`);
  }
}
