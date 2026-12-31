import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TenantContext } from '@iwana/db';
import type { QueryRunner } from 'typeorm';
import { decryptAes256Gcm } from '../../../common/crypto/aes-gcm.util';
import { hashDocumentNumber } from '../../../common/crypto/hash-document.util';
import {
  loadErasureKeys,
  normalizeErasureRows,
  type ErasureKeys,
} from '../../crm/privacy-adapters/titular-erasure/titular-erasure-sql';
import type {
  TitularErasureParticipant,
  TitularErasureScope,
  TitularErasureTableResult,
} from '../../crm/privacy-adapters/titular-erasure/titular-erasure.types';

type CountRow = { count: number | string };

interface StagingRow {
  id: string;
  batch_id: string;
  payload_encrypted: string;
}

type OwnerRow = StagingRow & { external_id: string; known: boolean };

/**
 * Supresión del titular en las intermedias de la importación (ADR-110 D10; hallazgo H2 de
 * sec-eng). Borra sus filas de `migration_staging_records` en todos los lotes, también en los ya
 * purgados (solo conservan la fila vaciada que usa la reversión, reconocible por lo promovido o
 * por su `external_id`) y donde se rechazó o aún no se promueve: la del suscriptor, reconocida
 * por lo promovido, por su `external_id` o por el HMAC de su documento (los dos últimos los
 * publica CRM en `relatedIds` antes de anularlos), y las de sus dependientes (`clientExternalId`
 * dentro de la carga cifrada, que se descifra solo para comparar). Además adelanta la purga de los
 * lotes afectados
 * (`purge_after` → ahora): el barrido diario borra sus ZIP cifrados en la siguiente corrida
 * (03:30 Bogotá). El ZIP no se borra aquí porque la supresión es transaccional y el borrado en
 * storage no se puede deshacer. Hasta entonces el ZIP conserva al titular; `hasErasedTitular`
 * impide promover el lote, reconstruir sus intermedias y aplazar su borrado.
 *
 * Una carga dependiente que no se puede descifrar con la clave activa ni la previa se trata como
 * del titular (se borra) en los lotes afectados: no se puede demostrar que no lo sea y ya es
 * ilegible. Una de `SUSCRIPTOR` solo se reconoce por sus identificadores y se avisa en el log.
 *
 * atajo: un lote sin intermedias (simulación pendiente o fallida) no se puede cruzar; subir a leer
 * sus ZIP si deja de bastar con la purga a 30 días.
 */
@Injectable()
export class MigrationTitularErasureParticipant implements TitularErasureParticipant {
  private readonly logger = new Logger(MigrationTitularErasureParticipant.name);

  constructor(@Optional() private readonly config?: ConfigService) {}

  async plan(scope: TitularErasureScope, qr: QueryRunner): Promise<TitularErasureTableResult[]> {
    return this.run(scope, qr, 'dry-run');
  }

  async apply(
    scope: TitularErasureScope,
    qr: QueryRunner,
    mode: 'dry-run' | 'apply',
  ): Promise<TitularErasureTableResult[]> {
    return this.run(scope, qr, mode);
  }

  private async run(
    scope: TitularErasureScope,
    qr: QueryRunner,
    mode: 'dry-run' | 'apply',
  ): Promise<TitularErasureTableResult[]> {
    const subscriberIds = [...new Set(scope.subscriberIds)];
    const externalIds = scope.relatedIds?.subscriberExternalIds ?? [];
    const documentHmacs = new Set(scope.relatedIds?.titularDocumentHmacs);
    const known = subscriberIds.length + externalIds.length + documentHmacs.size > 0;
    if (!known || !(await this.tablesExist(qr))) return this.emptyResults();
    const tenantId = TenantContext.getOrThrow().tenantId;
    const keys = this.keys(scope);
    const findOwners = () =>
      this.findOwners(qr, tenantId, keys, subscriberIds, externalIds, documentHmacs);

    let owners = await findOwners();
    if (owners.length === 0) return this.emptyResults();
    const batchIds = [...new Set(owners.map((row) => row.batch_id))];
    if (mode === 'apply') {
      // Lote antes que intermedias, como la purga y la promoción: evita un interbloqueo. Se relee
      // bajo el bloqueo: revalidar un lote reemplaza sus intermedias por otras con otro id.
      await qr.query(
        `SELECT id FROM migration_batches
          WHERE tenant_id = $1::uuid AND id = ANY($2::uuid[]) ORDER BY id FOR UPDATE`,
        [tenantId, batchIds],
      );
      owners = (await findOwners()).filter((row) => batchIds.includes(row.batch_id));
    }

    const ownerKeys = new Set(owners.map((row) => `${row.batch_id}|${row.external_id}`));
    const targetIds = new Set(owners.map((row) => row.id));
    const dependents = (await qr.query(
      `SELECT id::text, batch_id::text, payload_encrypted
         FROM migration_staging_records
        WHERE tenant_id = $1::uuid AND batch_id = ANY($2::uuid[]) AND entity <> 'SUSCRIPTOR'`,
      [tenantId, batchIds],
    )) as StagingRow[];
    for (const row of dependents) {
      const owner = this.derived(row.payload_encrypted, keys)?.['clientExternalId'];
      if (typeof owner !== 'string' || ownerKeys.has(`${row.batch_id}|${owner}`)) {
        targetIds.add(row.id);
      }
    }
    const ids = [...targetIds];

    const pendingBatches = await this.count(
      qr,
      `SELECT COUNT(*)::int AS count FROM migration_batches
        WHERE tenant_id = $1::uuid AND id = ANY($2::uuid[]) AND purged_at IS NULL
          AND purge_after > GREATEST(created_at + interval '1 second', now())`,
      [tenantId, batchIds],
    );

    let changedRows = 0;
    let changedBatches = 0;
    if (mode === 'apply') {
      changedRows = normalizeErasureRows<{ id: string }>(
        await qr.query(
          `DELETE FROM migration_staging_records
            WHERE tenant_id = $1::uuid AND id = ANY($2::uuid[])
            RETURNING id::text AS id`,
          [tenantId, ids],
        ),
      ).length;
      changedBatches = normalizeErasureRows<{ id: string }>(
        await qr.query(
          `UPDATE migration_batches
              SET purge_after = GREATEST(created_at + interval '1 second', now()),
                  updated_at = now()
            WHERE tenant_id = $1::uuid AND id = ANY($2::uuid[]) AND purged_at IS NULL
              AND purge_after > GREATEST(created_at + interval '1 second', now())
            RETURNING id::text AS id`,
          [tenantId, batchIds],
        ),
      ).length;
    }

    const residualRows = await this.count(
      qr,
      `SELECT COUNT(*)::int AS count FROM migration_staging_records
        WHERE tenant_id = $1::uuid AND id = ANY($2::uuid[])`,
      [tenantId, ids],
    );
    const residualBatches = await this.count(
      qr,
      `SELECT COUNT(*)::int AS count FROM migration_batches
        WHERE tenant_id = $1::uuid AND id = ANY($2::uuid[]) AND purged_at IS NULL
          AND purge_after > GREATEST(created_at + interval '1 second', now())`,
      [tenantId, batchIds],
    );

    return [
      {
        table: 'migration_staging_records',
        category: 'IDENTIFICACION',
        selected: ids.length,
        changed: changedRows,
        residual: residualRows,
      },
      {
        table: 'migration_batches',
        category: 'IDENTIFICACION',
        selected: pendingBatches,
        changed: changedBatches,
        residual: residualBatches,
      },
    ];
  }

  /** Filas `SUSCRIPTOR` del titular en cualquier lote, incluidas las que conservó la purga. */
  private async findOwners(
    qr: QueryRunner,
    tenantId: string,
    keys: ErasureKeys,
    subscriberIds: string[],
    externalIds: string[],
    documentHmacs: Set<string>,
  ): Promise<OwnerRow[]> {
    const rows = (await qr.query(
      `SELECT id::text, batch_id::text, external_id, payload_encrypted,
              (promoted_entity_id IS NOT NULL AND promoted_entity_id = ANY($2::uuid[]))
                OR external_id = ANY($3::varchar[]) AS known
         FROM migration_staging_records
        WHERE tenant_id = $1::uuid AND entity = 'SUSCRIPTOR'`,
      [tenantId, subscriberIds, externalIds],
    )) as OwnerRow[];
    const unreadable = new Set<string>();
    const owners = rows.filter((row) => {
      if (row.known) return true;
      if (documentHmacs.size === 0) return false;
      const derived = this.derived(row.payload_encrypted, keys);
      if (!derived) unreadable.add(row.batch_id);
      const document = derived?.['documentNumber'];
      return (
        typeof document === 'string' &&
        documentHmacs.has(hashDocumentNumber(document, keys.hashKey))
      );
    });
    if (unreadable.size > 0) {
      this.logger.warn(
        `[migration] Supresión: ${unreadable.size} lote(s) con titulares ilegibles no se pudieron cruzar por documento (máximo 20): ${[...unreadable].slice(0, 20).join(', ')}.`,
      );
    }
    return owners;
  }

  private keys(scope: TitularErasureScope): ErasureKeys {
    if (scope.cryptoKeys) return scope.cryptoKeys;
    if (!this.config) throw new Error('La supresión de intermedias requiere la clave PII.');
    return loadErasureKeys(this.config);
  }

  /** `derived` de la carga, o `null` si no se puede descifrar ni leer. */
  private derived(encrypted: string, keys: ErasureKeys): Record<string, unknown> | null {
    try {
      const payload = JSON.parse(
        decryptAes256Gcm(encrypted, keys.activeEncryptionKey, keys.previousEncryptionKey),
      ) as {
        derived?: Record<string, unknown> | null;
      };
      return payload.derived ?? null;
    } catch {
      return null;
    }
  }

  private async tablesExist(qr: QueryRunner): Promise<boolean> {
    const rows = (await qr.query(
      `SELECT to_regclass('migration_staging_records') IS NOT NULL
          AND to_regclass('migration_batches') IS NOT NULL AS present`,
    )) as Array<{ present: boolean }>;
    return rows[0]?.present === true;
  }

  private async count(qr: QueryRunner, sql: string, parameters: unknown[]): Promise<number> {
    const rows = (await qr.query(sql, parameters)) as CountRow[];
    return Number(rows[0]?.count ?? 0);
  }

  private emptyResults(): TitularErasureTableResult[] {
    return [
      {
        table: 'migration_staging_records',
        category: 'IDENTIFICACION',
        selected: 0,
        changed: 0,
        residual: 0,
      },
      {
        table: 'migration_batches',
        category: 'IDENTIFICACION',
        selected: 0,
        changed: 0,
        residual: 0,
      },
    ];
  }
}
