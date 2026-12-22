import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job, UnrecoverableError } from 'bullmq';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { isValidSchemaName, TenantContext } from '@iwana/db';
import {
  CRM_INSTALLATION_VISIT_EVENTS_QUEUE,
  CRM_INSTALLATION_VISIT_JOB_NAME,
  SignedCrmInstallationVisitEventSchema,
  TenantStatus,
  canonicalizeCrmInstallationVisitEvent,
  type SignedCrmInstallationVisitEvent,
} from '@iwana/shared';
import { SanitizeFailedReason } from '../../../common/sanitize-failed-reason.decorator';
import { TenantLifecycleReadPort } from '../../tenant/ports/tenant-lifecycle-read.port';
import {
  InstallationStageSyncService,
  type InstallationStageSyncOutcome,
} from './installation-stage-sync.service';

function readSigningKey(value: unknown, required: boolean): Buffer | null {
  if (typeof value !== 'string' || !value.trim()) {
    if (!required) return null;
    throw new UnrecoverableError('INTERNAL_QUEUE_SIGNING_KEY ausente.');
  }
  const encoded = value.trim();
  const key = Buffer.from(encoded, 'base64');
  if (key.byteLength < 32 || key.toString('base64') !== encoded) {
    throw new UnrecoverableError('INTERNAL_QUEUE_SIGNING_KEY inválida.');
  }
  return key;
}

/** Valida forma y HMAC (clave activa o anterior) antes de confiar en el tenant del mensaje. */
export function verifySignedInstallationVisitEvent(
  candidate: unknown,
  config: ConfigService,
): SignedCrmInstallationVisitEvent {
  const parsed = SignedCrmInstallationVisitEventSchema.safeParse(candidate);
  if (!parsed.success) {
    throw new UnrecoverableError('Aviso de visita de instalación sin firma válida.');
  }
  const signed = parsed.data;
  const canonical = canonicalizeCrmInstallationVisitEvent(signed.tenantId, signed.envelope);
  const provided = Buffer.from(signed.signature, 'hex');
  const keys = [
    readSigningKey(config.get<string>('INTERNAL_QUEUE_SIGNING_KEY'), true),
    readSigningKey(config.get<string>('INTERNAL_QUEUE_SIGNING_KEY_PREVIOUS'), false),
  ].filter((key): key is Buffer => key !== null);
  let matched = false;
  for (const key of keys) {
    const expected = createHmac('sha256', key).update(canonical).digest();
    matched = timingSafeEqual(expected, provided) || matched;
  }
  if (!matched) {
    throw new UnrecoverableError('Firma del aviso de visita de instalación inválida.');
  }
  return signed;
}

/**
 * Consumidor de CRM del cambio de la visita de instalación (spec MOD05 2026-12-21, R6). Productor:
 * relay del outbox de MOD11 en el worker, con jobId = eventId. El tenant sale del registro de
 * empresas tras verificar la firma. Un fallo técnico se reintenta (8 intentos).
 */
@Injectable()
@Processor(CRM_INSTALLATION_VISIT_EVENTS_QUEUE)
export class InstallationVisitEventsProcessor extends WorkerHost {
  private readonly logger = new Logger(InstallationVisitEventsProcessor.name);

  constructor(
    private readonly config: ConfigService,
    @Inject(TenantLifecycleReadPort) private readonly tenants: TenantLifecycleReadPort,
    private readonly stageSync: InstallationStageSyncService,
  ) {
    super();
  }

  @SanitizeFailedReason()
  async process(job: Job<unknown>): Promise<InstallationStageSyncOutcome> {
    if (job.name !== CRM_INSTALLATION_VISIT_JOB_NAME) {
      throw new UnrecoverableError('Trabajo desconocido en la cola de visitas de instalación.');
    }
    const { tenantId, envelope } = verifySignedInstallationVisitEvent(job.data, this.config);
    const tenant = await this.tenants.findTenantLifecycleById(tenantId);
    // Una empresa suspendida sí se procesa: al reactivarla, la etapa debe coincidir con la visita.
    if (
      !tenant ||
      tenant.deletedAt !== null ||
      tenant.status === TenantStatus.MARKED_FOR_DELETION ||
      !isValidSchemaName(tenant.schemaName)
    ) {
      throw new UnrecoverableError('Tenant inexistente o schema inválido.');
    }
    const outcome = await TenantContext.run(
      { tenantId: tenant.id, schemaName: tenant.schemaName, tenantSlug: tenant.slug },
      () => this.stageSync.sync(envelope.expedienteId),
    );
    this.logger.log(
      `[installation-stage] ${outcome} expediente=${envelope.expedienteId} ` +
        `evento=${envelope.eventId} tipo=${envelope.eventType}`,
    );
    return outcome;
  }
}
