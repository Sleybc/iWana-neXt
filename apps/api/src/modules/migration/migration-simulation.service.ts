import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, type QueryRunner } from 'typeorm';
import { isValidSchemaName, runInTenantSchema } from '@iwana/db';
import { STORAGE_PORT, type StoragePort } from '@iwana/storage';
import {
  MigrationBatchCountsSchema,
  type MigrationMappingAction,
  type MigrationMappingKind,
} from '@iwana/shared';
import { MigrationCrypto } from './migration-crypto';
import { hasErasedTitular } from './migration-erased-titular';
import {
  MIGRATION_MAX_UNCOMPRESSED_BYTES_PER_BATCH,
  MIGRATION_STAGING_CHUNK,
  migrationObjectKey,
} from './migration.constants';
import { MigrationBillingImportPort } from './ports/migration-import.ports';
import { MigrationTitularLookupPort } from './ports/migration-titular-lookup.port';
import { parseUispPackage, type ParseUispResult } from './uisp/uisp-parser';
import { suppressionCandidate } from './uisp/uisp-suppression-candidates';
import { UispApiReadsService } from './uisp-api/uisp-api-reads.service';
import {
  normalizeActivityEntry,
  normalizeJob,
  type UispActivityEntry,
  type UispApiReads,
  type UispJobRead,
} from './uisp-api/uisp-client-reads';
import { UispPaymentMethodNamesService } from './uisp-api/uisp-payment-methods';
import { collectApiReadTargets } from './uisp/uisp-job-mapping';
import {
  buildMappingIndex,
  collectTitularKeys,
  extractTitularFacts,
  simulateBatch,
  type SimulationResult,
  type StagedRecord,
} from './uisp/uisp-simulation';
import { SafeZipError, readZipEntries } from './zip/safe-zip-reader';

export interface ResolvedTenant {
  tenantId: string;
  schemaName: string;
  /** Para abrir el `TenantContext` de los puertos que lo exigen dentro de un job (D3). */
  tenantSlug?: string;
}

/**
 * Nombres de los métodos de pago que la simulación dejó como etiqueta de un pendiente `METODO_PAGO`
 * (ADR-110 v1.4 D17): al revalidar se reaprovechan en vez de volver a pedirlos a UISP.
 */
function paymentMethodLabelsFrom(
  counts: {
    pendientesEquivalencia: Array<{
      kind: string;
      externalValue: string;
      externalLabel: string | null;
    }>;
  } | null,
): Map<string, string> {
  const names = new Map<string, string>();
  for (const pending of counts?.pendientesEquivalencia ?? []) {
    if (pending.kind === 'METODO_PAGO' && pending.externalLabel) {
      names.set(pending.externalValue, pending.externalLabel);
    }
  }
  return names;
}

/** Error que no se resuelve reintentando (el processor lo marca como fallo definitivo). */
export class MigrationPermanentError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'MigrationPermanentError';
  }
}

/** El lote aún no es visible (carrera job ↔ commit): BullMQ reintenta. */
export class MigrationBatchNotVisibleError extends Error {
  constructor() {
    super('MIGRATION_BATCH_NOT_VISIBLE');
    this.name = 'MigrationBatchNotVisibleError';
  }
}

interface BatchForSimulation {
  id: string;
  status: string;
  counts: unknown;
  source_object_key: string | null;
  purged_at: Date | string | null;
}

/**
 * Simulación del lote (ADR-110 D2, D4, D11; spec §3.3 pasos 1–2): lee los ZIP cifrados,
 * valida y carga las intermedias cifradas; deja el lote en `SIMULADO` con el informe por
 * entidad y motivo. Idempotente: reemplaza las intermedias del lote en cada corrida.
 */
@Injectable()
export class MigrationSimulationService {
  private readonly logger = new Logger(MigrationSimulationService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(STORAGE_PORT) private readonly storage: StoragePort,
    private readonly crypto: MigrationCrypto,
    private readonly titularLookup: MigrationTitularLookupPort,
    private readonly billing: MigrationBillingImportPort,
    @Optional() private readonly paymentMethods?: UispPaymentMethodNamesService,
    @Optional() private readonly apiReads?: UispApiReadsService,
  ) {}

  async resolveTenant(tenantId: string): Promise<ResolvedTenant> {
    const rows = (await this.dataSource.query(
      `SELECT id::text AS id, schema_name, slug, status, deleted_at
         FROM public.tenants WHERE id = $1::uuid LIMIT 1`,
      [tenantId],
    )) as Array<{
      id: string;
      schema_name: string;
      slug: string;
      status: string;
      deleted_at: unknown;
    }>;
    const tenant = rows[0];
    if (
      !tenant ||
      tenant.status !== 'ACTIVE' ||
      tenant.deleted_at ||
      !isValidSchemaName(tenant.schema_name)
    ) {
      throw new MigrationPermanentError('MIGRATION_TENANT_INACTIVE');
    }
    return { tenantId: tenant.id, schemaName: tenant.schema_name, tenantSlug: tenant.slug };
  }

  private async loadBatch(
    tenant: ResolvedTenant,
    batchId: string,
  ): Promise<BatchForSimulation | null> {
    return runInTenantSchema(this.dataSource, tenant.schemaName, async (qr) => {
      const rows = (await qr.query(
        `SELECT id, status, counts, source_object_key, purged_at
           FROM migration_batches WHERE id = $1 AND tenant_id = $2`,
        [batchId, tenant.tenantId],
      )) as BatchForSimulation[];
      return rows[0] ?? null;
    });
  }

  /** Lee y parsea cada ZIP; un ZIP ilegible es un archivo rechazado, no un fallo del job. */
  async readPackages(
    prefix: string,
    files: number,
    maxTotalBytes: number = MIGRATION_MAX_UNCOMPRESSED_BYTES_PER_BATCH,
  ): Promise<ParseUispResult[]> {
    const results: ParseUispResult[] = [];
    // H3: tope descomprimido del lote completo; cada ZIP se suelta antes de leer el siguiente.
    let total = 0;
    for (let index = 0; index < files; index += 1) {
      const blob = await this.storage.getObject(migrationObjectKey(prefix, index));
      let plain: Buffer;
      try {
        plain = this.crypto.decryptObject(blob);
      } catch {
        throw new MigrationPermanentError('MIGRATION_OBJECT_UNREADABLE');
      }
      try {
        const entries = await readZipEntries(plain);
        for (const content of entries.values()) total += content.length;
        if (total > maxTotalBytes) {
          throw new MigrationPermanentError('MIGRATION_BATCH_UNCOMPRESSED_LIMIT');
        }
        results.push(parseUispPackage(entries));
      } catch (error) {
        if (!(error instanceof SafeZipError)) throw error;
        results.push({ ok: false, reason: error.code });
      }
    }
    return results;
  }

  async simulate(tenantId: string, batchId: string): Promise<'SIMULADO' | 'OMITIDO'> {
    const tenant = await this.resolveTenant(tenantId);
    const done = await this.stage(tenant, batchId, 'SIMULADO');
    return done ? 'SIMULADO' : 'OMITIDO';
  }

  /**
   * Revalida las intermedias de un lote en `CARGADO` con las equivalencias vigentes, antes de
   * su primera promoción (D4): el operador resuelve las equivalencias pendientes después de la
   * simulación, y un registro rechazado entonces por falta de equivalencia no debe quedar
   * excluido. No actúa si alguna fila ya se promovió (reintento de una promoción parcial). Con un
   * titular suprimido falla: el ZIP todavía lo contiene y reconstruir devolvería sus datos.
   *
   * Nunca llama a UISP (ola D, CA-D4): conserva las tareas (`TAREA`), la actividad por API de los
   * tickets (`derived.apiActivity`), el aviso de tope y las etiquetas de los métodos de pago
   * (D17) que la simulación guardó, y las vuelve a aplicar sobre las intermedias nuevas.
   */
  async restageForPromotion(tenant: ResolvedTenant, batchId: string): Promise<boolean> {
    return this.stage(tenant, batchId, 'CARGADO');
  }

  private async stage(
    tenant: ResolvedTenant,
    batchId: string,
    expectedStatus: 'SIMULADO' | 'CARGADO',
  ): Promise<boolean> {
    const batch = await this.loadBatch(tenant, batchId);
    if (!batch) throw new MigrationBatchNotVisibleError();
    if (batch.status !== expectedStatus || batch.purged_at || !batch.source_object_key) {
      return false;
    }
    const expectedPrefix = `${tenant.schemaName}/migration/${batchId}/`;
    if (batch.source_object_key !== expectedPrefix) {
      throw new MigrationPermanentError('MIGRATION_OBJECT_KEY_MISMATCH');
    }
    const counts = MigrationBatchCountsSchema.safeParse(batch.counts);
    const files = counts.success ? counts.data.archivos.recibidos : 0;
    const packages = await this.readPackages(expectedPrefix, files);
    // Fuera de la transacción: la lectura a UISP no debe sostener el bloqueo del lote.
    // Al revalidar no se llama a UISP: las etiquetas D17 salen de los pendientes ya guardados.
    const paymentMethodNames =
      expectedStatus === 'SIMULADO'
        ? this.paymentMethods
          ? await this.paymentMethods.load(tenant)
          : new Map<string, string>()
        : paymentMethodLabelsFrom(counts.success ? counts.data : null);
    // Ola D: tareas y actividad por API, solo en la simulación y también fuera de la transacción.
    const simulatedReads =
      expectedStatus === 'SIMULADO' && this.apiReads
        ? ((await this.apiReads.load(tenant, collectApiReadTargets(packages))) ?? undefined)
        : undefined;

    const staged = await runInTenantSchema(this.dataSource, tenant.schemaName, async (qr) => {
      const locked = (await qr.query(
        `SELECT status, counts, purged_at FROM migration_batches
          WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
        [batchId, tenant.tenantId],
      )) as Array<{ status: string; counts: unknown; purged_at: unknown }>;
      if (locked[0]?.status !== expectedStatus || locked[0]?.purged_at) return false;
      if (expectedStatus === 'CARGADO') {
        if (await hasErasedTitular(qr, tenant.tenantId, batchId, locked[0].counts)) {
          throw new MigrationPermanentError('MIGRATION_BATCH_ERASURE_PENDING');
        }
        const promoted = (await qr.query(
          `SELECT 1 FROM migration_staging_records
            WHERE batch_id = $1 AND status = 'PROMOVIDO' LIMIT 1`,
          [batchId],
        )) as unknown[];
        if (promoted.length > 0) return false;
      }
      // Antes del DELETE: lo leído por API no se puede volver a pedir al revalidar.
      const apiReads =
        expectedStatus === 'CARGADO'
          ? await this.preservedApiReads(qr, tenant.tenantId, batchId, counts)
          : simulatedReads;
      const result = await this.buildResult(qr, tenant, packages, paymentMethodNames, apiReads);
      await qr.query(`DELETE FROM migration_staging_records WHERE batch_id = $1`, [batchId]);
      await this.insertRecords(qr, tenant.tenantId, batchId, result.records);
      await qr.query(
        `UPDATE migration_batches
            SET counts = $3::jsonb, rejections = $4::jsonb, updated_at = now()
          WHERE id = $1 AND tenant_id = $2`,
        [
          batchId,
          tenant.tenantId,
          JSON.stringify(result.counts),
          JSON.stringify(result.rejections),
        ],
      );
      return true;
    });
    if (staged) {
      this.logger.log(
        expectedStatus === 'SIMULADO'
          ? `[migration] Lote ${batchId} simulado (archivos=${files}).`
          : `[migration] Lote ${batchId} revalidado antes de promover (archivos=${files}).`,
      );
    }
    return staged;
  }

  /**
   * Lo que la simulación leyó por API, reconstruido de las intermedias del lote: las tareas
   * (`TAREA`, de cualquier estado) y la actividad de cada `TICKET`. Solo si el lote se simuló con
   * conexión (`tareasImportables` presente); si no, `undefined` y la revalidación es la de antes.
   */
  private async preservedApiReads(
    qr: QueryRunner,
    tenantId: string,
    batchId: string,
    counts: ReturnType<typeof MigrationBatchCountsSchema.safeParse>,
  ): Promise<UispApiReads | undefined> {
    if (!counts.success || counts.data.tareasImportables === undefined) return undefined;
    const rows = (await qr.query(
      `SELECT entity, external_id, payload_encrypted
         FROM migration_staging_records
        WHERE tenant_id = $1 AND batch_id = $2 AND entity = ANY($3::varchar[])`,
      [tenantId, batchId, ['TAREA', 'TICKET']],
    )) as Array<{ entity: string; external_id: string; payload_encrypted: string }>;
    const jobs = new Map<string, UispJobRead>();
    const activity = new Map<string, readonly UispActivityEntry[]>();
    for (const row of rows) {
      const payload = this.crypto.decryptPayload<{
        raw?: unknown;
        derived?: { apiActivity?: unknown } | null;
      }>(row.payload_encrypted);
      // Lo descifrado se vuelve a normalizar (mismo filtro que la lectura original): una intermedia
      // alterada o con forma inesperada no introduce campos extra ni texto libre al lote.
      const sourceId = row.external_id.slice(row.external_id.lastIndexOf(':') + 1);
      if (row.entity === 'TAREA') {
        const job = normalizeJob(payload.raw, sourceId);
        if (job) jobs.set(job.id, job);
      } else if (Array.isArray(payload.derived?.apiActivity)) {
        activity.set(
          sourceId,
          payload.derived.apiActivity.flatMap((entry: unknown) => {
            const normalized = normalizeActivityEntry(entry);
            return normalized ? [normalized] : [];
          }),
        );
      }
    }
    return {
      jobs,
      activity,
      truncated: counts.data.observaciones['LECTURA_API_TRUNCADA'] ?? 0,
    };
  }

  private async buildResult(
    qr: QueryRunner,
    tenant: ResolvedTenant,
    packages: ParseUispResult[],
    paymentMethodNames: ReadonlyMap<string, string>,
    apiReads?: UispApiReads,
  ): Promise<SimulationResult> {
    const mappingRows = (await qr.query(
      `SELECT kind, external_value, action, target_ref FROM migration_mappings
        WHERE tenant_id = $1 AND source_system = 'UISP'`,
      [tenant.tenantId],
    )) as Array<{
      kind: MigrationMappingKind;
      external_value: string;
      action: MigrationMappingAction;
      target_ref: string | null;
    }>;
    const keys = collectTitularKeys(packages);
    const facts = await this.titularLookup.lookup(qr, {
      tenantId: tenant.tenantId,
      documentHmacs: keys.documents.map((document) => this.crypto.documentHmac(document)),
      externalIds: keys.externalIds,
      suppressionCandidates: packages.flatMap((result) => {
        if (!result.ok) return [];
        const { documentType, documentNumber } = extractTitularFacts(result.value.client);
        if (!documentNumber) return [];
        return [
          suppressionCandidate({ documentType, documentNumber }, (document) =>
            this.crypto.documentHmac(document),
          ),
        ];
      }),
    });
    // Equivalencias `TITULAR` (spec 2026-11-15 §2.1): id de cliente UISP → suscriptor.
    const titularLinks = new Map(
      mappingRows
        .filter((row) => row.kind === 'TITULAR' && row.action === 'EQUIVALE' && row.target_ref)
        .map((row) => [row.external_value, row.target_ref!] as const),
    );
    const firstOwnIssueDates = await this.billing.firstOwnIssueDates(
      { manager: qr.manager, tenantId: tenant.tenantId },
      [...new Set(facts.subscriberIdByHmac.values())],
    );
    return simulateBatch(packages, {
      ...facts,
      titularLinks,
      firstOwnIssueDates,
      paymentMethodNames,
      ...(apiReads ? { apiReads } : {}),
      mappings: buildMappingIndex(
        mappingRows.map((row) => ({
          kind: row.kind,
          externalValue: row.external_value,
          action: row.action,
        })),
      ),
      hmacOf: (document) => this.crypto.documentHmac(document),
      cycles: {
        targetDayOf: new Map(
          mappingRows
            .filter((row) => row.kind === 'CICLO')
            .map((row) => {
              const day = row.target_ref === null ? NaN : Number(row.target_ref);
              return [row.external_value, Number.isInteger(day) ? day : null] as const;
            }),
        ),
        activeDays: await this.titularLookup.activeBillingCycleDays(qr),
      },
    });
  }

  private async insertRecords(
    qr: QueryRunner,
    tenantId: string,
    batchId: string,
    records: StagedRecord[],
  ): Promise<void> {
    for (let start = 0; start < records.length; start += MIGRATION_STAGING_CHUNK) {
      const chunk = records.slice(start, start + MIGRATION_STAGING_CHUNK);
      const values: unknown[] = [];
      const tuples = chunk.map((record, offset) => {
        const base = offset * 7;
        values.push(
          tenantId,
          batchId,
          record.entity,
          record.externalId,
          this.crypto.encryptPayload(record.payload),
          record.status,
          record.reason,
        );
        return `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7})`;
      });
      await qr.query(
        `INSERT INTO migration_staging_records
           (tenant_id, batch_id, entity, external_id, payload_encrypted, status, rejection_reason)
         VALUES ${tuples.join(', ')}`,
        values,
      );
    }
  }

  /** Último intento fallido: deja constancia en el lote sin PII. */
  async markFailed(tenantId: string, batchId: string): Promise<void> {
    const tenant = await this.resolveTenant(tenantId);
    await runInTenantSchema(this.dataSource, tenant.schemaName, (qr) =>
      qr.query(
        `UPDATE migration_batches
            SET counts = jsonb_set(counts, '{procesamiento}', '"FALLIDO"'::jsonb),
                updated_at = now()
          WHERE id = $1 AND tenant_id = $2 AND status = 'SIMULADO'`,
        [batchId, tenant.tenantId],
      ),
    );
  }
}
