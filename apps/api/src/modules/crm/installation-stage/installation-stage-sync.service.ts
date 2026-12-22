import { HttpException, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { runInTenantSchema, summarizeErrorForLog, TenantContext } from '@iwana/db';
import { ExpedienteStatus } from '@iwana/shared';
import {
  type InstallationVisitProgress,
  WfmInstallationVisitReadPort,
} from '../../wfm/ports/wfm-installation-visit-read.port';
import { INSTALLATION_STAGE_SYSTEM_ACTOR } from '../expedientes/crm-system-actor';
import { ExpedienteService } from '../expedientes/expediente.service';
import {
  INSTALLATION_VISIT_SCHEDULED_REASON,
  installationVisitReturnReason,
} from '../expedientes/installation-visit-reason';

/** Decisiones por aviso: aplicar, comprobar y margen para que otra escritura se cruce. */
const MAX_DECISIONS = 5;

export type InstallationStageSyncOutcome =
  | 'SCHEDULED'
  | 'RETURNED'
  | 'NO_CHANGE'
  | 'NOT_FOUND'
  | 'REJECTED';

interface StageChange {
  targetStatus: ExpedienteStatus.INSTALACION_AGENDADA | ExpedienteStatus.LISTO_PARA_INSTALACION;
  reason: string;
}

/** Etapa que corresponde al estado real de la visita, o `null` si no hay nada que mover (R6). */
export function decideInstallationStage(
  status: ExpedienteStatus,
  visit: InstallationVisitProgress,
): StageChange | null {
  if (status === ExpedienteStatus.LISTO_PARA_INSTALACION && visit.state === 'ACTIVE') {
    return {
      targetStatus: ExpedienteStatus.INSTALACION_AGENDADA,
      reason: INSTALLATION_VISIT_SCHEDULED_REASON,
    };
  }
  if (
    status === ExpedienteStatus.INSTALACION_AGENDADA &&
    visit.state === 'NONE' &&
    visit.lastOutcome !== null &&
    // La instalación ejecutada la cierra MOD13 al activar el servicio.
    visit.lastOutcome.result !== 'EXECUTED'
  ) {
    return {
      targetStatus: ExpedienteStatus.LISTO_PARA_INSTALACION,
      reason: installationVisitReturnReason(visit.lastOutcome),
    };
  }
  return null;
}

/**
 * Lleva la etapa de la oportunidad al estado real de su visita de instalación. El aviso solo
 * dispara la relectura: repetido, tardío o desordenado, el resultado es el mismo. La visita se lee
 * sin bloquear la oportunidad, así que tras cada cambio se decide otra vez hasta que no haya nada
 * que mover: quien escribe de último comprueba con una lectura posterior a su escritura.
 */
@Injectable()
export class InstallationStageSyncService {
  private readonly logger = new Logger(InstallationStageSyncService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly installationVisits: WfmInstallationVisitReadPort,
    private readonly expedienteService: ExpedienteService,
  ) {}

  async sync(expedienteId: string): Promise<InstallationStageSyncOutcome> {
    let outcome: InstallationStageSyncOutcome = 'NO_CHANGE';
    for (let attempt = 1; attempt <= MAX_DECISIONS; attempt += 1) {
      const status = await this.readStatus(expedienteId);
      if (!status) return 'NOT_FOUND';
      if (
        status !== ExpedienteStatus.LISTO_PARA_INSTALACION &&
        status !== ExpedienteStatus.INSTALACION_AGENDADA
      ) {
        return outcome;
      }
      const change = decideInstallationStage(
        status,
        await this.installationVisits.getInstallationVisitProgress(expedienteId),
      );
      if (!change) return outcome;

      try {
        await this.expedienteService.transitionStatus(
          expedienteId,
          change,
          INSTALLATION_STAGE_SYSTEM_ACTOR,
          { expectedStatus: status },
        );
        outcome =
          change.targetStatus === ExpedienteStatus.INSTALACION_AGENDADA ? 'SCHEDULED' : 'RETURNED';
      } catch (error) {
        const code = errorCode(error);
        if (code === 'EXPEDIENTE_CHANGED') continue;
        // Una regla de CRM lo impide (p. ej. sin autorización de datos): reintentar no la cambia.
        if (error instanceof HttpException && error.getStatus() < 500) {
          // El código de dominio vive en la respuesta de la excepción, no en ella.
          this.logger.warn(
            `[installation-stage] Etapa sin mover expediente=${expedienteId} ` +
              `destino=${change.targetStatus} ${summarizeErrorForLog(error.getResponse())}`,
          );
          return 'REJECTED';
        }
        throw error;
      }
    }
    throw new Error('La etapa no se estabilizó con su visita de instalación.');
  }

  private async readStatus(expedienteId: string): Promise<ExpedienteStatus | null> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const rows = (await runInTenantSchema(this.dataSource, schemaName, (qr) =>
      qr.query(
        `SELECT status FROM expediente_records
          WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL`,
        [tenantId, expedienteId],
      ),
    )) as Array<{ status: ExpedienteStatus }>;
    return rows[0]?.status ?? null;
  }
}

function errorCode(error: unknown): string | undefined {
  if (!(error instanceof HttpException)) return undefined;
  const response = error.getResponse();
  const code =
    typeof response === 'object' && response !== null
      ? (response as { code?: unknown }).code
      : undefined;
  return typeof code === 'string' ? code : undefined;
}
