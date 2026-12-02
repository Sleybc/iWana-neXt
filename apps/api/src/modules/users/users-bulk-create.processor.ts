import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { summarizeErrorForLog } from '@iwana/db';
import { SanitizeFailedReason } from '../../common/sanitize-failed-reason.decorator';
import { UnrecoverableError, type Job } from 'bullmq';
import {
  USERS_BULK_CREATE_JOB,
  USERS_BULK_CREATE_QUEUE,
  UsersBulkCreateJobPayloadSchema,
  type UsersBulkCreateJobPayload,
} from '@iwana/shared';
import { PlatformActorAuthorityPort } from '../platform-users/ports/platform-actor-authority.port';
import { UsersService } from './users.service';

/**
 * Consumidor del job de alta masiva.
 *
 * Vive en `@iwana/api` (no en worker) porque reutiliza `UsersService.create`
 * (audit, idempotencia, search queue, límites de rol). El payload trae tenant
 * explícito; ALS no se usa. Deuda residual: mover a `@iwana/worker` cuando el
 * alta de usuario se extraiga a un servicio de dominio compartido.
 *
 * ADR-120 SEC-1: el payload se valida con Zod (nunca con cast) y el tipo del actor no se cree
 * por venir en la cola. `platform` solo vale si la plataforma confirma un `SYSTEM_ADMIN` activo;
 * si no, o si falta (job anterior a ADR-120), el actor se trata como del tenant y su categoría
 * se vuelve a comprobar en la base fila a fila. La firma HMAC del job queda para la ola 7.
 */
@Processor(USERS_BULK_CREATE_QUEUE)
export class UsersBulkCreateProcessor extends WorkerHost {
  private readonly logger = new Logger(UsersBulkCreateProcessor.name);

  constructor(
    private readonly usersService: UsersService,
    private readonly platformActors: PlatformActorAuthorityPort,
  ) {
    super();
  }

  @SanitizeFailedReason()
  async process(job: Job<unknown>): Promise<void> {
    if (job.name !== USERS_BULK_CREATE_JOB) {
      this.logger.warn(`Job de bulk users no soportado: ${job.name}`);
      return;
    }

    const jobId = String(job.id);
    const parsed = UsersBulkCreateJobPayloadSchema.safeParse(job.data);
    if (!parsed.success) {
      // Sin PII ni detalle del validador: el job y el resumen seguro del error.
      this.logger.warn(
        `Payload de bulk users inválido job=${jobId}: ${summarizeErrorForLog(parsed.error)}`,
      );
      throw new UnrecoverableError('Payload de alta masiva inválido.');
    }

    const payload: UsersBulkCreateJobPayload = {
      ...parsed.data,
      actorType: await this.resolveActorType(parsed.data),
    };
    this.logger.log(
      `Procesando bulk create job=${jobId} tenant=${payload.tenantId} items=${payload.users.length}`,
    );
    await this.usersService.executeBulkCreateJob(payload, jobId);
  }

  private async resolveActorType(
    payload: UsersBulkCreateJobPayload,
  ): Promise<'tenant' | 'platform'> {
    if (payload.actorType !== 'platform') return 'tenant';
    return (await this.platformActors.isActiveSystemAdmin(payload.actorUserId))
      ? 'platform'
      : 'tenant';
  }
}
