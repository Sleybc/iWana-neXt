import { Injectable, Logger } from '@nestjs/common';
import { summarizeErrorForLog } from '@iwana/db';
import type { MigrationTenantScope } from '../migration-batches.service';
import { MigrationSourceConnectionService } from '../migration-source-connection.service';
import { UispApiClient } from './uisp-api.client';
import {
  MAX_JOBS_READ_PER_BATCH,
  MAX_TICKETS_ACTIVITY_READ_PER_BATCH,
  readJobsById,
  readTicketActivity,
  type UispApiReads,
} from './uisp-client-reads';

/**
 * Lecturas por API de la simulación (ola D, ADR-110 v1.5 D18): tareas de
 * `tickets[].assignedJobIds` y actividad no comentario de cada ticket, con la conexión de D15.
 *
 * Nunca bloquea la simulación: sin conexión o ante cualquier fallo al prepararla devuelve `null`
 * y la simulación sigue como si no hubiera conexión. Registra solo conteos (nunca ids ni valores
 * de la respuesta).
 */
@Injectable()
export class UispApiReadsService {
  private readonly logger = new Logger(UispApiReadsService.name);

  constructor(
    private readonly connections: MigrationSourceConnectionService,
    private readonly client: UispApiClient,
  ) {}

  async load(
    scope: MigrationTenantScope,
    targets: { ticketIds: string[]; jobIds: string[] },
  ): Promise<UispApiReads | null> {
    try {
      const loaded = await this.connections.load(scope);
      if (!loaded) return null;
      // Secuencial: una sola conexión a la vez contra el UISP del cliente.
      const jobs = await readJobsById(this.client, loaded.connection, targets.jobIds, {
        max: MAX_JOBS_READ_PER_BATCH,
      });
      const activity = await readTicketActivity(this.client, loaded.connection, targets.ticketIds, {
        max: MAX_TICKETS_ACTIVITY_READ_PER_BATCH,
      });
      this.logger.log(
        `[migration] Lectura por API (tenant=${scope.tenantId}): tareas leídas=${jobs.jobs.size} fallidas=${jobs.failed.length} truncadas=${jobs.truncated.length}; tickets leídos=${activity.activity.size} fallidos=${activity.failed.length} truncados=${activity.truncated.length}.`,
      );
      return {
        jobs: jobs.jobs,
        activity: activity.activity,
        truncated: jobs.truncated.length + activity.truncated.length,
      };
    } catch (error) {
      this.logger.warn(
        `[migration] No se pudieron leer tareas y actividad de UISP (tenant=${scope.tenantId}): ${summarizeErrorForLog(error)}`,
      );
      return null;
    }
  }
}
