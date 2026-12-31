import { ConflictException, Inject, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, QueryFailedError, type QueryRunner } from 'typeorm';
import { runInTenantSchema, summarizeErrorForLog } from '@iwana/db';
import { STORAGE_PORT, type StoragePort } from '@iwana/storage';
import {
  AuditAction,
  MIGRATION_PURGE_MAX_DAYS,
  MigrationBatchCountsSchema,
  type MigrationBatchSummary,
  type MigrationPurgePostpone,
} from '@iwana/shared';
import { AuditService } from '../audit/audit.service';
import {
  BATCH_SUMMARY_COLUMNS,
  batchNotFound,
  toSummary,
  type BatchRow,
  type MigrationTenantScope,
} from './migration-batches.service';
import {
  MIGRATION_AUDIT_ENTITY,
  MIGRATION_PURGE_BATCH_SIZE,
  MIGRATION_UISP_USERS_AUDIT_ENTITY,
  MIGRATION_UISP_USERS_PENDING_RETENTION_DAYS,
} from './migration.constants';
import { batchBusy, deleteBatchObjects } from './migration-batch-objects';
import { MigrationCrypto } from './migration-crypto';
import { hasErasedTitular, hasRejectedErasedTitular } from './migration-erased-titular';
import type { ResolvedTenant } from './migration-simulation.service';

type LockedBatch = BatchRow & { source_object_key: string | null };

/** Claves de `promotion_meta` que lee la reversión: lo único que sobrevive a la purga. */
const REVERT_META_KEYS = [
  'partyId',
  'partyCreated',
  'mode',
  'subscriberId',
  'linkedExternalId',
  'filled',
  'contactIds',
];

/**
 * Retención de los archivos del lote (ADR-110 v1.6 D10; spec 2026-11-10 §3.4): purga a 30 días,
 * borrado manual y aplazamiento. «Archivos» = ZIP cifrados e intermedias; el lote conserva
 * conteos y motivos (sin PII). Si el borrado de un objeto falla, el lote sigue pendiente y la
 * próxima corrida lo reintenta.
 *
 * De las intermedias solo quedan las filas de titular que la reversión necesita (party creado o
 * complemento), vaciadas: carga cifrada sin datos y `promotion_meta` recortado a ids, campos y
 * HMAC. Las borra la reversión, la supresión del titular o la eliminación del lote.
 */
@Injectable()
export class MigrationPurgeService {
  private readonly logger = new Logger(MigrationPurgeService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(STORAGE_PORT) private readonly storage: StoragePort,
    private readonly auditService: AuditService,
    private readonly crypto: MigrationCrypto,
  ) {}

  /**
   * Purga hasta `MIGRATION_PURGE_BATCH_SIZE` lotes vencidos; devuelve cuántos purgó (las filas de
   * usuarios de UISP no cuentan: el número solo decide si hace falta otra vuelta de lotes).
   */
  async purgeTenant(tenant: ResolvedTenant, now: Date = new Date()): Promise<number> {
    await this.purgePendingUispUsers(tenant, now);
    const candidates = (await runInTenantSchema(this.dataSource, tenant.schemaName, (qr) =>
      qr.query(
        `SELECT id FROM migration_batches
          WHERE tenant_id = $1 AND purged_at IS NULL AND purge_after <= $2
          ORDER BY purge_after, id
          LIMIT $3`,
        [tenant.tenantId, now, MIGRATION_PURGE_BATCH_SIZE],
      ),
    )) as Array<{ id: string }>;

    let purged = 0;
    let failure: unknown;
    for (const { id } of candidates) {
      try {
        const done = await runInTenantSchema(this.dataSource, tenant.schemaName, async (qr) => {
          const batch = await this.lockBatch(qr, tenant, id);
          // Entre la selección y el bloqueo pudieron aplazarlo, borrarlo a mano o eliminarlo.
          if (!batch || batch.purged_at || new Date(batch.purge_after) > now) return false;
          return (await this.purgeLocked(qr, tenant, batch, null)) !== null;
        });
        if (done) purged += 1;
      } catch (error) {
        // Su transacción se revirtió y sigue pendiente; los demás lotes no esperan por él.
        failure ??= error;
        this.logger.warn(`[migration] Lote ${id}: no se purgó (${summarizeErrorForLog(error)}).`);
      }
    }
    // El job falla y se reintenta: solo quedan pendientes los lotes que fallaron.
    if (failure !== undefined) throw failure;
    return purged;
  }

  /** Borrado manual (§3.4): solo un lote ya importado; los demás se eliminan con D16. */
  async purgeFiles(
    scope: MigrationTenantScope,
    batchId: string,
    actorId: string,
  ): Promise<MigrationBatchSummary> {
    return runInTenantSchema(this.dataSource, scope.schemaName, async (qr) => {
      const batch = this.assertPending(await this.lockBatch(qr, scope, batchId));
      if (batch.status !== 'PROMOVIDO' && batch.status !== 'CONCILIADO') {
        throw new ConflictException({
          code: 'MIGRATION_BATCH_FILES_NOT_PURGEABLE',
          message: 'Solo se borran los archivos de un lote promovido o conciliado.',
        });
      }
      const purged = await this.purgeLocked(qr, scope, batch, actorId);
      if (!purged) {
        throw new ConflictException({
          code: 'MIGRATION_BATCH_FILES_NOT_PURGEABLE',
          message: 'Los archivos del lote no se pueden borrar. Contacta a soporte.',
        });
      }
      return toSummary(purged);
    });
  }

  /**
   * Aplaza el borrado automático (§3.4): suma días a la fecha vigente, o a hoy si ya venció, sin
   * pasar de `MIGRATION_PURGE_MAX_DAYS` desde la creación del lote.
   */
  async postponePurge(
    scope: MigrationTenantScope,
    batchId: string,
    input: MigrationPurgePostpone,
    actorId: string,
  ): Promise<MigrationBatchSummary> {
    return runInTenantSchema(this.dataSource, scope.schemaName, async (qr) => {
      const batch = this.assertPending(await this.lockBatch(qr, scope, batchId));
      if (!MigrationBatchCountsSchema.safeParse(batch.counts).success) {
        // Sin conteos no se puede descartar un titular suprimido, pero tampoco afirmarlo.
        throw new ConflictException({
          code: 'MIGRATION_BATCH_FILES_NOT_PURGEABLE',
          message: 'No se pueden leer los datos del lote: el borrado de sus archivos no se aplaza.',
        });
      }
      if (
        (await hasErasedTitular(qr, scope.tenantId, batchId, batch.counts)) ||
        (await hasRejectedErasedTitular(qr, scope.tenantId, batchId))
      ) {
        throw new ConflictException({
          code: 'MIGRATION_BATCH_ERASURE_PENDING',
          message:
            'El lote tiene datos de un titular suprimido: el borrado de sus archivos no se puede aplazar.',
        });
      }
      const [[updated]] = (await qr.query(
        `UPDATE migration_batches
            SET purge_after = GREATEST(purge_after, now()) + make_interval(days => $3::int),
                updated_at = now()
          WHERE id = $1 AND tenant_id = $2
            AND GREATEST(purge_after, now()) + make_interval(days => $3::int)
                <= created_at + make_interval(days => $4::int)
          RETURNING ${BATCH_SUMMARY_COLUMNS}`,
        [batchId, scope.tenantId, input.days, MIGRATION_PURGE_MAX_DAYS],
      )) as [BatchRow[], number];
      if (!updated) {
        throw new ConflictException({
          code: 'MIGRATION_BATCH_POSTPONE_LIMIT',
          message: `El borrado no se puede aplazar más de ${MIGRATION_PURGE_MAX_DAYS} días desde la creación del lote.`,
        });
      }
      const summary = toSummary(updated);
      await this.auditService.logWithin(
        {
          action: AuditAction.UPDATE,
          entityType: MIGRATION_AUDIT_ENTITY,
          entityId: batchId,
          userId: actorId,
          tenantId: scope.tenantId,
          schemaName: scope.schemaName,
          oldValue: { purgeAfter: toSummary(batch).purgeAfter },
          newValue: {
            action: 'APLAZAR_BORRADO',
            purgeAfter: summary.purgeAfter,
            motivo: input.reason,
          },
        },
        qr.manager,
      );
      return summary;
    });
  }

  /**
   * Exclusión por lote: purga, borrado manual y aplazamiento deciden solo con lo que leen bajo
   * este bloqueo, el mismo que toman promover, conciliar, «Actualizar autores» y revertir. La
   * espera tiene tope para no retener conexiones; quien llama puede reintentar.
   */
  private async lockBatch(
    qr: QueryRunner,
    scope: MigrationTenantScope,
    batchId: string,
  ): Promise<LockedBatch | undefined> {
    await qr.query(`SET LOCAL lock_timeout = '5s'`);
    try {
      const rows = (await qr.query(
        `SELECT ${BATCH_SUMMARY_COLUMNS}, source_object_key FROM migration_batches
          WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
        [batchId, scope.tenantId],
      )) as LockedBatch[];
      return rows[0];
    } catch (error) {
      const cause = error instanceof QueryFailedError ? error.driverError : null;
      if ((cause as { code?: unknown } | null)?.code !== '55P03') throw error;
      throw batchBusy(
        'Hay otra operación en curso sobre este lote. Intenta de nuevo en un momento.',
      );
    }
  }

  private assertPending(batch: LockedBatch | undefined): LockedBatch {
    if (!batch) throw batchNotFound();
    if (batch.purged_at) {
      throw new ConflictException({
        code: 'MIGRATION_BATCH_PURGED',
        message: 'Los archivos del lote ya se borraron.',
      });
    }
    return batch;
  }

  /**
   * Paso común de la purga y del borrado manual, con la fila bloqueada por el llamador. El
   * storage se borra dentro de la transacción: si falla o agota su tiempo, se revierte y el lote
   * sigue pendiente. Devuelve `null`, sin tocar nada, si sus archivos no se pueden identificar.
   */
  private async purgeLocked(
    qr: QueryRunner,
    scope: MigrationTenantScope,
    batch: LockedBatch,
    actorId: string | null,
  ): Promise<BatchRow | null> {
    if (batch.source_object_key) {
      const { id, source_object_key, counts } = batch;
      const deleted = await deleteBatchObjects(this.storage, scope.schemaName, {
        id,
        source_object_key,
        counts,
      });
      if (deleted === null) return null;
    }
    const [kept] = (await qr.query(
      `UPDATE migration_staging_records
          SET payload_encrypted = $3,
              promotion_meta = (SELECT jsonb_object_agg(meta.key, meta.value)
                                  FROM jsonb_each(promotion_meta) AS meta
                                 WHERE meta.key = ANY($4::text[])),
              updated_at = now()
        WHERE batch_id = $1 AND tenant_id = $2 AND entity = 'SUSCRIPTOR' AND status = 'PROMOVIDO'
          AND ((promotion_meta->>'partyCreated')::boolean IS TRUE
               OR promotion_meta->>'mode' = 'COMPLEMENTO')
        RETURNING id`,
      [batch.id, scope.tenantId, this.crypto.encryptPayload({ derived: {} }), REVERT_META_KEYS],
    )) as [Array<{ id: string }>, number];
    const [, stagingRowsDeleted] = (await qr.query(
      `DELETE FROM migration_staging_records
        WHERE batch_id = $1 AND tenant_id = $2 AND NOT (id = ANY($3::uuid[]))`,
      [batch.id, scope.tenantId, kept.map((row) => row.id)],
    )) as [unknown[], number];
    const [[updated]] = (await qr.query(
      `UPDATE migration_batches
          SET purged_at = now(), source_object_key = NULL, updated_at = now()
        WHERE id = $1 AND tenant_id = $2
        RETURNING ${BATCH_SUMMARY_COLUMNS}`,
      [batch.id, scope.tenantId],
    )) as [BatchRow[], number];
    await this.auditService.logWithin(
      {
        action: AuditAction.UPDATE,
        entityType: MIGRATION_AUDIT_ENTITY,
        entityId: batch.id,
        userId: actorId,
        tenantId: scope.tenantId,
        schemaName: scope.schemaName,
        newValue: {
          ...(actorId ? { action: 'BORRAR_ARCHIVOS' } : {}),
          purged: true,
          stagingRowsDeleted,
          stagingRowsKept: kept.length,
        },
      },
      qr.manager,
    );
    return updated!;
  }

  /**
   * Filas de revisión de usuarios de UISP sin resolver cuya última lectura (o alta, si nunca se
   * leyó) tiene más de 30 días: se borran con su nombre y correo (spec «usuarios» §4, D10). Las
   * resueltas ya no guardan PII (CHECK de la 211) y se conservan. Auditoría solo con el conteo.
   */
  private async purgePendingUispUsers(tenant: ResolvedTenant, now: Date): Promise<void> {
    const cutoff = new Date(
      now.getTime() - MIGRATION_UISP_USERS_PENDING_RETENTION_DAYS * 86_400_000,
    );
    await runInTenantSchema(this.dataSource, tenant.schemaName, async (qr) => {
      const result = (await qr.query(
        `DELETE FROM migration_uisp_users
          WHERE tenant_id = $1 AND status = 'PENDIENTE'
            AND COALESCE(last_fetched_at, created_at) <= $2
          RETURNING id`,
        [tenant.tenantId, cutoff],
      )) as [unknown[], number] | unknown[];
      const deleted =
        Array.isArray(result) && typeof result[1] === 'number' ? result[1] : result.length;
      if (deleted === 0) return;
      await this.auditService.logWithin(
        {
          action: AuditAction.DELETE,
          entityType: MIGRATION_UISP_USERS_AUDIT_ENTITY,
          entityId: tenant.tenantId,
          userId: null,
          tenantId: tenant.tenantId,
          schemaName: tenant.schemaName,
          newValue: { retencion: 'PENDIENTE_30_DIAS', filasBorradas: deleted },
        },
        qr.manager,
      );
      this.logger.log(
        `[migration] Usuarios de UISP pendientes purgados por retención (tenant=${tenant.tenantId}, filas=${deleted}).`,
      );
    });
  }
}
