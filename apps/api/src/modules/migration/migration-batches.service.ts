import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { InjectDataSource } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { runInTenantSchema, summarizeErrorForLog } from '@iwana/db';
import { ENCRYPTED_OBJECT_CONTENT_TYPE, STORAGE_PORT, type StoragePort } from '@iwana/storage';
import {
  AuditAction,
  MIGRATION_IMPORT_LIMITS,
  MIGRATION_IMPORT_QUEUE,
  MIGRATION_IMPORT_SIMULATE_JOB,
  MigrationBatchCountsSchema,
  MigrationBatchRejectionsSchema,
  MigrationPromotionReportSchema,
  MigrationReconciliationReportSchema,
  type MigrationBatchCounts,
  type MigrationBatchReport,
  type MigrationBatchSummary,
  type MigrationCandidateWithheldReason,
  type MigrationPendingValue,
  type MigrationSimulateJob,
  BUSINESS_JOB_REMOVE_ON_FAIL,
} from '@iwana/shared';
import { AuditService } from '../audit/audit.service';
import { deleteBatchObjects } from './migration-batch-objects';
import { MigrationCrypto } from './migration-crypto';
import {
  MigrationTitularDisclosure,
  type MigrationLookupActor,
} from './migration-titular-disclosure';
import {
  MIGRATION_AUDIT_ENTITY,
  MIGRATION_SIMULATE_ATTEMPTS,
  MIGRATION_SIMULATE_BACKOFF_MS,
  initialBatchCounts,
  migrationObjectKey,
  migrationObjectPrefix,
  migrationSimulateJobId,
} from './migration.constants';
import { SafeZipError, hasZipMagic, inspectZip } from './zip/safe-zip-reader';

export interface MigrationTenantScope {
  tenantId: string;
  schemaName: string;
}

export interface UploadedZip {
  originalname?: string;
  mimetype?: string;
  size: number;
  buffer: Buffer;
}

const ALLOWED_ZIP_MIMES = new Set([
  'application/zip',
  'application/x-zip-compressed',
  'application/x-zip',
  'multipart/x-zip',
  'application/octet-stream',
]);

export interface BatchRow {
  id: string;
  source: 'UISP_ZIP';
  status: MigrationBatchSummary['status'];
  counts: unknown;
  rejections: unknown;
  created_by: string;
  created_at: Date | string;
  purge_after: Date | string;
  purged_at: Date | string | null;
  promotion?: unknown;
  reconciliation?: unknown;
}

/** Columnas de `migration_batches` que lee `toSummary`. */
export const BATCH_SUMMARY_COLUMNS = `id, source, status, counts, rejections, created_by, created_at,
  purge_after, purged_at, promotion`;

function iso(value: Date | string): string {
  return (value instanceof Date ? value : new Date(value)).toISOString();
}

const fallbackLogger = new Logger('MigrationBatchesService');

/** Registra (sin PII: solo lote y campo) que un jsonb del lote no cumple su esquema. */
function warnFallback(batchId: string, field: string): void {
  fallbackLogger.warn(
    `[migration] Lote ${batchId}: ${field} no cumple el esquema; se usa el valor por defecto.`,
  );
}

export function parseCounts(value: unknown, batchId?: string): MigrationBatchCounts {
  const parsed = MigrationBatchCountsSchema.safeParse(value);
  if (!parsed.success && batchId) warnFallback(batchId, 'counts');
  return parsed.success ? parsed.data : initialBatchCounts(0);
}

function promotionProcessing(value: unknown): MigrationBatchSummary['promotionProcessing'] {
  if (value === null || value === undefined) return null;
  const parsed = MigrationPromotionReportSchema.safeParse(value);
  return parsed.success ? parsed.data.procesamiento : 'FALLIDO';
}

export function toSummary(row: BatchRow): MigrationBatchSummary {
  const counts = parseCounts(row.counts, row.id);
  return {
    id: row.id,
    source: row.source,
    status: row.status,
    processing: counts.procesamiento,
    promotionProcessing: promotionProcessing(row.promotion),
    filesReceived: counts.archivos.recibidos,
    createdBy: row.created_by,
    createdAt: iso(row.created_at),
    purgeAfter: iso(row.purge_after),
    purgedAt: row.purged_at ? iso(row.purged_at) : null,
  };
}

function zipRejected(index: number, reason: string): BadRequestException {
  return new BadRequestException({
    code: 'MIGRATION_ZIP_REJECTED',
    message: 'Uno de los archivos no es un ZIP de cliente válido.',
    details: { fileIndex: index, reason },
  });
}

/**
 * Lotes de importación (ADR-110 D1, D9): recibe los ZIP, los cifra en storage, crea el lote
 * y encola la simulación en la misma transacción que audita. Consulta lotes e informes.
 */
@Injectable()
export class MigrationBatchesService {
  private readonly logger = new Logger(MigrationBatchesService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(STORAGE_PORT) private readonly storage: StoragePort,
    @InjectQueue(MIGRATION_IMPORT_QUEUE) private readonly queue: Queue,
    private readonly crypto: MigrationCrypto,
    private readonly auditService: AuditService,
    private readonly disclosure: MigrationTitularDisclosure,
  ) {}

  /** Valida tamaño, tipo, firma y estructura de cada ZIP antes de tocar storage. */
  async validateUploads(files: UploadedZip[] | undefined): Promise<UploadedZip[]> {
    if (!files || files.length === 0) {
      throw new BadRequestException({
        code: 'MIGRATION_FILES_REQUIRED',
        message: 'Adjunta al menos un ZIP de cliente.',
      });
    }
    if (files.length > MIGRATION_IMPORT_LIMITS.maxZipsPerBatch) {
      throw new BadRequestException({
        code: 'MIGRATION_TOO_MANY_FILES',
        message: `Un lote admite hasta ${MIGRATION_IMPORT_LIMITS.maxZipsPerBatch} archivos.`,
      });
    }
    const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
    if (totalBytes > MIGRATION_IMPORT_LIMITS.maxBatchBytes) {
      throw new BadRequestException({
        code: 'MIGRATION_BATCH_TOO_LARGE',
        message: 'Los archivos del lote superan el tamaño total permitido.',
      });
    }
    for (const [index, file] of files.entries()) {
      if (file.size <= 0 || file.size > MIGRATION_IMPORT_LIMITS.maxZipBytes) {
        throw new BadRequestException({
          code: 'MIGRATION_FILE_TOO_LARGE',
          message: 'El archivo está vacío o supera el tamaño permitido.',
          details: { fileIndex: index },
        });
      }
      const mime = (file.mimetype ?? '').toLowerCase();
      const name = (file.originalname ?? '').toLowerCase();
      if (!ALLOWED_ZIP_MIMES.has(mime) || !name.endsWith('.zip') || !hasZipMagic(file.buffer)) {
        throw new BadRequestException({
          code: 'MIGRATION_FILE_TYPE_NOT_ALLOWED',
          message: 'Solo se aceptan archivos ZIP exportados desde UISP.',
          details: { fileIndex: index },
        });
      }
      try {
        await inspectZip(file.buffer);
      } catch (error) {
        throw zipRejected(index, error instanceof SafeZipError ? error.code : 'ZIP_INVALIDO');
      }
    }
    return files;
  }

  async createBatch(
    scope: MigrationTenantScope,
    files: UploadedZip[] | undefined,
    actorId: string,
  ): Promise<MigrationBatchSummary> {
    const zips = await this.validateUploads(files);
    const batchId = randomUUID();
    const prefix = migrationObjectPrefix(scope.schemaName, batchId);
    const keys: string[] = [];
    try {
      for (const [index, file] of zips.entries()) {
        const key = migrationObjectKey(prefix, index);
        const encrypted = this.crypto.encryptObject(file.buffer);
        await this.storage.putObject(key, encrypted, {
          contentType: ENCRYPTED_OBJECT_CONTENT_TYPE,
          contentLength: encrypted.length,
        });
        keys.push(key);
      }

      const row = await runInTenantSchema(this.dataSource, scope.schemaName, async (qr) => {
        const [inserted] = (await qr.query(
          `INSERT INTO migration_batches
             (id, tenant_id, source, status, counts, rejections, source_object_key, created_by)
           VALUES ($1, $2, 'UISP_ZIP', 'SIMULADO', $3::jsonb, '{}'::jsonb, $4, $5)
           RETURNING id, source, status, counts, rejections, created_by, created_at,
                     purge_after, purged_at`,
          [
            batchId,
            scope.tenantId,
            JSON.stringify(initialBatchCounts(zips.length)),
            prefix,
            actorId,
          ],
        )) as BatchRow[];
        await this.auditService.logWithin(
          {
            action: AuditAction.CREATE,
            entityType: MIGRATION_AUDIT_ENTITY,
            entityId: batchId,
            userId: actorId,
            tenantId: scope.tenantId,
            schemaName: scope.schemaName,
            newValue: {
              source: 'UISP_ZIP',
              files: zips.length,
              totalBytes: zips.reduce((sum, file) => sum + file.size, 0),
            },
          },
          qr.manager,
        );
        const payload: MigrationSimulateJob = {
          version: 1,
          tenantId: scope.tenantId,
          batchId,
        };
        try {
          // Se encola dentro de la transacción: si falla, se revierte el lote y su auditoría.
          // Si el job corre antes del commit, no encuentra el lote y reintenta (backoff).
          await this.queue.add(MIGRATION_IMPORT_SIMULATE_JOB, payload, {
            jobId: migrationSimulateJobId(batchId),
            attempts: MIGRATION_SIMULATE_ATTEMPTS,
            backoff: { type: 'exponential', delay: MIGRATION_SIMULATE_BACKOFF_MS },
            removeOnComplete: 1_000,
            removeOnFail: BUSINESS_JOB_REMOVE_ON_FAIL, // B(b) familia N: 14 días
          });
        } catch (error) {
          this.logger.error(
            `[migration] No se pudo encolar la simulación del lote ${batchId}: ${summarizeErrorForLog(error)}`,
          );
          throw new ServiceUnavailableException({
            code: 'MIGRATION_ENQUEUE_FAILED',
            message: 'No se pudo iniciar la simulación. Intenta de nuevo.',
          });
        }
        return inserted!;
      });
      return toSummary(row);
    } catch (error) {
      await Promise.all(
        keys.map((key) =>
          Promise.resolve()
            .then(() => this.storage.deleteObject(key))
            .catch(() => undefined),
        ),
      );
      throw error;
    }
  }

  async list(
    scope: MigrationTenantScope,
    page: number,
    limit: number,
    purgeWithinDays?: number,
  ): Promise<{ data: MigrationBatchSummary[]; total: number }> {
    // Por vencer (§3.4): incluye lo ya vencido que la purga diaria aún no ha borrado.
    const expiring = purgeWithinDays !== undefined;
    const params = expiring ? [scope.tenantId, purgeWithinDays] : [scope.tenantId];
    const where = expiring
      ? 'tenant_id = $1 AND purged_at IS NULL AND purge_after <= now() + make_interval(days => $2::int)'
      : 'tenant_id = $1';
    return runInTenantSchema(this.dataSource, scope.schemaName, async (qr) => {
      const rows = (await qr.query(
        `SELECT ${BATCH_SUMMARY_COLUMNS}
           FROM migration_batches
          WHERE ${where}
          ORDER BY ${expiring ? 'purge_after, id' : 'created_at DESC, id DESC'}
          LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, limit, (page - 1) * limit],
      )) as BatchRow[];
      const [{ total }] = (await qr.query(
        `SELECT COUNT(*)::int AS total FROM migration_batches WHERE ${where}`,
        params,
      )) as [{ total: number }];
      return { data: rows.map(toSummary), total };
    });
  }

  /**
   * El informe no revela candidatos de titular (SR2-07): esos salen solo por `pending-mappings`,
   * con `crm.subscribers.lookup`.
   */
  async getReport(scope: MigrationTenantScope, batchId: string): Promise<MigrationBatchReport> {
    const report = await this.readReport(scope, batchId);
    return {
      ...report,
      counts: {
        ...report.counts,
        pendientesEquivalencia: report.counts.pendientesEquivalencia.map(withoutCandidate),
      },
    };
  }

  private async readReport(
    scope: MigrationTenantScope,
    batchId: string,
  ): Promise<MigrationBatchReport> {
    const row = await runInTenantSchema(this.dataSource, scope.schemaName, async (qr) => {
      const rows = (await qr.query(
        `SELECT id, source, status, counts, rejections, created_by, created_at, purge_after,
                purged_at, promotion, reconciliation
           FROM migration_batches WHERE id = $1 AND tenant_id = $2`,
        [batchId, scope.tenantId],
      )) as BatchRow[];
      return rows[0] ?? null;
    });
    if (!row) {
      throw new NotFoundException({
        code: 'MIGRATION_BATCH_NOT_FOUND',
        message: 'El lote no existe.',
      });
    }
    const rejections = MigrationBatchRejectionsSchema.safeParse(row.rejections);
    const promotion = MigrationPromotionReportSchema.safeParse(row.promotion);
    const reconciliation = MigrationReconciliationReportSchema.safeParse(row.reconciliation);
    if (!rejections.success) warnFallback(row.id, 'rejections');
    if (row.promotion !== null && !promotion.success) warnFallback(row.id, 'promotion');
    if (row.reconciliation !== null && !reconciliation.success) {
      warnFallback(row.id, 'reconciliation');
    }
    return {
      ...toSummary(row),
      counts: parseCounts(row.counts),
      rejections: rejections.success ? rejections.data : {},
      promotion: promotion.success ? promotion.data : null,
      reconciliation: reconciliation.success ? reconciliation.data : null,
    };
  }

  /**
   * Valores del lote que siguen sin equivalencia con el catálogo vigente del tenant. El
   * `candidateRef` de un titular revela qué suscriptor coincide por documento (SR2-07): sale solo
   * con `crm.subscribers.lookup`, cada uno consume el contador de SR-12 y se audita como
   * `lookup`; sin la clave, con el contador agotado o sin limitador, ese y los demás salen sin
   * candidato y con `candidateWithheld` (el motivo).
   */
  async pendingMappings(
    scope: MigrationTenantScope,
    batchId: string,
    actor: MigrationLookupActor,
    canLookup: boolean,
  ): Promise<MigrationPendingValue[]> {
    const report = await this.readReport(scope, batchId);
    return runInTenantSchema(this.dataSource, scope.schemaName, async (qr) => {
      const rows = (await qr.query(
        `SELECT kind, external_value FROM migration_mappings
          WHERE tenant_id = $1 AND source_system = 'UISP'`,
        [scope.tenantId],
      )) as Array<{ kind: string; external_value: string }>;
      const mapped = new Set(rows.map((row) => `${row.kind}\u0000${row.external_value}`));
      const pending: MigrationPendingValue[] = [];
      const revealed: string[] = [];
      let withheld: MigrationCandidateWithheldReason | null = canLookup ? null : 'LOOKUP_REQUIRED';
      for (const value of report.counts.pendientesEquivalencia) {
        if (mapped.has(`${value.kind}\u0000${value.externalValue}`)) continue;
        if (value.candidateRef === undefined) {
          pending.push(value);
          continue;
        }
        // atajo: un consumo de Redis por candidato dentro de la transacción tenant (hasta 200 ms
        // cada uno, tope del limitador), y la cuota de 120/h de SR-12 es compartida con la
        // búsqueda del CRM y del portal: cada lectura de esta lista gasta una por titular con
        // candidato. Subir a un consumo por lote si un lote trae decenas de titulares pendientes
        // o si la cuota se agota en uso real.
        withheld ??= await this.disclosure.tryConsume(scope, actor.id);
        if (withheld === null) {
          revealed.push(value.candidateRef);
          pending.push(value);
          continue;
        }
        pending.push({ ...withoutCandidate(value), candidateWithheld: withheld });
      }
      if (revealed.length > 0) {
        await this.disclosure.audit(
          qr.manager,
          scope,
          actor,
          'migration.pending-mappings',
          revealed,
        );
      }
      return pending;
    });
  }

  /**
   * Elimina un lote (ADR-110 v1.4 D16): solo `SIMULADO` con la simulación terminada o
   * `REVERTIDO`. Primero los ZIP cifrados (si falla, el lote queda y se puede reintentar); luego
   * la fila (las intermedias caen en cascada) y la auditoría, en una transacción con bloqueo.
   */
  async deleteBatch(scope: MigrationTenantScope, batchId: string, actorId: string): Promise<void> {
    const read = await runInTenantSchema(this.dataSource, scope.schemaName, (qr) =>
      qr.query(
        `SELECT status, counts, source_object_key FROM migration_batches
          WHERE id = $1 AND tenant_id = $2`,
        [batchId, scope.tenantId],
      ),
    );
    const batch = (
      read as Array<{ status: string; counts: unknown; source_object_key: string | null }>
    )[0];
    if (!batch) throw batchNotFound();
    assertDeletable(batch.status, batch.counts);

    const prefix = batch.source_object_key;
    let files = parseCounts(batch.counts).archivos.recibidos;
    if (prefix) {
      const deleted = await deleteBatchObjects(this.storage, scope.schemaName, {
        id: batchId,
        source_object_key: prefix,
        counts: batch.counts,
      });
      const readable = MigrationBatchCountsSchema.safeParse(batch.counts).success;
      if (deleted === null && !readable) {
        throw new ConflictException({
          code: 'MIGRATION_BATCH_NOT_DELETABLE',
          message: 'No se pueden identificar los archivos del lote. Contacta a soporte.',
        });
      }
      files = deleted ?? files;
    }

    await runInTenantSchema(this.dataSource, scope.schemaName, async (qr) => {
      const locked = (await qr.query(
        `SELECT status, counts FROM migration_batches
          WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
        [batchId, scope.tenantId],
      )) as Array<{ status: string; counts: unknown }>;
      if (!locked[0]) throw batchNotFound();
      assertDeletable(locked[0].status, locked[0].counts);
      await qr.query(`DELETE FROM migration_batches WHERE id = $1 AND tenant_id = $2`, [
        batchId,
        scope.tenantId,
      ]);
      await this.auditService.logWithin(
        {
          action: AuditAction.DELETE,
          entityType: MIGRATION_AUDIT_ENTITY,
          entityId: batchId,
          userId: actorId,
          tenantId: scope.tenantId,
          schemaName: scope.schemaName,
          oldValue: { status: locked[0].status, files },
        },
        qr.manager,
      );
    });
  }
}

/** El resumen también describe al candidato (sus cruces de facturas): sale con él. */
function withoutCandidate(value: MigrationPendingValue): MigrationPendingValue {
  const { candidateRef: _ref, titularSummary: _summary, ...rest } = value;
  return rest;
}

export function batchNotFound(): NotFoundException {
  return new NotFoundException({
    code: 'MIGRATION_BATCH_NOT_FOUND',
    message: 'El lote no existe.',
  });
}

/** D16: se elimina un lote simulado (ya procesado) o revertido; lo demás se revierte primero. */
function assertDeletable(status: string, counts: unknown): void {
  const simulating = status === 'SIMULADO' && parseCounts(counts).procesamiento === 'PENDIENTE';
  if ((status === 'SIMULADO' && !simulating) || status === 'REVERTIDO') return;
  throw new ConflictException({
    code: 'MIGRATION_BATCH_NOT_DELETABLE',
    message: simulating
      ? 'La simulación del lote sigue en curso.'
      : 'Revierte el lote antes de eliminarlo.',
  });
}
