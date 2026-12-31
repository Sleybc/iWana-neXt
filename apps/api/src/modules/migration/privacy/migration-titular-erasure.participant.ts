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

/** Lo que enlaza un informe o una equivalencia con la persona. */
interface TitularLinks {
  subscriberIds: string[];
  externalIds: string[];
  clientIds: string[];
}

/** Elementos de un arreglo de un informe jsonb; vacío si no es un arreglo. */
const reportArray = (path: string): string =>
  `jsonb_array_elements(CASE WHEN jsonb_typeof(${path}) = 'array' THEN ${path} ELSE '[]'::jsonb END)`;

// Sobre `item`, con $2 = ids de cliente, $3 = ids de suscriptor y $4 = `external_id`.
const LINKED_PENDING = `item->>'kind' = 'TITULAR'
  AND (item->>'externalValue' = ANY($2::text[]) OR item->>'candidateRef' = ANY($3::text[]))`;
const LINKED_DIFFERENCE = `item->>'subscriberId' = ANY($3::text[])
  OR item->>'externalId' = ANY($4::text[]) OR item->>'externalId' = ANY($2::text[])`;

/**
 * Supresión del titular en las intermedias de la importación (ADR-110 D10; hallazgo H2 de
 * sec-eng). Borra sus filas de `migration_staging_records` en todos los lotes, también en los ya
 * purgados (solo conservan la fila vaciada que usa la reversión, reconocible por lo promovido o
 * por su `external_id`) y donde se rechazó o aún no se promueve: la del suscriptor, reconocida
 * por lo promovido, por su `external_id` o por el HMAC de su documento (los dos últimos los
 * publica CRM en `relatedIds` antes de anularlos), y las de sus dependientes (`clientExternalId`
 * dentro de la carga cifrada, que se descifra solo para comparar). Borra también sus equivalencias
 * `TITULAR` y quita sus entradas de `counts.pendientesEquivalencia` y `reconciliation.diferencias`
 * en todos los lotes, sin tocar los totales. Además adelanta la
 * purga de los lotes afectados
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
    // `migration_mappings` y los informes guardan el id de cliente sin el prefijo de origen.
    const allExternalIds = [...new Set([...externalIds, ...owners.map((row) => row.external_id)])];
    const links: TitularLinks = {
      subscriberIds,
      externalIds: allExternalIds,
      clientIds: [...new Set(allExternalIds.map((id) => id.slice(id.lastIndexOf(':') + 1)))],
    };
    const mappings = await this.titularMappings(qr, tenantId, links, mode);
    const linkedBatchIds = await this.linkedReportBatches(qr, tenantId, links);
    if (owners.length === 0 && linkedBatchIds.length === 0) {
      return [...this.emptyResults().slice(0, 2), mappings];
    }
    const batchIds = [...new Set([...owners.map((row) => row.batch_id), ...linkedBatchIds])];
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
    const ownerBatchIds = [...new Set(owners.map((row) => row.batch_id))];

    const ownerKeys = new Set(owners.map((row) => `${row.batch_id}|${row.external_id}`));
    const targetIds = new Set(owners.map((row) => row.id));
    const dependents = (await qr.query(
      `SELECT id::text, batch_id::text, payload_encrypted
         FROM migration_staging_records
        WHERE tenant_id = $1::uuid AND batch_id = ANY($2::uuid[]) AND entity <> 'SUSCRIPTOR'`,
      [tenantId, ownerBatchIds],
    )) as StagingRow[];
    for (const row of dependents) {
      const owner = this.derived(row.payload_encrypted, keys)?.['clientExternalId'];
      if (typeof owner !== 'string' || ownerKeys.has(`${row.batch_id}|${owner}`)) {
        targetIds.add(row.id);
      }
    }
    const ids = [...targetIds];

    let linkedNow = await this.linkedReportBatches(qr, tenantId, links);
    const pendingPurge = `purged_at IS NULL
          AND purge_after > GREATEST(created_at + interval '1 second', now())`;
    // Un lote cuenta una vez: por adelantar su purga, por lo que su informe dice de la persona o
    // por ambas. Solo se adelanta la purga de los que guardan intermedias suyas.
    const touchedBatches = () =>
      this.count(
        qr,
        `SELECT COUNT(*)::int AS count FROM migration_batches
          WHERE tenant_id = $1::uuid AND id = ANY($2::uuid[])
            AND ((id = ANY($3::uuid[]) AND ${pendingPurge}) OR id = ANY($4::uuid[]))`,
        [tenantId, batchIds, ownerBatchIds, linkedNow],
      );
    const selectedBatches = await touchedBatches();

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
      const purged = normalizeErasureRows<{ id: string }>(
        await qr.query(
          `UPDATE migration_batches
              SET purge_after = GREATEST(created_at + interval '1 second', now()),
                  updated_at = now()
            WHERE tenant_id = $1::uuid AND id = ANY($2::uuid[]) AND ${pendingPurge}
            RETURNING id::text AS id`,
          [tenantId, ownerBatchIds],
        ),
      );
      const scrubbed = await this.scrubReports(qr, tenantId, linkedNow, links);
      changedBatches = new Set([...purged.map((row) => row.id), ...scrubbed]).size;
      linkedNow = await this.linkedReportBatches(qr, tenantId, links);
    }

    const residualRows = await this.count(
      qr,
      `SELECT COUNT(*)::int AS count FROM migration_staging_records
        WHERE tenant_id = $1::uuid AND id = ANY($2::uuid[])`,
      [tenantId, ids],
    );
    const residualBatches = await touchedBatches();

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
        selected: selectedBatches,
        changed: changedBatches,
        residual: residualBatches,
      },
      mappings,
    ];
  }

  /** Lotes, también purgados, cuyos pendientes `TITULAR` o conciliación nombran a la persona. */
  private async linkedReportBatches(
    qr: QueryRunner,
    tenantId: string,
    links: TitularLinks,
  ): Promise<string[]> {
    const rows = (await qr.query(
      `SELECT id::text AS id FROM migration_batches b
        WHERE b.tenant_id = $1::uuid AND (
          EXISTS (SELECT 1 FROM ${reportArray("b.counts->'pendientesEquivalencia'")} AS item
                   WHERE ${LINKED_PENDING})
          OR EXISTS (SELECT 1 FROM ${reportArray("b.reconciliation->'diferencias'")} AS item
                      WHERE ${LINKED_DIFFERENCE}))`,
      [tenantId, links.clientIds, links.subscriberIds, links.externalIds],
    )) as Array<{ id: string }>;
    return rows.map((row) => row.id);
  }

  /**
   * Quita de `counts` y `reconciliation` las entradas de la persona (ids y montos). Los totales del
   * informe (`entidades`, `titulares`, `conciliados`) no cambian: no nombran a nadie.
   */
  private async scrubReports(
    qr: QueryRunner,
    tenantId: string,
    batchIds: string[],
    links: TitularLinks,
  ): Promise<string[]> {
    if (batchIds.length === 0) return [];
    const without = (path: string, linked: string) =>
      `COALESCE((SELECT jsonb_agg(item ORDER BY position)
                   FROM ${reportArray(path)} WITH ORDINALITY AS entry(item, position)
                  WHERE (${linked}) IS NOT TRUE), '[]'::jsonb)`;
    const rows = normalizeErasureRows<{ id: string }>(
      await qr.query(
        `UPDATE migration_batches
            SET counts = CASE WHEN jsonb_typeof(counts->'pendientesEquivalencia') = 'array'
                  THEN jsonb_set(counts, '{pendientesEquivalencia}',
                         ${without("counts->'pendientesEquivalencia'", LINKED_PENDING)})
                  ELSE counts END,
                reconciliation = CASE
                  WHEN jsonb_typeof(reconciliation->'diferencias') = 'array'
                  THEN jsonb_set(reconciliation, '{diferencias}',
                         ${without("reconciliation->'diferencias'", LINKED_DIFFERENCE)})
                  ELSE reconciliation END,
                updated_at = now()
          WHERE tenant_id = $1::uuid AND id = ANY($5::uuid[])
          RETURNING id::text AS id`,
        [tenantId, links.clientIds, links.subscriberIds, links.externalIds, batchIds],
      ),
    );
    return rows.map((row) => row.id);
  }

  /**
   * Equivalencias `TITULAR` de la persona: enlazan su número de cliente de UISP con su suscriptor
   * y no se purgan con el lote. Se reconocen por cualquiera de los dos extremos.
   */
  private async titularMappings(
    qr: QueryRunner,
    tenantId: string,
    links: TitularLinks,
    mode: 'dry-run' | 'apply',
  ): Promise<TitularErasureTableResult> {
    const where = `tenant_id = $1::uuid AND kind = 'TITULAR'
      AND (target_ref = ANY($2::varchar[]) OR external_value = ANY($3::varchar[]))`;
    const parameters = [tenantId, links.subscriberIds, links.clientIds];
    const count = () =>
      this.count(
        qr,
        `SELECT COUNT(*)::int AS count FROM migration_mappings WHERE ${where}`,
        parameters,
      );
    const selected = await count();
    const changed =
      mode === 'apply' && selected > 0
        ? normalizeErasureRows<{ id: string }>(
            await qr.query(
              `DELETE FROM migration_mappings WHERE ${where} RETURNING id::text AS id`,
              parameters,
            ),
          ).length
        : 0;
    return {
      table: 'migration_mappings',
      category: 'IDENTIFICACION',
      selected,
      changed,
      residual: changed > 0 ? await count() : selected,
    };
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
          AND to_regclass('migration_batches') IS NOT NULL
          AND to_regclass('migration_mappings') IS NOT NULL AS present`,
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
      {
        table: 'migration_mappings',
        category: 'IDENTIFICACION',
        selected: 0,
        changed: 0,
        residual: 0,
      },
    ];
  }
}
