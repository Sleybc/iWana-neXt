import { InjectQueue } from '@nestjs/bullmq';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { summarizeErrorForLog, TenantContext } from '@iwana/db';
import type {
  AnonymizeRetentionCase,
  ListRetentionCasesQuery,
  RetentionCase,
  RetentionCaseErrorCode,
  RetentionCaseList,
  RetentionCaseResult,
  RetentionCaseSection,
  RetentionCaseType,
} from '@iwana/shared';
import type { Queue } from 'bullmq';
import { DataSource, type EntityManager } from 'typeorm';
import { withPrivacyTenant } from '../ports/privacy-tenant-query';
import { ISubscriberLinkReadPort } from '../requests/ports/subscriber-link-read.port';
import { RETENTION_EXPIRY_QUEUE, RETENTION_EXPIRY_TENANT_JOB } from './retention-expiry.constants';
import {
  RETENTION_EXPIRY_RULES_VERSION,
  RetentionAuditError,
  RetentionExpiryService,
  type RetentionCaseDecision,
} from './retention-expiry.service';

/** La cola no detiene la lista: pasado este tiempo el estado de la revisión es desconocido. */
const QUEUE_TIMEOUT_MS = 1_500;

const SECTION_SQL: Record<RetentionCaseSection, { states: string; order: string }> = {
  pending: { states: `('PENDING')`, order: 'l.eligible_on, l.id' },
  review: { states: `('ATTENTION_REQUIRED', 'FAILED')`, order: 'l.started_at, l.id' },
};

const TYPE_SQL: Record<RetentionCaseType, string> = {
  TITULAR: `l.tipo = 'TITULAR' AND l.request_id IS NOT NULL`,
  PROSPECT: `l.tipo = 'TITULAR' AND l.request_id IS NULL`,
  REQUEST: `l.tipo = 'REQUEST'`,
};

/** Traslado cuyo destino sigue sin clasificar: al minimizar se conserva y se crea la tarea. */
const UNCLASSIFIED_TRANSFER_SQL = `l.tipo = 'REQUEST' AND EXISTS (
  SELECT 1 FROM data_subject_requests r
   WHERE r.id = l.target_id AND r.transferred_to IS NOT NULL
     AND COALESCE(r.transfer_destination_kind, 'UNCLASSIFIED') = 'UNCLASSIFIED')`;

const MESSAGES: Record<RetentionCaseErrorCode, string> = {
  RETENTION_REASON_NOT_ALLOWED: 'Ese motivo no aplica a este caso. Elige otro.',
  RETENTION_CASE_NOT_FOUND: 'Este caso ya no está en la lista. No se cambió ningún dato.',
  RETENTION_ALREADY_DONE: 'Otra persona ya resolvió este caso.',
  RETENTION_DUTY_APPEARED:
    'Ahora hay un deber de conservación vigente. No se borró nada. El caso salió de la lista.',
  RETENTION_NOT_DUE: 'El caso cambió y ya no cumple el plazo. No se borró nada.',
  RETENTION_REVIEW_REQUIRED: 'Apareció una duda. No se borró nada. El caso pasó a «En revisión».',
  RETENTION_CASE_IN_USE: 'Otra persona está usando estos registros. Inténtalo en unos minutos.',
  RETENTION_REVIEW_RUNNING: 'La revisión diaria está en ejecución. Inténtalo en unos minutos.',
  RETENTION_ATTEMPT_FAILED:
    'No se completó la operación y el caso quedó en «En revisión». Es posible que algún archivo adjunto ya se haya eliminado. Vuelve a intentarlo.',
  RETENTION_AUDIT_UNAVAILABLE:
    'No fue posible dejar constancia de la acción, así que no se ejecutó.',
};

const EXCEPTIONS = {
  RETENTION_REASON_NOT_ALLOWED: BadRequestException,
  RETENTION_CASE_NOT_FOUND: NotFoundException,
  RETENTION_ALREADY_DONE: ConflictException,
  RETENTION_DUTY_APPEARED: ConflictException,
  RETENTION_NOT_DUE: ConflictException,
  RETENTION_REVIEW_REQUIRED: ConflictException,
  RETENTION_CASE_IN_USE: ConflictException,
  RETENTION_REVIEW_RUNNING: ConflictException,
  RETENTION_ATTEMPT_FAILED: InternalServerErrorException,
  RETENTION_AUDIT_UNAVAILABLE: ServiceUnavailableException,
} as const;

interface LedgerRow {
  id: string;
  tipo: 'TITULAR' | 'REQUEST';
  target_id: string;
  request_id: string | null;
  eligible_on: string;
  started_at: Date | string;
  estado: RetentionCase['status'];
  reason_code: RetentionCase['reviewReason'];
  unclassified: boolean;
}

function caseError(code: RetentionCaseErrorCode, extra: Record<string, unknown> = {}): Error {
  return new EXCEPTIONS[code]({ code, message: MESSAGES[code], ...extra });
}

/** Lista de vencimientos que esperan a una persona y su decisión, caso por caso. */
@Injectable()
export class RetentionExpiryCasesService {
  private readonly logger = new Logger(RetentionExpiryCasesService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectQueue(RETENTION_EXPIRY_QUEUE) private readonly queue: Queue,
    private readonly expiryService: RetentionExpiryService,
    private readonly subscriberPort: ISubscriberLinkReadPort,
  ) {}

  async list(query: ListRetentionCasesQuery): Promise<RetentionCaseList> {
    const data = await withPrivacyTenant(this.dataSource, (manager) => this.read(manager, query));
    return { ...data, dailyReview: await this.dailyReview() };
  }

  async anonymize(
    caseId: string,
    input: AnonymizeRetentionCase,
    actorId: string,
  ): Promise<RetentionCaseResult> {
    let decision: RetentionCaseDecision;
    try {
      decision = await withPrivacyTenant(this.dataSource, (manager) =>
        this.expiryService.decideCase(manager, { caseId, actorId, reason: input.reason }),
      );
    } catch (error) {
      if (!(error instanceof RetentionAuditError)) throw error;
      this.logger.error(`Sin constancia de la decisión: ${summarizeErrorForLog(error)}`);
      throw caseError('RETENTION_AUDIT_UNAVAILABLE');
    }
    // La respuesta de rechazo sale con la transacción ya confirmada: la anotación se conserva.
    if (!decision.ok)
      throw caseError(
        decision.code,
        decision.reviewReason ? { reviewReason: decision.reviewReason } : {},
      );
    return {
      id: caseId,
      status: 'COMPLETE',
      transferClassificationPending: decision.transferClassificationPending,
    };
  }

  private async read(
    manager: EntityManager,
    { section, type, page, limit }: ListRetentionCasesQuery,
  ): Promise<Omit<RetentionCaseList, 'dailyReview'>> {
    const { states, order } = SECTION_SQL[section];
    const where = `l.rules_version = $1 AND l.estado IN ${states}${
      type ? ` AND ${TYPE_SQL[type]}` : ''
    }`;
    const counts = (await manager.query(
      `SELECT count(*) FILTER (WHERE l.estado = 'PENDING')::int AS pending,
              count(*) FILTER (WHERE l.estado IN ('ATTENTION_REQUIRED', 'FAILED'))::int AS review,
              count(*) FILTER (WHERE l.estado <> 'COMPLETE' AND ${UNCLASSIFIED_TRANSFER_SQL})::int
                AS unclassified
         FROM privacy_retention_expiry_runs l WHERE l.rules_version = $1`,
      [RETENTION_EXPIRY_RULES_VERSION],
    )) as Array<{ pending: number; review: number; unclassified: number }>;
    const total = (await manager.query(
      `SELECT count(*)::int AS total FROM privacy_retention_expiry_runs l WHERE ${where}`,
      [RETENTION_EXPIRY_RULES_VERSION],
    )) as Array<{ total: number }>;
    const rows = (await manager.query(
      `SELECT l.id::text AS id, l.tipo, l.target_id::text AS target_id,
              l.request_id::text AS request_id, l.eligible_on::text AS eligible_on,
              l.started_at, l.estado, l.reason_code,
              (${UNCLASSIFIED_TRANSFER_SQL}) AS unclassified
         FROM privacy_retention_expiry_runs l WHERE ${where}
        ORDER BY ${order} LIMIT $2 OFFSET $3`,
      [RETENTION_EXPIRY_RULES_VERSION, limit, (page - 1) * limit],
    )) as LedgerRow[];
    const typeOf = (row: LedgerRow): RetentionCaseType =>
      row.tipo === 'REQUEST' ? 'REQUEST' : row.request_id ? 'TITULAR' : 'PROSPECT';
    const subscribers = await this.subscriberPort.findSubscriberIds(
      rows.filter((row) => typeOf(row) === 'TITULAR').map((row) => row.target_id),
      { manager },
    );
    return {
      items: rows.map((row) => {
        const rowType = typeOf(row);
        return {
          id: row.id,
          type: rowType,
          targetId: row.target_id,
          requestId: rowType === 'REQUEST' ? row.target_id : row.request_id,
          subscriberId: rowType === 'TITULAR' ? (subscribers.get(row.target_id) ?? null) : null,
          eligibleOn: row.eligible_on,
          listedAt: new Date(row.started_at).toISOString(),
          status: row.estado,
          reviewReason: row.reason_code,
          transferUnclassified: row.unclassified,
        };
      }),
      page,
      limit,
      total: total[0]?.total ?? 0,
      counts: {
        pending: counts[0]?.pending ?? 0,
        review: counts[0]?.review ?? 0,
        unclassifiedTransfers: counts[0]?.unclassified ?? 0,
      },
    };
  }

  /** De mejor esfuerzo: la cola conserva pocos trabajos terminados y puede no estar disponible. */
  private async dailyReview(): Promise<RetentionCaseList['dailyReview']> {
    const unknown = { state: 'UNKNOWN', lastRunAt: null } as const;
    const { tenantId } = TenantContext.getOrThrow();
    let timer: NodeJS.Timeout | undefined;
    try {
      const read = Promise.all(
        (
          [
            ['active', 'waiting', 'delayed', 'prioritized', 'paused'],
            ['completed'],
            ['failed'],
          ] as const
        ).map(async (states) =>
          (await this.queue.getJobs([...states])).filter(
            (job) =>
              job?.name === RETENTION_EXPIRY_TENANT_JOB &&
              (job.data as { tenantId?: unknown } | undefined)?.tenantId === tenantId,
          ),
        ),
      );
      const timeout = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('Queue timeout')), QUEUE_TIMEOUT_MS);
      });
      const [running = [], completed = [], failed = []] = await Promise.race([read, timeout]);
      const finished = [
        ...completed.map((job) => ({ at: job.finishedOn ?? 0, failed: false })),
        ...failed.map((job) => ({ at: job.finishedOn ?? 0, failed: true })),
      ]
        .filter((job) => job.at > 0)
        .sort((a, b) => b.at - a.at);
      const last = finished[0];
      const lastRunAt = last ? new Date(last.at).toISOString() : null;
      if (running.length > 0) return { state: 'RUNNING', lastRunAt };
      if (!last) return unknown;
      return { state: last.failed ? 'FAILED' : 'IDLE', lastRunAt };
    } catch (error) {
      this.logger.warn(`No se pudo leer la cola de la revisión: ${summarizeErrorForLog(error)}`);
      return unknown;
    } finally {
      clearTimeout(timer);
    }
  }
}
