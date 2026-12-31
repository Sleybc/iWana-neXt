import { createHash, randomInt, randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import {
  MediaAsset,
  TenantContext,
  dataSourceOptions,
  isValidSchemaName,
  runInTenantSchema,
} from '@iwana/db';
import {
  MigrationBatchCountsSchema,
  MigrationBatchReportSchema,
  MigrationReconciliationReportSchema,
  MigrationRevertResultSchema,
  DocumentTypeParty,
  type CreateDataSubjectRequest,
  type MigrationPromoteJob,
} from '@iwana/shared';
import { AssuranceMigrationImportAdapter } from '../assurance/migration-adapters/assurance-migration-import.adapter';
import { TicketAttachmentMediaProvider } from '../media/ticket-attachment-media.provider';
import { BillingMigrationImportAdapter } from '../billing/migration-adapters/billing-migration-import.adapter';
import { CrmMigrationImportAdapter } from '../crm/migration-adapters/crm-migration-import.adapter';
import { CatalogItem } from '../commercial/entities/catalog-item.entity';
import { CatalogPriceHistory } from '../commercial/entities/catalog-price-history.entity';
import { PlanDetail } from '../commercial/entities/plan-detail.entity';
import { CommercialCatalogReadAdapter } from '../commercial/ports/commercial-catalog-read.adapter';
import { CrmMigrationTitularLookupAdapter } from '../crm/migration-adapters/crm-migration-titular-lookup.adapter';
import { SubscriberTagsService } from '../crm/subscribers/tags/subscriber-tags.service';
import { CrmTitularErasureParticipant } from '../crm/privacy-adapters/titular-erasure/crm-titular-erasure.participant';
import { PartyPrivacyMarkEntity } from '../privacy/entities/party-privacy-mark.entity';
import { PrivacyMarksAdapter } from '../privacy/marks/privacy-marks.adapter';
import { PrivacyRequestsReadAdapter } from '../privacy/requests/ports/privacy-requests-read.adapter';
import { PartyContactService } from '../parties/services/party-contact.service';
import { PartyWriteAdapter } from '../parties/adapters/party-write.adapter';
import { Party } from '../parties/entities/party.entity';
import { PartyContact } from '../parties/entities/party-contact.entity';
import { PartyRole } from '../parties/entities/party-role.entity';
import { TasksMigrationReferencesAdapter } from '../tasks/migration-adapters/tasks-migration-references.adapter';
import { WfmMigrationWorkOrderImportAdapter } from '../wfm/migration-adapters/wfm-migration-work-order-import.adapter';
import { CrmContractStandingReadAdapter } from '../crm/privacy-adapters/crm-contract-standing-read.adapter';
import { BillingStandingReadAdapter } from '../billing/privacy/billing-standing-read.adapter';
import { PqrRetentionReadAdapter } from '../assurance/privacy/pqr-retention-read.adapter';
import { TitularPartyReadAdapter } from '../parties/privacy/titular-party-read.adapter';
import { PrivacyRequestsService } from '../privacy/requests/requests.service';
import { suppressionCandidate } from './uisp/uisp-suppression-candidates';
import { MigrationBatchesService } from './migration-batches.service';
import { MigrationMappingsService } from './migration-mappings.service';
import { MigrationTitularDisclosure } from './migration-titular-disclosure';
import { createErasureAdapter } from '../../cli/anonymize-titular';
import { MigrationCrypto } from './migration-crypto';
import { hasErasedTitular } from './migration-erased-titular';
import { MigrationPromotionService } from './migration-promotion.service';
import { MigrationPurgeService } from './migration-purge.service';
import { MigrationRevertService } from './migration-revert.service';
import { MigrationSimulationService } from './migration-simulation.service';
import {
  decryptAes256Gcm,
  encryptAes256Gcm,
  loadPiiAesGcmKeyPair,
} from '../../common/crypto/aes-gcm.util';
import { hmacPii, resolvePiiHashKey } from '../../common/crypto/pii-hash-key.util';
import { MigrationTitularErasureParticipant } from './privacy/migration-titular-erasure.participant';
import {
  SYNTHETIC_METHOD_ID,
  buildSyntheticUispZip,
  syntheticAttachmentBytes,
  syntheticFirstTicketId,
  syntheticTicketAttachments,
  type UispFixtureOptions,
} from './test/uisp-zip.fixture';
import { UsersMigrationDirectoryAdapter } from '../users/migration-adapters/users-migration-directory.adapter';

/**
 * Bloque C contra PostgreSQL real (ADR-110 D3, D5–D7, D13; spec CA-2, CA-3, CA-4, CA-6): el
 * schema completo del tenant de pruebas (migraciones 001–199), los adaptadores reales de CRM,
 * Billing, Soporte, Parties y etiquetas, y la promoción, idempotencia, conciliación, guarda de
 * aplicaciones a IMPORTADO y reversión por lote con bloqueo.
 *
 * Storage y cola son dobles en memoria; el catálogo comercial devuelve un plan sintético.
 * Cada corrida usa ids de UISP, documentos y equivalencias aleatorios y limpia lo que crea.
 */
const integrationEnabled = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const tenantSlug = process.env['E2E_TENANT_SLUG'];
const describeDb = integrationEnabled && tenantSlug ? describe : describe.skip;

describeDb('Importación UISP — promoción, conciliación y reversión sobre PostgreSQL real', () => {
  let ds: DataSource;
  let tenantId: string;
  let schemaName: string;
  const actorId = randomUUID();
  const objects = new Map<string, Buffer>();
  const storage = {
    putObject: jest.fn(async (key: string, body: Buffer) => {
      objects.set(key, Buffer.from(body));
    }),
    getObject: jest.fn(async (key: string) => {
      const value = objects.get(key);
      if (!value) throw new Error('objeto ausente');
      return value;
    }),
    deleteObject: jest.fn(async (key: string) => {
      objects.delete(key);
    }),
  };
  const promoteJobs: MigrationPromoteJob[] = [];
  const queue = {
    add: jest.fn(async (name: string, payload: MigrationPromoteJob) => {
      if (name === 'promote-batch') promoteJobs.push(payload);
    }),
  };
  const audit = {
    log: jest.fn().mockResolvedValue(undefined),
    logWithin: jest.fn().mockResolvedValue(undefined),
  };
  const config = new ConfigService({
    PII_ENCRYPTION_KEY: '9a'.repeat(32),
    MFA_ENCRYPTION_KEY: '8b'.repeat(32),
    PII_HASH_KEY: '7c'.repeat(32),
    NODE_ENV: 'test',
    // Adjuntos de tickets: el proveedor de medios exige almacenamiento privado (spec MOD09 §2.1).
    STORAGE_DRIVER: 'minio',
  });
  const crypto = new MigrationCrypto(config);
  const decryptStored = (blob: Buffer) => crypto.decryptObject(blob);
  const planId = randomUUID();
  const catalog = {
    createSnapshot: jest.fn(async (_tenant: string, _schema: string, itemId: string) => {
      if (itemId !== planId) throw new Error('plan inexistente');
      return {
        planId,
        name: 'Plan sintético importado',
        downloadSpeed: 100,
        uploadSpeed: 50,
        technology: 'FTTH',
        monthlyPrice: 99,
        installationFee: 0,
        vatConcept: null,
        networkType: 'FTTH',
        snapshotAt: new Date('2026-11-12T00:00:00Z'),
      };
    }),
  };
  // Valores de UISP únicos por corrida: el tenant de pruebas es compartido.
  const run = randomInt(100_000, 900_000);
  const planA = run;
  const planB = run + 1;
  const tagExternal = run + 2;
  const methodId = randomUUID();
  const cycleDay = 15;
  let tagId: string;
  let batches: MigrationBatchesService;
  let simulation: MigrationSimulationService;
  let promotion: MigrationPromotionService;
  let reversion: MigrationRevertService;
  let media: TicketAttachmentMediaProvider;
  const createdBatches: string[] = [];

  const scope = () => ({ tenantId, schemaName });
  const sql = <T = Record<string, unknown>>(query: string, params: unknown[] = []) =>
    runInTenantSchema(ds, schemaName, (qr) => qr.query(query, params) as Promise<T[]>);
  const zipFile = (buffer: Buffer, name: string) => ({
    originalname: name,
    mimetype: 'application/zip',
    size: buffer.length,
    buffer,
  });
  const documentFor = (offset: number) => String(1_000_000_000 + run * 10 + offset);

  async function simulatedBatch(
    clientIds: number[],
    methods: string[] = [],
    extra: UispFixtureOptions = {},
  ): Promise<string> {
    const files = [];
    for (const [index, clientId] of clientIds.entries()) {
      files.push(
        zipFile(
          await buildSyntheticUispZip({
            clientId,
            document: documentFor(clientId - run * 10),
            planIds: [planA, planB],
            tagIds: [tagExternal],
            cycleDay,
            methodId: methods[index] ?? methodId,
            ...extra,
          }),
          `${clientId}.zip`,
        ),
      );
    }
    const summary = await batches.createBatch(scope(), files, actorId);
    createdBatches.push(summary.id);
    await expect(simulation.simulate(tenantId, summary.id)).resolves.toBe('SIMULADO');
    return summary.id;
  }

  async function promoteNow(batchId: string): Promise<string> {
    await promotion.requestPromotion(scope(), batchId, actorId);
    const job = promoteJobs.pop()!;
    expect(job).toEqual({ version: 1, tenantId, batchId, actorId });
    return promotion.promote(job.tenantId, job.batchId, job.actorId);
  }

  async function countsFor(batchId: string) {
    const [row] = await sql<Record<string, number>>(
      `SELECT
         (SELECT COUNT(*) FROM subscribers WHERE import_batch_id = $1)::int AS subscribers,
         (SELECT COUNT(*) FROM contracts WHERE import_batch_id = $1)::int AS contracts,
         (SELECT COUNT(*) FROM crm_lifecycle_changes
           WHERE batch_id = $1 AND source = 'IMPORTADO')::int AS history,
         (SELECT COUNT(*) FROM billing_documents WHERE import_batch_id = $1)::int AS documents,
         (SELECT COUNT(*) FROM billing_document_lines l JOIN billing_documents d ON d.id = l.document_id
           WHERE d.import_batch_id = $1)::int AS lines,
         (SELECT COUNT(*) FROM billing_payments WHERE import_batch_id = $1)::int AS payments,
         (SELECT COUNT(*) FROM billing_payment_allocations a JOIN billing_payments p ON p.id = a.payment_id
           WHERE p.import_batch_id = $1)::int AS allocations,
         (SELECT COUNT(*) FROM support_tickets WHERE import_batch_id = $1)::int AS tickets,
         (SELECT COUNT(*) FROM subscriber_documents WHERE import_batch_id = $1)::int AS supports,
         (SELECT COUNT(*) FROM subscriber_tag_assignments WHERE import_batch_id = $1)::int AS tags`,
      [batchId],
    );
    return row!;
  }

  beforeAll(async () => {
    ds = new DataSource({
      ...dataSourceOptions,
      entities: [
        Party,
        PartyRole,
        PartyPrivacyMarkEntity,
        PartyContact,
        CatalogItem,
        PlanDetail,
        CatalogPriceHistory,
        MediaAsset,
      ],
      migrations: [],
      logging: false,
      extra: { max: 4, connectionTimeoutMillis: 5000 },
    });
    await ds.initialize();
    const [tenant] = (await ds.query(
      `SELECT id::text, schema_name FROM public.tenants WHERE slug = $1 AND status = 'ACTIVE'`,
      [tenantSlug],
    )) as Array<{ id: string; schema_name: string }>;
    if (!tenant || !isValidSchemaName(tenant.schema_name)) {
      throw new Error('El tenant de pruebas no existe o no está activo.');
    }
    tenantId = tenant.id;
    schemaName = tenant.schema_name;
    const [migrated] = (await ds.query(`SELECT to_regclass($1) IS NOT NULL AS ready`, [
      `"${schemaName}".subscriber_documents`,
    ])) as Array<{ ready: boolean }>;
    if (!migrated?.ready) throw new Error('El tenant de pruebas no tiene la migración 199.');

    const [tag] = await sql<{ id: string }>(
      `INSERT INTO subscriber_tags (tenant_id, name, color, created_by)
       VALUES ($1, $2, '#123456', $3) RETURNING id::text`,
      [tenantId, `Importada ${run}`, actorId],
    );
    tagId = tag!.id;
    const mapping = (kind: string, value: string, action: string, target: string | null) =>
      sql(
        `INSERT INTO migration_mappings
           (tenant_id, source_system, kind, external_value, action, target_ref, created_by)
         VALUES ($1, 'UISP', $2, $3, $4, $5, $6)
         ON CONFLICT (tenant_id, source_system, kind, external_value) DO NOTHING`,
        [tenantId, kind, value, action, target, actorId],
      );
    await mapping('PLAN', String(planA), 'EQUIVALE', planId);
    await mapping('PLAN', String(planB), 'EQUIVALE', planId);
    await mapping('CICLO', String(cycleDay), 'EQUIVALE', String(cycleDay));
    await mapping('METODO_PAGO', methodId, 'EQUIVALE', 'EFECTIVO');
    await mapping('ETIQUETA', String(tagExternal), 'EQUIVALE', tagId);

    const crm = new CrmMigrationImportAdapter(
      config,
      new PartyWriteAdapter(config, new PrivacyMarksAdapter(ds)),
      catalog as never,
      new PrivacyMarksAdapter(ds),
      new PrivacyRequestsReadAdapter(ds),
    );
    const billing = new BillingMigrationImportAdapter();
    media = new TicketAttachmentMediaProvider(ds, storage as never, config, queue as never);
    const support = new AssuranceMigrationImportAdapter(media);
    const tags = new SubscriberTagsService(
      ds,
      audit as never,
      {
        activeMarks: jest.fn().mockResolvedValue({}),
      } as never,
    );
    const titularLookup = new CrmMigrationTitularLookupAdapter(
      {
        activeMarks: jest.fn().mockResolvedValue({}),
      } as never,
      new PrivacyRequestsReadAdapter(ds),
    );
    batches = new MigrationBatchesService(
      ds,
      storage as never,
      queue as never,
      crypto,
      audit as never,
      {} as never,
    );
    simulation = new MigrationSimulationService(
      ds,
      storage as never,
      crypto,
      titularLookup,
      billing,
    );
    const workOrderImport = new WfmMigrationWorkOrderImportAdapter();
    promotion = new MigrationPromotionService(
      ds,
      storage as never,
      queue as never,
      crypto,
      simulation,
      titularLookup,
      crm,
      billing,
      support,
      tags,
      audit as never,
      new UsersMigrationDirectoryAdapter(),
      workOrderImport,
    );
    reversion = new MigrationRevertService(
      ds,
      storage as never,
      crm,
      billing,
      support,
      new TasksMigrationReferencesAdapter(),
      tags,
      audit as never,
      workOrderImport,
    );
  });

  afterAll(async () => {
    if (!ds?.isInitialized) return;
    try {
      for (const batchId of [...createdBatches].reverse()) {
        await reversion.revert(scope(), batchId, actorId).catch(() => undefined);
      }
      // La reversión retira (deleted_at) los activos de adjuntos de tickets sin borrar la fila de
      // public.media_assets: sin esta limpieza se acumulan en la base compartida de integración y
      // rompen la prueba de la 032 (su down restaura el CHECK sin ticket_attachment).
      await ds.query(
        `DELETE FROM public.media_assets
          WHERE tenant_schema = $1 AND usage = 'ticket_attachment' AND deleted_at IS NOT NULL`,
        [schemaName],
      );
      await sql(`DELETE FROM migration_batches WHERE id = ANY($1::uuid[])`, [createdBatches]);
      await sql(
        `DELETE FROM migration_mappings
          WHERE tenant_id = $1 AND source_system = 'UISP'
            AND external_value = ANY($2::varchar[])`,
        [tenantId, [String(planA), String(planB), methodId, String(tagExternal)]],
      );
      await sql(`DELETE FROM subscriber_tags WHERE id = $1`, [tagId]);
      await sql(`DELETE FROM migration_mappings WHERE tenant_id = $1 AND created_by = $2`, [
        tenantId,
        actorId,
      ]);
    } finally {
      await ds.destroy();
    }
  });

  it('CA-6/CA-3: promueve el lote completo, concilia y deja los cobros como IMPORTADO', async () => {
    const clientId = run * 10 + 1;
    const batchId = await simulatedBatch([clientId]);
    await expect(promoteNow(batchId)).resolves.toBe('CONCILIADO');

    const report = MigrationBatchReportSchema.parse(await batches.getReport(scope(), batchId));
    expect(report.status).toBe('CONCILIADO');
    expect(report.promotion).toMatchObject({
      procesamiento: 'COMPLETADO',
      promovidos: {
        SUSCRIPTOR: 1,
        CONTRATO: 2,
        DOCUMENTO_COBRO: 3,
        PAGO: 2,
        TICKET: 2,
        SOPORTE_DOCUMENTAL: 2,
      },
      existentes: {},
      rechazados: {},
      etiquetasAsignadas: 1,
      periodosSuspension: 4,
      aplicaciones: 2,
    });
    expect(report.reconciliation).toMatchObject({
      resultado: 'CONCILIADO',
      titulares: 1,
      conciliados: 1,
      diferencias: [],
    });
    expect(await countsFor(batchId)).toEqual({
      subscribers: 1,
      contracts: 2,
      history: 4,
      documents: 3,
      lines: 3,
      payments: 2,
      allocations: 2,
      tickets: 2,
      supports: 2,
      tags: 1,
    });

    // Titular: documento cifrado + HMAC, party CUSTOMER; el estrato no fija IVA del contrato.
    const [subscriber] = await sql<Record<string, unknown>>(
      `SELECT s.document_number_encrypted, s.document_number_hmac, s.stratum, s.status,
              s.party_id, p.document_number_hmac AS party_hmac,
              (SELECT COUNT(*)::int FROM party_role r WHERE r.party_id = p.id AND r.role = 'CUSTOMER') AS roles
         FROM subscribers s LEFT JOIN party p ON p.id = s.party_id
        WHERE s.external_id = $1`,
      [`uisp:client:${clientId}`],
    );
    // PROSPECT: UISP no trae responsabilidad de IVA (ck_subscribers_fiscal_complete_when_active).
    expect(subscriber).toMatchObject({ status: 'PROSPECT', stratum: 3, roles: 1 });
    expect(subscriber!['document_number_hmac']).toBe(crypto.documentHmac(documentFor(1)));
    expect(String(subscriber!['document_number_encrypted'])).not.toContain(documentFor(1));

    // Contrato: plan congelado, estrato pendiente de evidencia y sin vat_snapshot (ADR-093).
    const contracts = await sql<Record<string, unknown>>(
      `SELECT status, billing_cycle_day, installation_stratum, stratum_evidence_media_id,
              vat_snapshot, plan_snapshot_json->>'importedFrom' AS imported_from
         FROM contracts WHERE import_batch_id = $1`,
      [batchId],
    );
    expect(contracts).toHaveLength(2);
    for (const contract of contracts) {
      expect(contract).toMatchObject({
        status: 'ACTIVE',
        billing_cycle_day: cycleDay,
        installation_stratum: 3,
        stratum_evidence_media_id: null,
        vat_snapshot: null,
        imported_from: 'UISP',
      });
    }

    // CA-4: ningún documento importado tiene número propio, periodo ni datos fiscales.
    const documents = await sql<Record<string, unknown>>(
      `SELECT status, number, period_id, external_number, external_pdf_key, buyer_snapshot
         FROM billing_documents WHERE import_batch_id = $1 ORDER BY external_number`,
      [batchId],
    );
    expect(documents.map((row) => row['status'])).toEqual(['IMPORTADO', 'IMPORTADO', 'IMPORTADO']);
    expect(documents.every((row) => row['number'] === null && row['period_id'] === null)).toBe(
      true,
    );
    expect(documents.map((row) => row['external_number'])).toEqual([
      'SINT-2023-1',
      'SINT-2023-2',
      'SINT-2023-3',
    ]);
    const pdfKeys = documents.map((row) => row['external_pdf_key']).filter(Boolean) as string[];
    expect(pdfKeys).toHaveLength(2);
    for (const key of pdfKeys) {
      // H1: en reposo cifrado (IWE1) con la clave PII; descifrado es el PDF de UISP.
      expect(key.startsWith(`${schemaName}/billing-imported/`)).toBe(true);
      const stored = objects.get(key)!;
      expect(stored.subarray(0, 4).toString('latin1')).toBe('IWE1');
      expect(decryptStored(stored).subarray(0, 5).toString('latin1')).toBe('%PDF-');
    }

    // Tickets: origen MIGRATION, número UISP-, comentario privado de UISP → interno.
    const tickets = await sql<Record<string, unknown>>(
      `SELECT t.ticket_number, t.source::text AS source, t.status::text AS status,
              (SELECT bool_and(c.is_internal) FROM ticket_comments c WHERE c.ticket_id = t.id) AS internal,
              (SELECT COUNT(*)::int FROM ticket_comments c WHERE c.ticket_id = t.id) AS comments
         FROM support_tickets t WHERE t.import_batch_id = $1 ORDER BY t.ticket_number`,
      [batchId],
    );
    expect(tickets).toEqual([
      expect.objectContaining({
        source: 'MIGRATION',
        status: 'PENDING_CUSTOMER',
        comments: 1,
        internal: true,
      }),
      expect.objectContaining({ source: 'MIGRATION', status: 'CLOSED', comments: 0 }),
    ]);
    expect(String(tickets[0]!['ticket_number'])).toMatch(/^UISP-\d+$/u);

    // Soportes: sin nombre de archivo; tipo por firma; archivo en storage.
    const supports = await sql<Record<string, unknown>>(
      `SELECT kind, content_type, origin, visibility, storage_key, sha256 FROM subscriber_documents
        WHERE import_batch_id = $1 ORDER BY kind`,
      [batchId],
    );
    expect(supports.map((row) => [row['kind'], row['content_type']])).toEqual([
      ['IMAGEN', 'image/jpeg'],
      ['PDF', 'application/pdf'],
    ]);
    for (const support of supports) {
      expect(support).toMatchObject({ origin: 'IMPORTADO', visibility: 'INTERNA' });
      expect(String(support['storage_key'])).not.toMatch(/contrato|fachada/u);
      const stored = objects.get(String(support['storage_key']))!;
      expect(stored.subarray(0, 4).toString('latin1')).toBe('IWE1');
      // H7: la huella se calcula sobre el contenido promovido.
      expect(createHash('sha256').update(decryptStored(stored)).digest('hex')).toBe(
        support['sha256'],
      );
    }
  });

  it('D3: repetir la promoción y reimportar el mismo ZIP no duplica nada', async () => {
    const clientId = run * 10 + 2;
    const first = await simulatedBatch([clientId]);
    await promoteNow(first);
    const before = await countsFor(first);

    // Reintento del job sobre el mismo lote (promoción interrumpida).
    await sql(
      `UPDATE migration_batches
          SET status = 'CARGADO', promotion = jsonb_set(promotion, '{procesamiento}', '"FALLIDO"'::jsonb),
              reconciled_at = NULL
        WHERE id = $1`,
      [first],
    );
    await expect(promoteNow(first)).resolves.toBe('CONCILIADO');
    expect(await countsFor(first)).toEqual(before);

    // Segundo lote con el mismo cliente: todo existe por external_id.
    const second = await simulatedBatch([clientId]);
    await expect(promoteNow(second)).resolves.toBe('CONCILIADO');
    const report = MigrationBatchReportSchema.parse(await batches.getReport(scope(), second));
    expect(report.counts.observaciones.YA_IMPORTADO).toBe(1);
    expect(report.promotion?.promovidos).toEqual({});
    expect(report.promotion?.existentes).toMatchObject({
      SUSCRIPTOR: 1,
      CONTRATO: 2,
      DOCUMENTO_COBRO: 3,
      PAGO: 2,
      TICKET: 2,
      SOPORTE_DOCUMENTAL: 2,
    });
    expect(await countsFor(second)).toEqual({
      subscribers: 0,
      contracts: 0,
      history: 0,
      documents: 0,
      lines: 0,
      payments: 0,
      allocations: 0,
      tickets: 0,
      supports: 0,
      tags: 0,
    });
    const [{ total }] = (await sql<{ total: number }>(
      `SELECT COUNT(*)::int AS total FROM subscribers WHERE external_id = $1`,
      [`uisp:client:${clientId}`],
    )) as [{ total: number }];
    expect(total).toBe(1);

    // La reversión del primero queda bloqueada mientras otro lote referencie... nada nuevo:
    // el segundo no creó filas, así que se revierte primero él y luego el primero.
    await expect(reversion.revert(scope(), second, actorId)).resolves.toMatchObject({
      status: 'REVERTIDO',
    });
  });

  it('D6: una diferencia deja el lote PROMOVIDO con el informe por titular', async () => {
    const clientId = run * 10 + 3;
    // Método de pago sin equivalencia: los pagos no se promueven y lo pagado no cuadra.
    const batchId = await simulatedBatch([clientId], [randomUUID()]);
    await expect(promoteNow(batchId)).resolves.toBe('PROMOVIDO');
    const report = MigrationBatchReportSchema.parse(await batches.getReport(scope(), batchId));
    expect(report.status).toBe('PROMOVIDO');
    const reconciliation = MigrationReconciliationReportSchema.parse(report.reconciliation);
    expect(reconciliation).toMatchObject({
      resultado: 'CON_DIFERENCIAS',
      titulares: 1,
      conciliados: 0,
    });
    expect(reconciliation.diferencias).toEqual([
      expect.objectContaining({
        externalId: `uisp:client:${clientId}`,
        facturado: { uisp: '240.00', iwana: '240.00' },
        pagado: { uisp: '160.00', iwana: '0.00' },
        saldo: { uisp: '80.00', iwana: '240.00' },
      }),
    ]);
    // Sin PII en el informe.
    expect(JSON.stringify(report)).not.toMatch(
      new RegExp(`${documentFor(3)}|Titular|Sintético`, 'u'),
    );
    // Reconciliar de nuevo es posible y no cambia el resultado.
    await expect(promotion.reconcile(scope(), batchId, actorId)).resolves.toMatchObject({
      resultado: 'CON_DIFERENCIAS',
    });
  });

  it('CA-4 + D14: un pago propio sí cubre deuda IMPORTADA; un pago importado solo desde la promoción', async () => {
    const [document] = await sql<{ id: string; subscriber_id: string }>(
      `SELECT id::text, subscriber_id::text FROM billing_documents
        WHERE status = 'IMPORTADO' AND tenant_id = $1 LIMIT 1`,
      [tenantId],
    );
    const [payment] = await sql<{ id: string }>(
      `INSERT INTO billing_payments (tenant_id, subscriber_id, method, amount, paid_at, idempotency_key, created_by)
       VALUES ($1, $2, 'EFECTIVO', 10, CURRENT_DATE, $3, $4) RETURNING id::text`,
      [tenantId, document!.subscriber_id, `it-import-guard-${run}`, actorId],
    );
    // ADR-110 D14 (migración 200): la deuda importada es cobrable con un pago de iWana.
    const [allocation] = await sql<{ id: string }>(
      `INSERT INTO billing_payment_allocations (tenant_id, payment_id, document_id, amount)
       VALUES ($1, $2, $3, 10) RETURNING id::text`,
      [tenantId, payment!.id, document!.id],
    );
    await sql(`DELETE FROM billing_payment_allocations WHERE id = $1`, [allocation!.id]);
    // Un pago importado sigue reservado a la promoción.
    const [importedPayment] = await sql<{ id: string }>(
      `SELECT id::text FROM billing_payments
        WHERE tenant_id = $1 AND import_batch_id IS NOT NULL LIMIT 1`,
      [tenantId],
    );
    await expect(
      sql(
        `INSERT INTO billing_payment_allocations (tenant_id, payment_id, document_id, amount)
         VALUES ($1, $2, $3, 0.01)`,
        [tenantId, importedPayment!.id, document!.id],
      ),
    ).rejects.toMatchObject({ code: '23514' });
    await expect(
      sql(`UPDATE billing_documents SET status = 'EMITIDO' WHERE id = $1`, [document!.id]),
    ).rejects.toMatchObject({ code: '23514' });
    await sql(`DELETE FROM billing_payments WHERE id = $1`, [payment!.id]);
  });

  it('D7: la reversión se bloquea si algo posterior referencia el lote y luego retira todo', async () => {
    const clientId = run * 10 + 4;
    const batchId = await simulatedBatch([clientId]);
    await promoteNow(batchId);
    const [subscriber] = await sql<{ id: string; party_id: string }>(
      `SELECT id::text, party_id::text FROM subscribers WHERE import_batch_id = $1`,
      [batchId],
    );
    const pdfAndSupports = await sql<{ key: string }>(
      `SELECT external_pdf_key AS key FROM billing_documents
        WHERE import_batch_id = $1 AND external_pdf_key IS NOT NULL
       UNION ALL
       SELECT storage_key FROM subscriber_documents WHERE import_batch_id = $1`,
      [batchId],
    );
    expect(pdfAndSupports).toHaveLength(4);

    // Pago nuevo de iWana sobre el titular importado → bloqueo con motivo.
    const [payment] = await sql<{ id: string }>(
      `INSERT INTO billing_payments (tenant_id, subscriber_id, method, amount, paid_at, idempotency_key, created_by)
       VALUES ($1, $2, 'EFECTIVO', 5, CURRENT_DATE, $3, $4) RETURNING id::text`,
      [tenantId, subscriber!.id, `it-revert-block-${run}`, actorId],
    );
    await expect(reversion.revert(scope(), batchId, actorId)).rejects.toMatchObject({
      response: {
        code: 'MIGRATION_REVERT_BLOCKED',
        details: { blockers: [{ motivo: 'PAGO_POSTERIOR', cantidad: 1 }] },
      },
    });
    // Nada se tocó.
    expect((await countsFor(batchId)).subscribers).toBe(1);

    await sql(`DELETE FROM billing_payments WHERE id = $1`, [payment!.id]);
    const result = MigrationRevertResultSchema.parse(
      await reversion.revert(scope(), batchId, actorId),
    );
    expect(result).toEqual({
      id: batchId,
      status: 'REVERTIDO',
      retirados: {
        SUSCRIPTOR: 1,
        CONTRATO: 2,
        DOCUMENTO_COBRO: 3,
        PAGO: 2,
        TICKET: 2,
        // Ola D: la reversión siempre informa las OT importadas retiradas; este ZIP no trae tareas.
        TAREA: 0,
        SOPORTE_DOCUMENTAL: 2,
      },
      etiquetasRetiradas: 1,
      // Valor real calculado por la reversión (spec MOD09 adjuntos §2.3): el ZIP por defecto no
      // referencia adjuntos desde sus comentarios (su `adjunto.txt` queda suelto), así que no
      // se importó ninguno y no hay ninguno que retirar.
      adjuntosTicketsRetirados: 0,
      tercerosConservados: 0,
    });
    expect(await countsFor(batchId)).toEqual({
      subscribers: 0,
      contracts: 0,
      history: 0,
      documents: 0,
      lines: 0,
      payments: 0,
      allocations: 0,
      tickets: 0,
      supports: 0,
      tags: 0,
    });
    const [{ parties }] = (await sql<{ parties: number }>(
      `SELECT COUNT(*)::int AS parties FROM party WHERE id = $1`,
      [subscriber!.party_id],
    )) as [{ parties: number }];
    expect(parties).toBe(0);
    for (const { key } of pdfAndSupports) expect(objects.has(key)).toBe(false);
    const report = await batches.getReport(scope(), batchId);
    expect(report.status).toBe('REVERTIDO');
  });

  /** Reescribe la carga cifrada de las intermedias de una entidad del lote. */
  async function mutateStaging(
    batchId: string,
    entity: string,
    mutate: (
      payload: { raw: Record<string, unknown>; source: Record<string, unknown> },
      index: number,
    ) => void,
  ): Promise<void> {
    const rows = await sql<{ id: string; payload_encrypted: string }>(
      `SELECT id::text, payload_encrypted FROM migration_staging_records
        WHERE batch_id = $1 AND entity = $2 ORDER BY external_id`,
      [batchId, entity],
    );
    for (const [index, row] of rows.entries()) {
      const payload = crypto.decryptPayload<{
        raw: Record<string, unknown>;
        source: Record<string, unknown>;
      }>(row.payload_encrypted);
      mutate(payload, index);
      await sql(`UPDATE migration_staging_records SET payload_encrypted = $2 WHERE id = $1`, [
        row.id,
        crypto.encryptPayload(payload),
      ]);
    }
  }

  async function rejectionsOf(batchId: string, entity: string) {
    return sql<{ rejection_reason: string; total: number }>(
      `SELECT rejection_reason, COUNT(*)::int AS total FROM migration_staging_records
        WHERE batch_id = $1 AND entity = $2 AND status = 'RECHAZADO'
        GROUP BY rejection_reason ORDER BY rejection_reason`,
      [batchId, entity],
    );
  }

  /**
   * Las pruebas de rechazo en promoción alteran las intermedias después de simular; la
   * revalidación previa a la primera promoción las regeneraría desde el ZIP, así que se omite
   * aquí para ejercitar las defensas propias de la promoción (como en un reintento).
   */
  const skipRestage = () =>
    jest.spyOn(simulation, 'restageForPromotion').mockResolvedValueOnce(false);

  it('rechazos de cobro: SIN_CONTRATO_ASOCIADO cuando ningún contrato del titular se promueve', async () => {
    const batchId = await simulatedBatch([run * 10 + 5]);
    await mutateStaging(batchId, 'CONTRATO', (payload) => {
      payload['raw']['servicePlanId'] = 987654321;
    });
    skipRestage();
    await promoteNow(batchId);
    expect(await rejectionsOf(batchId, 'CONTRATO')).toEqual([
      { rejection_reason: 'PLAN_SIN_EQUIVALENCIA', total: 2 },
    ]);
    expect(await rejectionsOf(batchId, 'DOCUMENTO_COBRO')).toEqual([
      { rejection_reason: 'SIN_CONTRATO_ASOCIADO', total: 3 },
    ]);
    expect(storage.putObject).not.toHaveBeenCalledWith(
      expect.stringContaining(`uisp_invoice_${(run * 10 + 5) * 100}`),
      expect.anything(),
      expect.anything(),
    );
  });

  it('rechazos de cobro: MONTO_O_FECHA_INVALIDOS y ARCHIVO_AUSENTE', async () => {
    const batchId = await simulatedBatch([run * 10 + 6]);
    await mutateStaging(batchId, 'DOCUMENTO_COBRO', (payload, index) => {
      if (index === 0) payload['raw']['total'] = -1;
      if (index === 1) payload['source']['pdfPath'] = 'invoices/no-existe.pdf';
    });
    skipRestage();
    await promoteNow(batchId);
    expect(await rejectionsOf(batchId, 'DOCUMENTO_COBRO')).toEqual([
      { rejection_reason: 'ARCHIVO_AUSENTE', total: 1 },
      { rejection_reason: 'MONTO_O_FECHA_INVALIDOS', total: 1 },
    ]);
  });

  it('H2: suprimir un titular borra sus intermedias y adelanta la purga; el otro titular queda', async () => {
    const batchId = await simulatedBatch([run * 10 + 7, run * 10 + 8]);
    await promoteNow(batchId);
    const [erased] = await sql<{ id: string; external_id: string }>(
      `SELECT promoted_entity_id::text AS id, external_id FROM migration_staging_records
        WHERE batch_id = $1 AND entity = 'SUSCRIPTOR' AND external_id LIKE $2`,
      [batchId, `%:${run * 10 + 7}`],
    );
    const before = await sql<{ total: number }>(
      `SELECT COUNT(*)::int AS total FROM migration_staging_records WHERE batch_id = $1`,
      [batchId],
    );
    const participant = new MigrationTitularErasureParticipant(config);
    const scopeErase = {
      partyId: null,
      subscriberIds: [erased!.id],
      expedienteIds: [],
      userIds: [],
    };
    const runErase = (mode: 'dry-run' | 'apply') =>
      TenantContext.run({ tenantId, schemaName, tenantSlug: tenantSlug! }, () =>
        runInTenantSchema(ds, schemaName, (qr) => participant.apply(scopeErase, qr, mode)),
      );
    const preview = await runErase('dry-run');
    const staging = preview.find((row) => row.table === 'migration_staging_records')!;
    // Titular + 2 contratos + 3 cobros + 2 pagos + 2 tickets + 2 soportes = 12 intermedias.
    expect(staging).toMatchObject({ selected: 12, changed: 0, residual: 12 });
    const applied = await runErase('apply');
    expect(applied.every((row) => row.residual === 0)).toBe(true);
    expect(applied.find((row) => row.table === 'migration_batches')).toMatchObject({ changed: 1 });
    const [after] = await sql<{ total: number; mine: number; due: boolean }>(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE external_id = $2)::int AS mine,
              (SELECT purge_after <= now() + interval '1 second' FROM migration_batches WHERE id = $1) AS due
         FROM migration_staging_records WHERE batch_id = $1`,
      [batchId, erased!.external_id],
    );
    expect(after).toMatchObject({ total: before[0]!.total - 12, mine: 0, due: true });
    expect((await runErase('apply')).every((row) => row.changed === 0)).toBe(true);
  });

  describe('H2: un titular suprimido que también está en otros lotes o se promueve a medias', () => {
    const inTenant = <T>(operation: () => Promise<T>) =>
      TenantContext.run({ tenantId, schemaName, tenantSlug: tenantSlug! }, operation);
    const erasedKeys = {
      hashKey: resolvePiiHashKey(config),
      activeEncryptionKey: loadPiiAesGcmKeyPair(config).activeKey,
      previousEncryptionKey: null,
    };
    /** Intermedias por titular de un lote: la fila del cliente y sus dependientes. */
    async function stagedBy(
      batchId: string,
      clientId: number,
      query: (text: string, params: unknown[]) => Promise<unknown>,
    ): Promise<number> {
      const rows = (await query(
        `SELECT external_id, payload_encrypted FROM migration_staging_records WHERE batch_id = $1`,
        [batchId],
      )) as Array<{ external_id: string; payload_encrypted: string }>;
      const own = `uisp:client:${clientId}`;
      return rows.filter(
        (row) =>
          row.external_id === own ||
          crypto.decryptPayload<{ derived?: { clientExternalId?: string } }>(row.payload_encrypted)
            .derived?.clientExternalId === own,
      ).length;
    }
    /** Supresión ya confirmada de un cliente todavía sin suscriptor promovido en el lote. */
    const eraseStaged = (clientId: number) =>
      inTenant(() =>
        runInTenantSchema(ds, schemaName, (qr) =>
          new MigrationTitularErasureParticipant(config).apply(
            {
              partyId: null,
              subscriberIds: [],
              expedienteIds: [],
              userIds: [],
              relatedIds: { subscriberExternalIds: [`uisp:client:${clientId}`] },
            },
            qr,
            'apply',
          ),
        ),
      );

    it('la supresión completa alcanza el lote donde se rechazó y el que no se ha promovido', async () => {
      const [erased, twin, other, untouched] = [161, 162, 163, 164].map((n) => run * 10 + n) as [
        number,
        number,
        number,
        number,
      ];
      const promoted = await simulatedBatch([erased]);
      await promoteNow(promoted);
      // Otro cliente de UISP con el mismo documento: se rechaza por TITULAR_EXISTENTE.
      const files = [];
      for (const [clientId, document] of [
        [twin, documentFor(161)],
        [other, documentFor(163)],
      ] as const) {
        files.push(
          zipFile(
            await buildSyntheticUispZip({
              clientId,
              document,
              planIds: [planA, planB],
              tagIds: [tagExternal],
              cycleDay,
              methodId,
            }),
            `${clientId}.zip`,
          ),
        );
      }
      const { id: rejected } = await batches.createBatch(scope(), files, actorId);
      createdBatches.push(rejected);
      await simulation.simulate(tenantId, rejected);
      const [twinRow] = await sql<{ rejection_reason: string }>(
        `SELECT rejection_reason FROM migration_staging_records
          WHERE batch_id = $1 AND external_id = $2`,
        [rejected, `uisp:client:${twin}`],
      );
      expect(twinRow).toEqual({ rejection_reason: 'TITULAR_EXISTENTE' });
      // El mismo cliente de UISP, simulado de nuevo con otro documento.
      const again = await simulatedBatch([erased], [], { document: documentFor(169) });
      const unrelated = await simulatedBatch([untouched]);
      const total = await stagedBy(rejected, twin, sql);
      const kept = await stagedBy(rejected, other, sql);
      expect(total).toBeGreaterThan(1);

      const [subscriber] = await sql<{ party_id: string }>(
        `SELECT party_id::text FROM subscribers WHERE import_batch_id = $1`,
        [promoted],
      );
      const adapter = createErasureAdapter(config, storage as never);
      // Irreversible: se aplica con el orden real de participantes y se deshace al final.
      const outcome = await inTenant(() =>
        runInTenantSchema(ds, schemaName, async (qr) => {
          await qr.startTransaction();
          try {
            await qr.query(`SELECT set_config('iwana.titular_erasure', 'on', true)`);
            const erasure = await adapter.resolveCliScope(
              {
                requestId: randomUUID(),
                partyId: subscriber!.party_id,
                requesterDocumentHmac: null,
              },
              [],
              qr,
              schemaName,
              erasedKeys,
            );
            const { results } = await adapter.applyScope(erasure, qr, 'apply');
            const query = (text: string, params: unknown[]) => qr.query(text, params);
            const lots = (await qr.query(
              `SELECT id::text, counts, purge_after <= now() + interval '1 second' AS due
                 FROM migration_batches WHERE id = ANY($1::uuid[])`,
              [[promoted, rejected, again, unrelated]],
            )) as Array<{ id: string; counts: unknown; due: boolean }>;
            const blocked: Record<string, boolean[]> = {};
            for (const lot of lots) {
              blocked[lot.id] = [lot.due, await hasErasedTitular(qr, tenantId, lot.id, lot.counts)];
            }
            return {
              residual: results.reduce((sum, row) => sum + row.residual, 0),
              twin: await stagedBy(rejected, twin, query),
              other: await stagedBy(rejected, other, query),
              again: await stagedBy(again, erased, query),
              unrelated: await stagedBy(unrelated, untouched, query),
              blocked,
            };
          } finally {
            await qr.rollbackTransaction();
          }
        }),
      );
      expect(outcome).toEqual({
        residual: 0,
        twin: 0,
        other: kept,
        again: 0,
        unrelated: await stagedBy(unrelated, untouched, sql),
        blocked: {
          [promoted]: [true, true],
          [rejected]: [true, true],
          [again]: [true, true],
          [unrelated]: [false, false],
        },
      });
    });

    it.each([
      ['vigente', false],
      ['ya anonimizada', true],
    ])('ficha %s sin suscriptor ni expediente', async (_case, anonymized) => {
      const clientId = run * 10 + (anonymized ? 171 : 170);
      const document = documentFor(clientId - run * 10);
      const batchId = await simulatedBatch([clientId]);
      const staged = await stagedBy(batchId, clientId, sql);
      const adapter = createErasureAdapter(config, storage as never);
      const left = await inTenant(() =>
        runInTenantSchema(ds, schemaName, async (qr) => {
          await qr.startTransaction();
          try {
            await qr.query(`SELECT set_config('iwana.titular_erasure', 'on', true)`);
            const { partyId } = await new PartyWriteAdapter(
              config,
              new PrivacyMarksAdapter(ds),
            ).ensurePartyWithRole(
              {
                partyType: 'NATURAL' as never,
                documentType: 'CC' as never,
                documentNumber: document,
                displayName: 'Ficha ficticia',
              },
              'CUSTOMER' as never,
              { manager: qr.manager, actorUserId: actorId },
            );
            const target = {
              requestId: randomUUID(),
              partyId,
              requesterDocumentHmac: crypto.documentHmac(document),
            };
            const erase = async () =>
              adapter.applyScope(
                await adapter.resolveCliScope(target, [], qr, schemaName, erasedKeys),
                qr,
                'apply',
              );
            if (anonymized) {
              // Anonimizada antes de que esa persona volviera a aparecer en un lote.
              await adapter.applyScope(
                await adapter.resolveCliScope(
                  { ...target, requesterDocumentHmac: null },
                  [],
                  qr,
                  schemaName,
                  erasedKeys,
                ),
                qr,
                'apply',
              );
            }
            await erase();
            return await stagedBy(batchId, clientId, (text, params) => qr.query(text, params));
          } finally {
            await qr.rollbackTransaction();
          }
        }),
      );
      expect(staged).toBeGreaterThan(1);
      expect(left).toBe(anonymized ? staged : 0);
    });

    it('reintentar un lote CARGADO no reconstruye al titular suprimido y pedirlo de nuevo da 409', async () => {
      const [erased, other] = [run * 10 + 165, run * 10 + 166];
      const batchId = await simulatedBatch([erased, other]);
      await promotion.requestPromotion(scope(), batchId, actorId);
      const job = promoteJobs.pop()!;
      await eraseStaged(erased);

      await expect(promotion.promote(job.tenantId, job.batchId, job.actorId)).rejects.toMatchObject(
        { code: 'MIGRATION_BATCH_ERASURE_PENDING' },
      );
      await promotion.markFailed(tenantId, batchId);

      expect(await stagedBy(batchId, erased, sql)).toBe(0);
      expect((await countsFor(batchId)).subscribers).toBe(0);
      await expect(promotion.requestPromotion(scope(), batchId, actorId)).rejects.toMatchObject({
        status: 409,
        response: { code: 'MIGRATION_BATCH_ERASURE_PENDING' },
      });
      expect(promoteJobs).toEqual([]);
      // Con conteos ilegibles no se afirma que haya un titular suprimido.
      await sql(`UPDATE migration_batches SET counts = counts || '{"futuro":1}' WHERE id = $1`, [
        batchId,
      ]);
      await expect(promotion.requestPromotion(scope(), batchId, actorId)).rejects.toMatchObject({
        response: { code: 'MIGRATION_BATCH_NOT_PROMOTABLE' },
      });
    });

    it('suprimirlo con la promoción en curso no lo crea; los demás titulares se promueven', async () => {
      const [other, erased] = [run * 10 + 167, run * 10 + 168];
      const batchId = await simulatedBatch([other, erased]);
      await promotion.requestPromotion(scope(), batchId, actorId);
      const job = promoteJobs.pop()!;
      const read = storage.getObject.getMockImplementation()!;
      let reads = 0;
      storage.getObject.mockImplementation(async (key: string) => {
        // Las dos primeras lecturas reconstruyen las intermedias; la tercera ya es del bucle.
        reads += 1;
        if (reads === 3) await eraseStaged(erased);
        return read(key);
      });
      try {
        await promotion.promote(job.tenantId, job.batchId, job.actorId);
      } finally {
        storage.getObject.mockImplementation(read);
      }
      const created = await sql<{ external_id: string }>(
        `SELECT external_id FROM subscribers WHERE import_batch_id = $1`,
        [batchId],
      );
      expect(created).toEqual([{ external_id: `uisp:client:${other}` }]);
      expect(await stagedBy(batchId, erased, sql)).toBe(0);
    });
  });

  it('E2E R4.1: un lote de 3 ZIP del fixture por defecto promueve los 3 titulares', async () => {
    // Catálogo comercial REAL, como en el worker: sin TenantContext heredado del request, y un
    // plan creado como lo hace POST /commercial/catalog/plans más su precio RESIDENTIAL vigente.
    const realCatalog = new CommercialCatalogReadAdapter(ds);
    const doubleSnapshot = catalog.createSnapshot.getMockImplementation()!;
    let promotedBatch: string | undefined;
    catalog.createSnapshot.mockImplementation((...args: unknown[]) =>
      (realCatalog.createSnapshot as (...a: unknown[]) => Promise<never>)(...args),
    );
    const realPlanId = randomUUID();
    await sql(
      `INSERT INTO catalog_items (id, tenant_id, type, name, vat_concept, is_active)
       VALUES ($1, $2, 'PLAN', $3, 'INTERNET_ACCESS', true)`,
      [realPlanId, tenantId, `Plan QA importación ${run}`],
    );
    await sql(
      `INSERT INTO plan_details (item_id, download_speed_mbps, upload_speed_mbps, technology)
       VALUES ($1, 100, 50, 'FIBER')`,
      [realPlanId],
    );
    await sql(
      `INSERT INTO catalog_price_history
         (item_id, tenant_id, customer_segment, base_price, installation_fee, created_by)
       VALUES ($1, $2, 'RESIDENTIAL', 80000, 0, $3)`,
      [realPlanId, tenantId, actorId],
    );
    try {
      // Mismo escenario que e2e/tests/portal-importacion-uisp-live.spec.ts: CLIENT_IDS 9101–9103,
      // valores por defecto del fixture (planes 501/502, etiqueta 11, ciclo 5, método sintético).
      const clientIds = [9101, 9102, 9103];
      const existing = await sql(
        `SELECT 1 FROM subscribers WHERE external_id LIKE 'uisp:910_' LIMIT 1`,
      );
      expect(existing).toHaveLength(0);
      const mapping = (kind: string, value: string, target: string) =>
        sql(
          `INSERT INTO migration_mappings
           (tenant_id, source_system, kind, external_value, action, target_ref, created_by)
         VALUES ($1, 'UISP', $2, $3, 'EQUIVALE', $4, $5)`,
          [tenantId, kind, value, target, actorId],
        );
      const files = [];
      for (const [index, clientId] of clientIds.entries()) {
        files.push(
          zipFile(
            await buildSyntheticUispZip({
              clientId,
              document: `100000${clientId}`,
              lastName: `Sintético ${index + 1}`,
              stratum: '3',
            }),
            `cliente-${clientId}.zip`,
          ),
        );
      }
      const summary = await batches.createBatch(scope(), files, actorId);
      createdBatches.push(summary.id);
      promotedBatch = summary.id;
      await expect(simulation.simulate(tenantId, summary.id)).resolves.toBe('SIMULADO');
      // Como en el Portal: las equivalencias se resuelven DESPUÉS de simular (D4).
      const simulated = MigrationBatchReportSchema.parse(
        await batches.getReport(scope(), summary.id),
      );
      expect(simulated.counts.entidades.SUSCRIPTOR?.leidos).toBe(3);
      await mapping('PLAN', '501', realPlanId);
      await mapping('PLAN', '502', realPlanId);
      await mapping('ETIQUETA', '11', tagId);
      await mapping('METODO_PAGO', SYNTHETIC_METHOD_ID, 'EFECTIVO');
      await mapping('CICLO', '5', '1');
      await expect(promoteNow(summary.id)).resolves.toBe('CONCILIADO');
      const report = MigrationBatchReportSchema.parse(await batches.getReport(scope(), summary.id));
      expect(report.promotion).toMatchObject({
        promovidos: { SUSCRIPTOR: 3, CONTRATO: 6, DOCUMENTO_COBRO: 9, PAGO: 6 },
        rechazados: {},
      });
      expect(report.reconciliation).toMatchObject({ resultado: 'CONCILIADO', titulares: 3 });
    } finally {
      catalog.createSnapshot.mockImplementation(doubleSnapshot);
      if (promotedBatch) {
        await reversion.revert(scope(), promotedBatch, actorId).catch(() => undefined);
      }
      await sql(`DELETE FROM catalog_items WHERE id = $1`, [realPlanId]);
    }
  });

  it('contactos: un cliente de UISP con dos contactos conserva el principal y el alternativo', async () => {
    const clientId = run * 10 + 9;
    const altPhone = `311${run}`;
    const altEmail = `alterno-${run}@example.invalid`;
    const summary = await batches.createBatch(
      scope(),
      [
        zipFile(
          await buildSyntheticUispZip({
            clientId,
            document: documentFor(9),
            planIds: [planA, planB],
            tagIds: [tagExternal],
            cycleDay,
            methodId,
            extraContacts: [
              {
                email: altEmail,
                phone: altPhone,
                name: 'Contacto Sintético',
                types: [{ id: 2, name: 'General' }],
              },
            ],
          }),
          `${clientId}.zip`,
        ),
      ],
      actorId,
    );
    createdBatches.push(summary.id);
    await expect(simulation.simulate(tenantId, summary.id)).resolves.toBe('SIMULADO');
    const simulated = MigrationBatchReportSchema.parse(
      await batches.getReport(scope(), summary.id),
    );
    expect(simulated.counts.entidades.SUSCRIPTOR?.leidos).toBe(1);
    await expect(promoteNow(summary.id)).resolves.toBe('CONCILIADO');

    const { activeKey, previousKey } = loadPiiAesGcmKeyPair(config);
    const hashKey = resolvePiiHashKey(config);
    const [subscriber] = await sql<{
      party_id: string;
      phone_encrypted: string;
      phone_hmac: string;
      alt_contact_name: string | null;
      alt_contact_phone_encrypted: string | null;
    }>(
      `SELECT party_id::text, phone_encrypted, phone_hmac, alt_contact_name,
              alt_contact_phone_encrypted
         FROM subscribers WHERE import_batch_id = $1`,
      [summary.id],
    );
    expect(decryptAes256Gcm(subscriber!.phone_encrypted, activeKey, previousKey)).toBe(
      '3000000000',
    );
    expect(subscriber!.phone_hmac).toBe(hmacPii('3000000000', hashKey));
    expect(subscriber!.alt_contact_name).toBe('Contacto Sintético');
    expect(subscriber!.alt_contact_phone_encrypted).not.toContain(altPhone);
    expect(decryptAes256Gcm(subscriber!.alt_contact_phone_encrypted!, activeKey, previousKey)).toBe(
      altPhone,
    );

    const contacts = await sql<{
      type: string;
      value: string | null;
      value_encrypted: string;
      value_hmac: string;
      is_primary: boolean;
    }>(
      `SELECT type, value, value_encrypted, value_hmac, is_primary
         FROM party_contact WHERE party_id = $1 ORDER BY is_primary DESC, type, created_at`,
      [subscriber!.party_id],
    );
    const plain = contacts.map((row) => ({
      type: row.type,
      primary: row.is_primary,
      value: decryptAes256Gcm(row.value_encrypted, activeKey, previousKey),
      hmac: row.value_hmac,
      stored: row.value,
    }));
    expect(plain).toEqual([
      {
        type: 'EMAIL',
        primary: true,
        value: 'titular@example.invalid',
        hmac: hmacPii('titular@example.invalid', hashKey),
        stored: null,
      },
      {
        type: 'PHONE',
        primary: true,
        value: '3000000000',
        hmac: hmacPii('3000000000', hashKey),
        stored: null,
      },
      {
        type: 'EMAIL',
        primary: false,
        value: altEmail,
        hmac: hmacPii(altEmail, hashKey),
        stored: null,
      },
      {
        type: 'PHONE',
        primary: false,
        value: altPhone,
        hmac: hmacPii(altPhone, hashKey),
        stored: null,
      },
    ]);

    // La reversión retira el titular y su party, contactos incluidos.
    await expect(reversion.revert(scope(), summary.id, actorId)).resolves.toBeDefined();
    await expect(
      sql(`SELECT 1 FROM party_contact WHERE party_id = $1`, [subscriber!.party_id]),
    ).resolves.toHaveLength(0);
  });

  it('spec 2026-11-15 C: complementa un titular existente, concilia solo lo de UISP, reimporta y revierte', async () => {
    const clientId = run * 10 + 10;
    const document = documentFor(10);
    const ownPhone = `310${run}`;
    const altPhone = `312${run}`;
    const altEmail = `complemento-${run}@example.invalid`;
    const { activeKey, previousKey } = loadPiiAesGcmKeyPair(config);
    const hashKey = resolvePiiHashKey(config);
    const party = new PartyWriteAdapter(config, new PrivacyMarksAdapter(ds));

    // Titular de iWana: teléfono propio, sin correo ni dirección; contrato ACTIVE y factura propia.
    const subscriberId = randomUUID();
    const partyId = await runInTenantSchema(ds, schemaName, async (qr) => {
      const ensured = await party.ensurePartyWithRole(
        {
          partyType: 'NATURAL' as never,
          documentType: 'CC' as never,
          documentNumber: document,
          displayName: 'Titular Propio',
        },
        'CUSTOMER' as never,
        { manager: qr.manager, actorUserId: actorId },
      );
      await qr.query(
        `INSERT INTO subscribers (
           id, tenant_id, party_id, person_type, customer_segment, document_type,
           document_number_encrypted, document_number_hmac, first_name, last_name, stratum,
           phone_encrypted, phone_hmac, vat_treatment, address, status, created_by)
         VALUES ($1, $2, $3, 'NATURAL', 'RESIDENTIAL', 'CC', $4, $5, 'Titular', 'Propio', 3,
           $6, $7, 'EXCLUDED', 'Sin dirección registrada', 'PROSPECT', $8)`,
        [
          subscriberId,
          tenantId,
          ensured.partyId,
          encryptAes256Gcm(document, activeKey),
          crypto.documentHmac(document),
          encryptAes256Gcm(ownPhone, activeKey),
          hmacPii(ownPhone, hashKey),
          actorId,
        ],
      );
      return ensured.partyId;
    });
    const ownContractId = randomUUID();
    await sql(
      `INSERT INTO contracts (id, tenant_id, subscriber_id, status, billing_cycle_day, start_date,
         plan_id, plan_snapshot_json)
       VALUES ($1, $2, $3, 'ACTIVE', $4, '2025-01-01', $5,
         '{"name":"Plan propio","monthlyPrice":"85000.00"}'::jsonb)`,
      [ownContractId, tenantId, subscriberId, cycleDay, planId],
    );
    const [period] = await sql<{ id: string }>(
      `INSERT INTO billing_periods (tenant_id, contract_id, subscriber_id, period_start, due_date,
         period_end, covered_start, generation_date, effective_policy)
       VALUES ($1, $2, $3, '2025-02-01', '2025-02-15', '2025-02-28', '2025-02-01', '2025-02-01',
         '{}'::jsonb) RETURNING id::text`,
      [tenantId, ownContractId, subscriberId],
    );
    const [ownDocument] = await sql<{ id: string }>(
      `INSERT INTO billing_documents (tenant_id, subscriber_id, contract_id, period_id, status,
         number, issue_date, due_date, subtotal, tax_total, total)
       VALUES ($1, $2, $3, $5, 'EMITIDO', $4, '2025-02-01', '2025-02-15', 85000, 0, 85000)
       RETURNING id::text`,
      [tenantId, subscriberId, ownContractId, `FE-IT-${run}`, period!.id],
    );
    await sql(
      `INSERT INTO migration_mappings
         (tenant_id, source_system, kind, external_value, action, target_ref, created_by)
       VALUES ($1, 'UISP', 'TITULAR', $2, 'EQUIVALE', $3, $4)`,
      [tenantId, String(clientId), subscriberId, actorId],
    );
    const zip = () =>
      buildSyntheticUispZip({
        clientId,
        document,
        planIds: [planA, planB],
        tagIds: [tagExternal],
        cycleDay,
        methodId,
        extraContacts: [{ email: altEmail, phone: altPhone, name: 'Contacto Sintético' }],
      });
    const snapshot = async () =>
      (
        await sql<Record<string, unknown>>(
          `SELECT external_id, import_batch_id, email_encrypted, email_hmac, phone_hmac,
                  alt_contact_name, alt_contact_phone_encrypted, address, city,
                  latitude::text AS latitude, longitude::text AS longitude
             FROM subscribers WHERE id = $1`,
          [subscriberId],
        )
      )[0]!;
    const before = await snapshot();

    const summary = await batches.createBatch(scope(), [zipFile(await zip(), 'c.zip')], actorId);
    createdBatches.push(summary.id);
    await expect(simulation.simulate(tenantId, summary.id)).resolves.toBe('SIMULADO');
    const simulated = MigrationBatchReportSchema.parse(
      await batches.getReport(scope(), summary.id),
    );
    expect(simulated.counts.titulares.complementados).toBe(1);
    await expect(promoteNow(summary.id)).resolves.toBe('CONCILIADO');

    // No crea suscriptor; contratos históricos TERMINATED; el historial completo entra.
    expect(await countsFor(summary.id)).toMatchObject({
      subscribers: 0,
      contracts: 2,
      documents: 3,
      payments: 2,
      tickets: 2,
      supports: 2,
      tags: 1,
    });
    const historical = await sql<{ subscriber_id: string; status: string; end_date: unknown }>(
      `SELECT subscriber_id::text, status::text, end_date FROM contracts WHERE import_batch_id = $1`,
      [summary.id],
    );
    expect(historical).toHaveLength(2);
    for (const contract of historical) {
      expect(contract).toMatchObject({ subscriber_id: subscriberId, status: 'TERMINATED' });
      expect(contract.end_date).not.toBeNull();
    }
    const [own] = await sql<{ status: string }>(
      `SELECT status::text FROM contracts WHERE id = $1`,
      [ownContractId],
    );
    expect(own!.status).toBe('ACTIVE');

    // Vacíos completados (cifrados) y nada sobrescrito.
    const after = await snapshot();
    expect(after).toMatchObject({
      external_id: `uisp:client:${clientId}`,
      import_batch_id: null,
      phone_hmac: hmacPii(ownPhone, hashKey),
      alt_contact_name: 'Contacto Sintético',
      address: 'Calle Ficticia 1, Ciudad Ficticia',
      city: 'Ciudad Ficticia',
    });
    expect(decryptAes256Gcm(String(after['email_encrypted']), activeKey, previousKey)).toBe(
      'titular@example.invalid',
    );
    expect(Number(after['latitude'])).toBeCloseTo(4.6);
    const added = await sql<{ id: string }>(
      `SELECT id::text FROM party_contact WHERE party_id = $1 AND value_hmac = $2`,
      [partyId, hmacPii(altEmail, hashKey)],
    );
    expect(added).toHaveLength(1);

    const report = MigrationBatchReportSchema.parse(await batches.getReport(scope(), summary.id));
    expect(report.promotion).toMatchObject({ existentes: { SUSCRIPTOR: 1 } });
    expect(report.promotion?.promovidos.SUSCRIPTOR).toBeUndefined();
    // Teléfono principal distinto en UISP: observación sin valor.
    expect(report.counts.observaciones.DATO_DISTINTO_EN_UISP).toBe(1);
    expect(report.reconciliation).toMatchObject({ resultado: 'CONCILIADO', diferencias: [] });
    const [meta] = await sql<{ promotion_meta: Record<string, unknown> }>(
      `SELECT promotion_meta FROM migration_staging_records
        WHERE batch_id = $1 AND entity = 'SUSCRIPTOR'`,
      [summary.id],
    );
    expect(meta!.promotion_meta).toMatchObject({
      mode: 'COMPLEMENTO',
      subscriberId,
      linkedExternalId: `uisp:client:${clientId}`,
    });
    expect(JSON.stringify(meta!.promotion_meta)).not.toMatch(
      new RegExp(`titular@example|Calle Ficticia|${altPhone}|${document}`, 'u'),
    );

    // Reimportar el mismo ZIP: no duplica y sigue conciliando solo lo de UISP.
    const again = await batches.createBatch(scope(), [zipFile(await zip(), 'c.zip')], actorId);
    createdBatches.push(again.id);
    await expect(simulation.simulate(tenantId, again.id)).resolves.toBe('SIMULADO');
    await expect(promoteNow(again.id)).resolves.toBe('CONCILIADO');
    expect(Object.values(await countsFor(again.id)).every((value) => value === 0)).toBe(true);
    await expect(reversion.revert(scope(), again.id, actorId)).resolves.toBeDefined();

    // Un dato completado editado después bloquea la reversión.
    await sql(`UPDATE subscribers SET city = 'Otra Ciudad' WHERE id = $1`, [subscriberId]);
    await expect(reversion.revert(scope(), summary.id, actorId)).rejects.toMatchObject({
      response: {
        code: 'MIGRATION_REVERT_BLOCKED',
        details: { blockers: [{ motivo: 'DATO_COMPLETADO_MODIFICADO', cantidad: 1 }] },
      },
    });
    await sql(`UPDATE subscribers SET city = 'Ciudad Ficticia' WHERE id = $1`, [subscriberId]);

    // H1: el recifrado de claves (mismo valor en claro, IV nuevo) NO cuenta como edición...
    const reencrypt = async (plainEmail: string) => {
      const [row] = await sql<{ alt: string | null }>(
        `SELECT alt_contact_phone_encrypted AS alt FROM subscribers WHERE id = $1`,
        [subscriberId],
      );
      const alt = row!.alt ? decryptAes256Gcm(row!.alt, activeKey, previousKey) : null;
      await sql(
        `UPDATE subscribers SET email_encrypted = $2, alt_contact_phone_encrypted = $3
          WHERE id = $1`,
        [
          subscriberId,
          encryptAes256Gcm(plainEmail, activeKey),
          alt ? encryptAes256Gcm(alt, activeKey) : null,
        ],
      );
    };
    const [cipherBefore] = await sql<{ email_encrypted: string }>(
      `SELECT email_encrypted FROM subscribers WHERE id = $1`,
      [subscriberId],
    );
    // ...pero editar el valor en claro SÍ bloquea.
    await reencrypt(`editado-${run}@example.invalid`);
    await expect(reversion.revert(scope(), summary.id, actorId)).rejects.toMatchObject({
      response: {
        code: 'MIGRATION_REVERT_BLOCKED',
        details: { blockers: [{ motivo: 'DATO_COMPLETADO_MODIFICADO', cantidad: 1 }] },
      },
    });
    await reencrypt('titular@example.invalid');
    const [cipherAfter] = await sql<{ email_encrypted: string }>(
      `SELECT email_encrypted FROM subscribers WHERE id = $1`,
      [subscriberId],
    );
    expect(cipherAfter!.email_encrypted).not.toBe(cipherBefore!.email_encrypted);

    // Revertir: el suscriptor queda como antes; contrato y factura propios intactos.
    await expect(reversion.revert(scope(), summary.id, actorId)).resolves.toBeDefined();
    expect(await snapshot()).toEqual(before);
    expect(await countsFor(summary.id)).toMatchObject({ contracts: 0, documents: 0, payments: 0 });
    await expect(
      sql(`SELECT 1 FROM contracts WHERE id = $1 AND status = 'ACTIVE'`, [ownContractId]),
    ).resolves.toHaveLength(1);
    await expect(
      sql(`SELECT 1 FROM billing_documents WHERE id = $1 AND status = 'EMITIDO'`, [
        ownDocument!.id,
      ]),
    ).resolves.toHaveLength(1);
    await expect(
      sql(`SELECT 1 FROM party_contact WHERE id = $1`, [added[0]!.id]),
    ).resolves.toHaveLength(0);

    await sql(`DELETE FROM billing_documents WHERE id = $1`, [ownDocument!.id]);
    await sql(`DELETE FROM billing_periods WHERE id = $1`, [period!.id]);
    await sql(`DELETE FROM contracts WHERE id = $1`, [ownContractId]);
    await sql(`DELETE FROM subscribers WHERE id = $1`, [subscriberId]);
    await runInTenantSchema(ds, schemaName, (qr) =>
      party.removeOrphanImportedParties([partyId], 'CUSTOMER' as never, { manager: qr.manager }),
    );
  });

  it.each([
    ['vacía', '', 11],
    ['en blanco', '   ', 12],
  ])(
    'spec 2026-11-15 H4: revertir el complemento restaura exacta la dirección original %s',
    async (_label, originalAddress, offset) => {
      const clientId = run * 10 + offset;
      const document = documentFor(offset);
      const { activeKey } = loadPiiAesGcmKeyPair(config);
      const party = new PartyWriteAdapter(config, new PrivacyMarksAdapter(ds));
      const subscriberId = randomUUID();
      const partyId = await runInTenantSchema(ds, schemaName, async (qr) => {
        const ensured = await party.ensurePartyWithRole(
          {
            partyType: 'NATURAL' as never,
            documentType: 'CC' as never,
            documentNumber: document,
            displayName: 'Titular Propio',
          },
          'CUSTOMER' as never,
          { manager: qr.manager, actorUserId: actorId },
        );
        await qr.query(
          `INSERT INTO subscribers (
             id, tenant_id, party_id, person_type, customer_segment, document_type,
             document_number_encrypted, document_number_hmac, first_name, last_name, stratum,
             vat_treatment, address, status, created_by)
           VALUES ($1, $2, $3, 'NATURAL', 'RESIDENTIAL', 'CC', $4, $5, 'Titular', 'Propio', 3,
             'EXCLUDED', $6, 'PROSPECT', $7)`,
          [
            subscriberId,
            tenantId,
            ensured.partyId,
            encryptAes256Gcm(document, activeKey),
            crypto.documentHmac(document),
            originalAddress,
            actorId,
          ],
        );
        return ensured.partyId;
      });
      await sql(
        `INSERT INTO migration_mappings
           (tenant_id, source_system, kind, external_value, action, target_ref, created_by)
         VALUES ($1, 'UISP', 'TITULAR', $2, 'EQUIVALE', $3, $4)`,
        [tenantId, String(clientId), subscriberId, actorId],
      );
      const snapshot = async () =>
        (
          await sql<Record<string, unknown>>(
            `SELECT external_id, email_encrypted, email_hmac, phone_encrypted, phone_hmac,
                    alt_contact_name, alt_contact_phone_encrypted, address, city,
                    latitude::text AS latitude, longitude::text AS longitude
               FROM subscribers WHERE id = $1`,
            [subscriberId],
          )
        )[0]!;
      const before = await snapshot();
      const summary = await batches.createBatch(
        scope(),
        [
          zipFile(
            await buildSyntheticUispZip({
              clientId,
              document,
              planIds: [planA, planB],
              tagIds: [tagExternal],
              cycleDay,
              methodId,
            }),
            `${clientId}.zip`,
          ),
        ],
        actorId,
      );
      createdBatches.push(summary.id);
      await expect(simulation.simulate(tenantId, summary.id)).resolves.toBe('SIMULADO');
      await expect(promoteNow(summary.id)).resolves.toBe('CONCILIADO');
      expect((await snapshot())['address']).toBe('Calle Ficticia 1, Ciudad Ficticia');

      await expect(reversion.revert(scope(), summary.id, actorId)).resolves.toBeDefined();
      expect(await snapshot()).toEqual(before);

      await sql(`DELETE FROM subscribers WHERE id = $1`, [subscriberId]);
      await runInTenantSchema(ds, schemaName, (qr) =>
        party.removeOrphanImportedParties([partyId], 'CUSTOMER' as never, {
          manager: qr.manager,
        }),
      );
    },
  );

  it('un titular con datos bloqueados se rechaza solo él y el resto del lote se promueve', async () => {
    const blockedClient = run * 10 + 60;
    const otherClient = run * 10 + 61;
    const writer = new PartyWriteAdapter(config, new PrivacyMarksAdapter(ds));
    const partyId = await runInTenantSchema(ds, schemaName, async (qr) => {
      const { partyId } = await writer.ensurePartyWithRole(
        {
          partyType: 'NATURAL' as never,
          documentType: 'CC' as never,
          documentNumber: documentFor(60),
          displayName: 'Proveedor reservado',
        },
        'SUPPLIER' as never,
        { manager: qr.manager, actorUserId: actorId },
      );
      await qr.query(
        `INSERT INTO party_privacy_marks (party_id, mark, event)
         VALUES ($1, 'DATOS_BLOQUEADOS', 'OPEN')`,
        [partyId],
      );
      return partyId;
    });
    const batchId = await simulatedBatch([blockedClient, otherClient]);

    await promoteNow(batchId);

    expect(await rejectionsOf(batchId, 'SUSCRIPTOR')).toEqual([
      { rejection_reason: 'TITULAR_BLOQUEADO', total: 1 },
    ]);
    expect(await rejectionsOf(batchId, 'CONTRATO')).toEqual([
      { rejection_reason: 'DEPENDE_DE_TITULAR_RECHAZADO', total: 2 },
    ]);
    const report = MigrationBatchReportSchema.parse(await batches.getReport(scope(), batchId));
    expect(report.promotion).toMatchObject({ promovidos: { SUSCRIPTOR: 1 } });
    expect(await countsFor(batchId)).toMatchObject({ subscribers: 1, contracts: 2 });
    expect(await sql('SELECT role::text FROM party_role WHERE party_id = $1', [partyId])).toEqual([
      { role: 'SUPPLIER' },
    ]);
    expect(
      await sql('SELECT COUNT(*)::int AS total FROM subscribers WHERE party_id = $1', [partyId]),
    ).toEqual([{ total: 0 }]);
  });

  describe('carrera encolado ↔ commit: el consumidor toma el trabajo antes del COMMIT', () => {
    /** Espera a que el consumidor termine o quede detenido por el bloqueo del solicitante. */
    async function settledOrBlocked(running: Promise<unknown>): Promise<void> {
      let settled = false;
      void running.then(
        () => (settled = true),
        () => (settled = true),
      );
      const deadline = Date.now() + 10_000;
      while (!settled && Date.now() < deadline) {
        const [{ waiting }] = (await ds.query(
          `SELECT COUNT(*)::int AS waiting FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event_type = 'Lock'
              AND query LIKE '%migration_batches%'`,
        )) as [{ waiting: number }];
        if (waiting > 0) return;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      if (!settled) throw new Error('El consumidor no terminó ni quedó esperando el bloqueo.');
    }

    function consumeDuringAdd(after?: () => never): { outcome: () => Promise<string> } {
      let running: Promise<string> | undefined;
      queue.add.mockImplementationOnce(async (_name: string, job: MigrationPromoteJob) => {
        running = promotion.promote(job.tenantId, job.batchId, job.actorId);
        await settledOrBlocked(running);
        after?.();
      });
      return { outcome: () => running! };
    }

    it('promueve el lote en vez de omitirlo y dejarlo en CARGADO', async () => {
      const batchId = await simulatedBatch([run * 10 + 91]);
      const consumer = consumeDuringAdd();
      await promotion.requestPromotion(scope(), batchId, actorId);
      await expect(consumer.outcome()).resolves.toBe('CONCILIADO');
      expect((await batches.getReport(scope(), batchId)).status).toBe('CONCILIADO');
    });

    it('si el encolado falla tras aceptar el trabajo: 503, lote SIMULADO y se puede reintentar', async () => {
      const batchId = await simulatedBatch([run * 10 + 92]);
      const consumer = consumeDuringAdd(() => {
        throw new Error('respuesta de la cola perdida');
      });
      await expect(promotion.requestPromotion(scope(), batchId, actorId)).rejects.toMatchObject({
        status: 503,
        response: { code: 'MIGRATION_ENQUEUE_FAILED' },
      });
      await expect(consumer.outcome()).resolves.toBe('OMITIDO');
      expect(await batches.getReport(scope(), batchId)).toMatchObject({
        status: 'SIMULADO',
        promotion: null,
      });
      await expect(promoteNow(batchId)).resolves.toBe('CONCILIADO');
    });
  });

  it('guardas: no se promueve sin simulación completa ni se revierte un lote solo simulado', async () => {
    const summary = await batches.createBatch(
      scope(),
      [zipFile(await buildSyntheticUispZip({ clientId: run * 10 + 5 }), 'x.zip')],
      actorId,
    );
    createdBatches.push(summary.id);
    // Simulación aún PENDIENTE.
    await expect(promotion.requestPromotion(scope(), summary.id, actorId)).rejects.toMatchObject({
      response: { code: 'MIGRATION_BATCH_NOT_PROMOTABLE' },
    });
    await expect(reversion.revert(scope(), summary.id, actorId)).rejects.toMatchObject({
      response: { code: 'MIGRATION_BATCH_NOT_REVERTIBLE' },
    });
    await expect(promotion.reconcile(scope(), summary.id, actorId)).rejects.toMatchObject({
      response: { code: 'MIGRATION_BATCH_NOT_RECONCILABLE' },
    });
    await expect(promotion.requestPromotion(scope(), randomUUID(), actorId)).rejects.toMatchObject({
      response: { code: 'MIGRATION_BATCH_NOT_FOUND' },
    });
    await sql(`UPDATE migration_batches SET purged_at = now() WHERE id = $1`, [summary.id]);
    await expect(promotion.requestPromotion(scope(), summary.id, actorId)).rejects.toMatchObject({
      response: { code: 'MIGRATION_BATCH_PURGED' },
    });
    // «Actualizar autores» solo en lotes promovidos o conciliados con intermedias.
    await expect(promotion.refreshAuthors(scope(), summary.id, actorId)).rejects.toMatchObject({
      response: { code: 'MIGRATION_BATCH_PURGED' },
    });
    await sql(`UPDATE migration_batches SET purged_at = NULL WHERE id = $1`, [summary.id]);
    await expect(promotion.refreshAuthors(scope(), summary.id, actorId)).rejects.toMatchObject({
      response: { code: 'MIGRATION_BATCH_NOT_RECONCILABLE' },
    });
    await expect(promotion.refreshAuthors(scope(), randomUUID(), actorId)).rejects.toMatchObject({
      response: { code: 'MIGRATION_BATCH_NOT_FOUND' },
    });
  });

  it('CA-7: borrar los archivos a mano conserva el lote, su informe y lo importado', async () => {
    const batchId = await simulatedBatch([run * 10 + 9]);
    await promoteNow(batchId);
    const [reportBefore, countsBefore] = [
      await batches.getReport(scope(), batchId),
      await countsFor(batchId),
    ];
    const others = () =>
      [...objects.keys()].filter((key) => !key.includes(`/migration/${batchId}/`)).sort();
    const othersBefore = others();
    expect(countsBefore).toMatchObject({ subscribers: 1 });
    expect(objects.has(`${schemaName}/migration/${batchId}/0.zip.enc`)).toBe(true);

    const purge = new MigrationPurgeService(ds, storage as never, audit as never, crypto);
    const summary = await purge.purgeFiles(scope(), batchId, actorId);

    expect(summary.purgedAt).not.toBeNull();
    expect(await batches.getReport(scope(), batchId)).toEqual({
      ...reportBefore,
      purgedAt: summary.purgedAt,
    });
    expect(await countsFor(batchId)).toEqual(countsBefore);
    expect(others()).toEqual(othersBefore);
    expect(objects.has(`${schemaName}/migration/${batchId}/0.zip.enc`)).toBe(false);
    // Solo queda la fila vaciada del titular creado, para poder revertir.
    expect(
      await sql(`SELECT entity FROM migration_staging_records WHERE batch_id = $1`, [batchId]),
    ).toEqual([{ entity: 'SUSCRIPTOR' }]);
    for (const action of [
      () => promotion.refreshAuthors(scope(), batchId, actorId),
      () => promotion.reconcile(scope(), batchId, actorId),
    ]) {
      await expect(action()).rejects.toMatchObject({
        response: { code: 'MIGRATION_BATCH_PURGED' },
      });
    }
  });

  describe('revertir un lote con los archivos ya borrados', () => {
    const purger = () => new MigrationPurgeService(ds, storage as never, audit as never, crypto);
    const stagingOf = (batchId: string) =>
      sql<{
        entity: string;
        status: string;
        payload_encrypted: string;
        promotion_meta: Record<string, unknown>;
        row: string;
      }>(
        `SELECT entity, status, payload_encrypted, promotion_meta, to_jsonb(r)::text AS row
           FROM migration_staging_records r WHERE batch_id = $1`,
        [batchId],
      );
    const partiesWith = async (partyId: string) =>
      (await sql(`SELECT 1 FROM party WHERE id = $1`, [partyId])).length;

    /** La fila conservada: carga vacía y `promotion_meta` recortado, sin datos del titular. */
    async function expectEmptied(batchId: string, pii: string[]) {
      const rows = await stagingOf(batchId);
      expect(rows).toHaveLength(1);
      const [row] = rows;
      expect(row).toMatchObject({ entity: 'SUSCRIPTOR', status: 'PROMOVIDO' });
      expect(crypto.decryptPayload(row!.payload_encrypted)).toEqual({ derived: {} });
      expect(
        Object.keys(row!.promotion_meta).filter(
          (key) =>
            ![
              'partyId',
              'partyCreated',
              'mode',
              'subscriberId',
              'linkedExternalId',
              'filled',
              'contactIds',
            ].includes(key),
        ),
      ).toEqual([]);
      for (const value of pii) expect(row!.row).not.toContain(value);
    }

    async function createdBatch(offset: number) {
      const batchId = await simulatedBatch([run * 10 + offset]);
      await promoteNow(batchId);
      const [subscriber] = await sql<{ id: string; party_id: string }>(
        `SELECT id::text, party_id::text FROM subscribers WHERE import_batch_id = $1`,
        [batchId],
      );
      return { batchId, subscriberId: subscriber!.id, partyId: subscriber!.party_id };
    }

    /** Titular propio de iWana complementado por un lote ya promovido. */
    async function complementedBatch(offset: number) {
      const clientId = run * 10 + offset;
      const document = documentFor(offset);
      const altPhone = `313${run}`;
      const altEmail = `purgado-${offset}-${run}@example.invalid`;
      const { activeKey } = loadPiiAesGcmKeyPair(config);
      const party = new PartyWriteAdapter(config, new PrivacyMarksAdapter(ds));
      const subscriberId = randomUUID();
      const partyId = await runInTenantSchema(ds, schemaName, async (qr) => {
        const ensured = await party.ensurePartyWithRole(
          {
            partyType: 'NATURAL' as never,
            documentType: 'CC' as never,
            documentNumber: document,
            displayName: 'Titular Propio',
          },
          'CUSTOMER' as never,
          { manager: qr.manager, actorUserId: actorId },
        );
        await qr.query(
          `INSERT INTO subscribers (
             id, tenant_id, party_id, person_type, customer_segment, document_type,
             document_number_encrypted, document_number_hmac, first_name, last_name, stratum,
             vat_treatment, address, status, created_by)
           VALUES ($1, $2, $3, 'NATURAL', 'RESIDENTIAL', 'CC', $4, $5, 'Titular', 'Propio', 3,
             'EXCLUDED', 'Sin dirección registrada', 'PROSPECT', $6)`,
          [
            subscriberId,
            tenantId,
            ensured.partyId,
            encryptAes256Gcm(document, activeKey),
            crypto.documentHmac(document),
            actorId,
          ],
        );
        return ensured.partyId;
      });
      await sql(
        `INSERT INTO migration_mappings
           (tenant_id, source_system, kind, external_value, action, target_ref, created_by)
         VALUES ($1, 'UISP', 'TITULAR', $2, 'EQUIVALE', $3, $4)`,
        [tenantId, String(clientId), subscriberId, actorId],
      );
      const snapshot = async () =>
        (
          await sql<Record<string, unknown>>(
            `SELECT external_id, email_encrypted, email_hmac, phone_hmac, alt_contact_name,
                    alt_contact_phone_encrypted, address, city, latitude::text AS latitude
               FROM subscribers WHERE id = $1`,
            [subscriberId],
          )
        )[0]!;
      const contacts = () =>
        sql<{ id: string }>(`SELECT id::text FROM party_contact WHERE party_id = $1 ORDER BY id`, [
          partyId,
        ]);
      const before = await snapshot();
      const contactsBefore = await contacts();
      const zip = await buildSyntheticUispZip({
        clientId,
        document,
        planIds: [planA, planB],
        tagIds: [tagExternal],
        cycleDay,
        methodId,
        extraContacts: [{ email: altEmail, phone: altPhone, name: 'Contacto Sintético' }],
      });
      const summary = await batches.createBatch(scope(), [zipFile(zip, 'p.zip')], actorId);
      createdBatches.push(summary.id);
      await expect(simulation.simulate(tenantId, summary.id)).resolves.toBe('SIMULADO');
      await promoteNow(summary.id);
      return {
        batchId: summary.id,
        subscriberId,
        document,
        partyId,
        clientId,
        zip,
        pii: [document, altPhone, altEmail, 'Contacto Sintético', 'Calle Ficticia'],
        snapshot,
        contacts,
        before,
        contactsBefore,
        cleanup: async () => {
          await sql(`DELETE FROM subscribers WHERE id = $1`, [subscriberId]);
          await runInTenantSchema(ds, schemaName, (qr) =>
            party.removeOrphanImportedParties([partyId], 'CUSTOMER' as never, {
              manager: qr.manager,
            }),
          );
        },
      };
    }

    const erase = (subscriberId: string, document: string) =>
      TenantContext.run({ tenantId, schemaName, tenantSlug: tenantSlug! }, () =>
        runInTenantSchema(ds, schemaName, (qr) =>
          new MigrationTitularErasureParticipant(config).apply(
            {
              partyId: null,
              subscriberIds: [subscriberId],
              expedienteIds: [],
              userIds: [],
              relatedIds: { titularDocumentHmacs: [crypto.documentHmac(document)] },
            },
            qr,
            'apply',
          ),
        ),
      );

    it('titular creado: la reversión retira también su party y no deja intermedias', async () => {
      const { batchId, partyId } = await createdBatch(13);
      await purger().purgeFiles(scope(), batchId, actorId);
      await expectEmptied(batchId, [documentFor(13)]);

      await expect(reversion.revert(scope(), batchId, actorId)).resolves.toMatchObject({
        retirados: { SUSCRIPTOR: 1 },
      });
      expect(await partiesWith(partyId)).toBe(0);
      expect((await countsFor(batchId)).subscribers).toBe(0);
      expect(await stagingOf(batchId)).toEqual([]);
    });

    it('titular complementado: deshace campos, external_id y contactos; lo editado sigue bloqueando', async () => {
      const own = await complementedBatch(14);
      expect((await own.contacts()).length).toBeGreaterThan(own.contactsBefore.length);
      await purger().purgeFiles(scope(), own.batchId, actorId);
      await expectEmptied(own.batchId, own.pii);
      const completed = await own.snapshot();
      expect(completed['external_id']).not.toBeNull();

      await sql(`UPDATE subscribers SET city = 'Otra Ciudad' WHERE id = $1`, [own.subscriberId]);
      await expect(reversion.revert(scope(), own.batchId, actorId)).rejects.toMatchObject({
        response: {
          code: 'MIGRATION_REVERT_BLOCKED',
          details: { blockers: [{ motivo: 'DATO_COMPLETADO_MODIFICADO', cantidad: 1 }] },
        },
      });
      expect(await stagingOf(own.batchId)).toHaveLength(1);
      await sql(`UPDATE subscribers SET city = $2 WHERE id = $1`, [
        own.subscriberId,
        completed['city'],
      ]);

      await expect(reversion.revert(scope(), own.batchId, actorId)).resolves.toBeDefined();
      expect(await own.snapshot()).toEqual(own.before);
      expect(await own.contacts()).toEqual(own.contactsBefore);
      expect(await stagingOf(own.batchId)).toEqual([]);
      await own.cleanup();
    });

    it('titular suprimido tras la purga: borra la fila sin avisar de ilegibles y revertir no resucita datos', async () => {
      const own = await complementedBatch(15);
      await purger().purgeFiles(scope(), own.batchId, actorId);
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      try {
        const results = await erase(own.subscriberId, own.document);
        expect(results).toMatchObject([
          { table: 'migration_staging_records', selected: 1, changed: 1, residual: 0 },
          { table: 'migration_batches', selected: 0, changed: 0, residual: 0 },
          // La equivalencia `TITULAR` que lo complementó se borra con él (D11 v1.8).
          { table: 'migration_mappings', selected: 1, changed: 1, residual: 0 },
        ]);
        expect(warn).not.toHaveBeenCalled();
      } finally {
        warn.mockRestore();
      }
      expect(await stagingOf(own.batchId)).toEqual([]);
      // Lo que hace CRM al anonimizar: la reversión no debe volver a escribir nada de esto.
      await sql(
        `UPDATE subscribers SET city = NULL, email_encrypted = NULL, email_hmac = NULL,
                address = 'Anonimizado' WHERE id = $1`,
        [own.subscriberId],
      );
      const erased = await own.snapshot();

      await expect(reversion.revert(scope(), own.batchId, actorId)).resolves.toBeDefined();
      expect(await own.snapshot()).toEqual(erased);
      await own.cleanup();
    });

    it('repetir la purga no cambia la fila, y un lote revertido no conserva ninguna', async () => {
      const { batchId } = await createdBatch(16);
      await purger().purgeFiles(scope(), batchId, actorId);
      const kept = await stagingOf(batchId);
      await expect(purger().purgeFiles(scope(), batchId, actorId)).rejects.toMatchObject({
        response: { code: 'MIGRATION_BATCH_PURGED' },
      });
      await purger().purgeTenant(scope());
      expect(await stagingOf(batchId)).toEqual(kept);

      const reverted = await createdBatch(17);
      await reversion.revert(scope(), reverted.batchId, actorId);
      await sql(
        `UPDATE migration_batches SET purge_after = created_at + interval '1 second' WHERE id = $1`,
        [reverted.batchId],
      );
      await purger().purgeTenant(scope(), new Date(Date.now() + 5_000));
      expect(await stagingOf(reverted.batchId)).toEqual([]);
      await reversion.revert(scope(), batchId, actorId);
    });

    const lastRevertAudit = () =>
      audit.logWithin.mock.calls.map(([entry]) => entry).pop() as {
        newValue: Record<string, unknown>;
      };
    const blockedBy = (motivo: string) => ({
      response: {
        code: 'MIGRATION_REVERT_BLOCKED',
        details: { blockers: [{ motivo, cantidad: 1 }] },
      },
    });

    it('un tercero con autorización de datos se conserva y la reversión no falla', async () => {
      const { batchId, partyId } = await createdBatch(19);
      await sql(
        `INSERT INTO data_authorizations (party_id, purpose, kind, granted, channel)
         VALUES ($1, 'TRATAMIENTO_CONTRACTUAL', 'GRANT', true, 'PRESENCIAL')`,
        [partyId],
      );
      await purger().purgeFiles(scope(), batchId, actorId);

      await expect(reversion.revert(scope(), batchId, actorId)).resolves.toMatchObject({
        retirados: { SUSCRIPTOR: 1 },
      });
      expect(await partiesWith(partyId)).toBe(1);
      expect(lastRevertAudit().newValue).toMatchObject({ tercerosConservados: 1 });
    });

    it('con una marca de privacidad abierta bloquea antes de borrar; cerrada, revierte', async () => {
      const { batchId, partyId } = await createdBatch(20);
      const mark = (event: string) =>
        sql(
          `INSERT INTO party_privacy_marks (party_id, mark, event, occurred_at)
           VALUES ($1, 'RECLAMO_EN_TRAMITE', $2, clock_timestamp())`,
          [partyId, event],
        );
      await mark('OPEN');
      await expect(reversion.revert(scope(), batchId, actorId)).rejects.toMatchObject(
        blockedBy('PRIVACIDAD_EN_TRAMITE'),
      );
      expect((await countsFor(batchId)).subscribers).toBe(1);

      await mark('CLOSE');
      await expect(reversion.revert(scope(), batchId, actorId)).resolves.toBeDefined();
      expect((await countsFor(batchId)).subscribers).toBe(0);
    });

    it('una solicitud en trámite de un titular complementado bloquea; cerrada, revierte', async () => {
      const own = await complementedBatch(21);
      const [request] = await sql<{ id: string }>(
        `INSERT INTO data_subject_requests
           (party_id, requester_kind, kind, "right", status, received_at, due_at)
         VALUES ($1, 'TITULAR', 'CONSULTA', 'CONOCER', 'RADICADA', now(), CURRENT_DATE + 10)
         RETURNING id::text`,
        [own.partyId],
      );
      const completed = await own.snapshot();
      await expect(reversion.revert(scope(), own.batchId, actorId)).rejects.toMatchObject(
        blockedBy('PRIVACIDAD_EN_TRAMITE'),
      );
      expect(await own.snapshot()).toEqual(completed);

      await sql(`UPDATE data_subject_requests SET status = 'DESISTIDA' WHERE id = $1`, [
        request!.id,
      ]);
      await expect(reversion.revert(scope(), own.batchId, actorId)).resolves.toBeDefined();
      expect(await own.snapshot()).toEqual(own.before);
      await sql(`DELETE FROM data_subject_requests WHERE id = $1`, [request!.id]);
      await own.cleanup();
    });

    it('un contacto agregado por el lote y corregido después bloquea y no se borra', async () => {
      const own = await complementedBatch(22);
      const contactsBefore = await own.contacts();
      const contactService = new PartyContactService(ds, config, {
        assertWritable: jest.fn(),
      } as never);
      await TenantContext.run({ tenantId, schemaName, tenantSlug: tenantSlug! }, () =>
        contactService.upsert(own.partyId, {
          type: 'EMAIL' as never,
          value: `corregido-${run}@example.invalid`,
          isPrimary: false,
        }),
      );
      await purger().purgeFiles(scope(), own.batchId, actorId);

      await expect(reversion.revert(scope(), own.batchId, actorId)).rejects.toMatchObject(
        blockedBy('DATO_COMPLETADO_MODIFICADO'),
      );
      expect(await own.contacts()).toEqual(contactsBefore);

      await sql(`UPDATE party_contact SET updated_at = created_at WHERE party_id = $1`, [
        own.partyId,
      ]);
      await expect(reversion.revert(scope(), own.batchId, actorId)).resolves.toBeDefined();
      await own.cleanup();
    });

    it('una edición simultánea del dato completado se espera y bloquea la reversión', async () => {
      const own = await complementedBatch(26);
      const editor = ds.createQueryRunner();
      await editor.connect();
      await editor.startTransaction();
      let reverting: Promise<unknown>;
      try {
        await editor.query(
          `UPDATE "${schemaName}".subscribers SET city = 'Editada a la vez' WHERE id = $1`,
          [own.subscriberId],
        );
        reverting = reversion.revert(scope(), own.batchId, actorId).then(
          () => 'revertido',
          (error: unknown) => error,
        );
        // Hasta que la reversión quede esperando la fila que tiene el editor.
        let blocked = false;
        for (let attempt = 0; attempt < 200 && !blocked; attempt += 1) {
          await new Promise((resolve) => setTimeout(resolve, 25));
          blocked =
            (
              (await ds.query(
                `SELECT 1 FROM pg_stat_activity
                  WHERE datname = current_database() AND cardinality(pg_blocking_pids(pid)) > 0`,
              )) as unknown[]
            ).length > 0;
        }
        expect(blocked).toBe(true);
        await editor.commitTransaction();
      } finally {
        if (editor.isTransactionActive) await editor.rollbackTransaction();
        await editor.release();
      }

      expect(await reverting).toMatchObject(blockedBy('DATO_COMPLETADO_MODIFICADO'));
      expect((await own.snapshot())['city']).toBe('Editada a la vez');
    });

    it('reimportar un titular complementado por un lote purgado concilia solo lo de UISP', async () => {
      const own = await complementedBatch(23);
      await purger().purgeFiles(scope(), own.batchId, actorId);
      // Deuda propia de iWana: solo queda fuera de la conciliación si se sabe complementado.
      const contractId = randomUUID();
      await sql(
        `INSERT INTO contracts (id, tenant_id, subscriber_id, status, billing_cycle_day,
           start_date, plan_id, plan_snapshot_json)
         VALUES ($1, $2, $3, 'ACTIVE', $4, '2025-01-01', $5,
           '{"name":"Plan propio","monthlyPrice":"85000.00"}'::jsonb)`,
        [contractId, tenantId, own.subscriberId, cycleDay, planId],
      );
      const [period] = await sql<{ id: string }>(
        `INSERT INTO billing_periods (tenant_id, contract_id, subscriber_id, period_start,
           due_date, period_end, covered_start, generation_date, effective_policy)
         VALUES ($1, $2, $3, '2025-02-01', '2025-02-15', '2025-02-28', '2025-02-01',
           '2025-02-01', '{}'::jsonb) RETURNING id::text`,
        [tenantId, contractId, own.subscriberId],
      );
      const [ownDocument] = await sql<{ id: string }>(
        `INSERT INTO billing_documents (tenant_id, subscriber_id, contract_id, period_id, status,
           number, issue_date, due_date, subtotal, tax_total, total)
         VALUES ($1, $2, $3, $4, 'EMITIDO', $5, '2025-02-01', '2025-02-15', 85000, 0, 85000)
         RETURNING id::text`,
        [tenantId, own.subscriberId, contractId, period!.id, `FE-PG-${run}`],
      );

      const again = await batches.createBatch(scope(), [zipFile(own.zip, 'r.zip')], actorId);
      createdBatches.push(again.id);
      await expect(simulation.simulate(tenantId, again.id)).resolves.toBe('SIMULADO');
      await expect(promoteNow(again.id)).resolves.toBe('CONCILIADO');

      await reversion.revert(scope(), again.id, actorId);
      await reversion.revert(scope(), own.batchId, actorId);
      await sql(`DELETE FROM billing_documents WHERE id = $1`, [ownDocument!.id]);
      await sql(`DELETE FROM billing_periods WHERE id = $1`, [period!.id]);
      await sql(`DELETE FROM contracts WHERE id = $1`, [contractId]);
      await own.cleanup();
    });

    it('purga real entre dos titulares de una promoción: estado final e informe', async () => {
      const batchId = await simulatedBatch([run * 10 + 24, run * 10 + 25]);
      const internals = promotion as unknown as {
        loadTitularFiles: (...args: unknown[]) => Promise<unknown>;
      };
      const load = internals.loadTitularFiles.bind(promotion);
      let calls = 0;
      const loading = jest
        .spyOn(internals, 'loadTitularFiles')
        .mockImplementation(async (...args) => {
          const files = await load(...args);
          if (++calls === 2) {
            await sql(
              `UPDATE migration_batches SET purge_after = created_at + interval '1 second'
                WHERE id = $1`,
              [batchId],
            );
            await purger().purgeTenant(scope(), new Date(Date.now() + 5_000));
          }
          return files;
        });
      try {
        await expect(promoteNow(batchId)).rejects.toMatchObject({
          response: { code: 'MIGRATION_BATCH_PURGED' },
        });
      } finally {
        loading.mockRestore();
      }
      // Estado actual (previo a este cambio en lo esencial): el lote queda PROMOVIDO sin el
      // segundo titular y el informe solo cuenta lo que sobrevivió a la purga.
      const report = await batches.getReport(scope(), batchId);
      expect(report.status).toBe('PROMOVIDO');
      expect(report.purgedAt).not.toBeNull();
      expect(report.promotion?.promovidos).toEqual({ SUSCRIPTOR: 1 });
      expect(report.reconciliation).toBeNull();
      expect(await countsFor(batchId)).toMatchObject({ subscribers: 1, contracts: 2 });
      expect(await stagingOf(batchId)).toHaveLength(1);

      await reversion.revert(scope(), batchId, actorId);
      expect(await countsFor(batchId)).toMatchObject({ subscribers: 0, contracts: 0 });
    });

    const markParty = (partyId: string, mark: string, event: string) =>
      sql(
        `INSERT INTO party_privacy_marks (party_id, mark, event, occurred_at)
         VALUES ($1, $2, $3, clock_timestamp())`,
        [partyId, mark, event],
      );
    const documentsOf = (batchId: string) =>
      sql<{ id: string; external_pdf_key: string | null }>(
        `SELECT id::text, external_pdf_key FROM billing_documents
          WHERE import_batch_id = $1 ORDER BY id`,
        [batchId],
      );

    it('titular complementado y suprimido: sus facturas importadas siguen y la reversión se bloquea', async () => {
      const own = await complementedBatch(27);
      const documents = await documentsOf(own.batchId);
      expect(documents.some((document) => document.external_pdf_key)).toBe(true);
      await markParty(own.partyId, 'DATOS_BLOQUEADOS', 'OPEN');
      await erase(own.subscriberId, own.document);
      expect(
        await stagingOf(own.batchId).then((rows) => rows.map((row) => row.entity)),
      ).not.toContain('SUSCRIPTOR');
      storage.deleteObject.mockClear();

      await expect(reversion.revert(scope(), own.batchId, actorId)).rejects.toMatchObject(
        blockedBy('PRIVACIDAD_EN_TRAMITE'),
      );
      expect(await documentsOf(own.batchId)).toEqual(documents);
      expect(storage.deleteObject).not.toHaveBeenCalled();

      await markParty(own.partyId, 'DATOS_BLOQUEADOS', 'CLOSE');
      await expect(reversion.revert(scope(), own.batchId, actorId)).resolves.toBeDefined();
      await own.cleanup();
    });

    it('un lote que solo agrega facturas a un titular de otro lote se bloquea con trámite abierto', async () => {
      const clientId = run * 10 + 28;
      const first = await createdBatch(28);
      const again = await simulatedBatch([clientId], [], {
        extraInvoices: [
          {
            id: clientId * 100 + 9,
            clientId,
            number: `SINT-2023-9-${run}`,
            createdDate: '2023-04-01T00:00:00-0500',
            dueDate: '2023-04-15T00:00:00-0500',
            total: 80,
            amountPaid: 0,
            amountToPay: 80,
            status: 1,
            items: [
              {
                id: 9,
                type: 'service',
                label: 'Servicio sintético',
                price: 80,
                quantity: 1,
                total: 80,
              },
            ],
            paymentCovers: [],
          },
        ],
      });
      await promoteNow(again);
      expect(await documentsOf(again)).toHaveLength(1);
      await markParty(first.partyId, 'RECLAMO_EN_TRAMITE', 'OPEN');

      await expect(reversion.revert(scope(), again, actorId)).rejects.toMatchObject(
        blockedBy('PRIVACIDAD_EN_TRAMITE'),
      );
      expect(await documentsOf(again)).toHaveLength(1);

      await markParty(first.partyId, 'RECLAMO_EN_TRAMITE', 'CLOSE');
      await reversion.revert(scope(), again, actorId);
      await reversion.revert(scope(), first.batchId, actorId);
    });

    it('purgado con la promoción en curso: no promueve lo que queda en las intermedias', async () => {
      const batchId = await simulatedBatch([run * 10 + 18]);
      const internals = promotion as unknown as {
        loadTitularFiles: (...args: unknown[]) => Promise<unknown>;
        promoteTitular: (...args: unknown[]) => Promise<void>;
      };
      const load = internals.loadTitularFiles.bind(promotion);
      const loading = jest
        .spyOn(internals, 'loadTitularFiles')
        .mockImplementationOnce(async (...args) => {
          const files = await load(...args);
          await sql(`UPDATE migration_batches SET purged_at = now() WHERE id = $1`, [batchId]);
          return files;
        });
      const promoting = jest.spyOn(internals, 'promoteTitular');
      try {
        // La conciliación que sigue a la promoción no corre sobre un lote purgado.
        await expect(promoteNow(batchId)).rejects.toMatchObject({
          response: { code: 'MIGRATION_BATCH_PURGED' },
        });
        expect(promoting).not.toHaveBeenCalled();
        expect((await countsFor(batchId)).subscribers).toBe(0);
      } finally {
        loading.mockRestore();
        promoting.mockRestore();
      }
    });
  });

  describe('ADR-110 D11 v1.8 (CA-8): volver a subir a un suprimido', () => {
    const hashKey = resolvePiiHashKey(config);
    const inTenant = <T>(operation: () => Promise<T>) =>
      TenantContext.run({ tenantId, schemaName, tenantSlug: tenantSlug! }, operation);
    let requests: PrivacyRequestsService;

    beforeAll(() => {
      requests = new PrivacyRequestsService(
        ds,
        config,
        audit as never,
        {} as never,
        new CrmContractStandingReadAdapter(new CrmTitularErasureParticipant(config)),
        {} as never,
        { getEffectivePermissionsForUser: jest.fn().mockResolvedValue([]) } as never,
        createErasureAdapter(config, storage as never),
        new BillingStandingReadAdapter(),
        new PqrRetentionReadAdapter(),
        undefined,
        new TitularPartyReadAdapter(),
      );
    });

    const openRequest = (
      document: string,
      extra: Partial<CreateDataSubjectRequest> = {},
    ): Promise<string> =>
      inTenant(async () => {
        const created = await requests.create(
          {
            kind: 'CONSULTA',
            right: 'SUPRIMIR',
            requesterKind: 'TITULAR',
            requesterName: 'Solicitante sintético',
            requesterDocumentType: DocumentTypeParty.CC,
            requesterDocument: document,
            requesterContact: 'solicitante@example.invalid',
            identityVerificationMethod: 'DOCUMENTO_PRESENCIAL',
            ...extra,
          },
          actorId,
        );
        return created.request.id;
      });

    const rowsFor = async (document: string) => {
      const [row] = await sql<Record<string, number>>(
        `SELECT
           (SELECT COUNT(*) FROM subscribers WHERE document_number_hmac = $1)::int AS subscribers,
           (SELECT COUNT(*) FROM party WHERE document_number_hmac = $1)::int AS parties`,
        [hmacPii(document, hashKey)],
      );
      return row!;
    };

    const erase = (requestId: string) =>
      inTenant(async () => {
        const preview = await requests.erasurePreview(requestId);
        expect(preview.blockers).toEqual([]);
        return requests.transition(
          requestId,
          'resolve',
          {
            responseText: 'Respuesta sintética.',
            responseChannel: 'EMAIL',
            erasure: {
              confirm: true,
              expedienteIds: preview.candidateExpedienteIds,
              additionalPartyIds: preview.additionalPartyIds,
            },
          },
          actorId,
        );
      });

    const completeRequest = async (document: string, partyId: string) => {
      const requestId = await openRequest(document, { partyId });
      await inTenant(() => requests.transition(requestId, 'complete', {}, actorId));
      return requestId;
    };

    /** Titular ya importado, sin deber de conservación: todo terminado hace más de diez años. */
    async function promotedPerson(client: number, methods: string[] = []) {
      const batchId = await simulatedBatch([client], methods);
      await promoteNow(batchId);
      const [subscriber] = await sql<{ id: string; party_id: string }>(
        `SELECT id::text, party_id::text FROM subscribers WHERE external_id = $1`,
        [`uisp:client:${client}`],
      );
      await sql(
        `UPDATE contracts SET status = 'TERMINATED', terminated_at = '2010-01-01'
          WHERE subscriber_id = $1`,
        [subscriber!.id],
      );
      await sql(`UPDATE billing_documents SET issue_date = '2010-01-01' WHERE subscriber_id = $1`, [
        subscriber!.id,
      ]);
      return { batchId, subscriberId: subscriber!.id, partyId: subscriber!.party_id };
    }

    const titularMapping = (value: string, target: string) =>
      sql(
        `INSERT INTO migration_mappings
           (tenant_id, source_system, kind, external_value, action, target_ref, created_by)
         VALUES ($1, 'UISP', 'TITULAR', $2, 'EQUIVALE', $3, $4)`,
        [tenantId, value, target, actorId],
      );
    const mappingValues = async (values: string[]) =>
      (
        await sql<{ external_value: string }>(
          `SELECT external_value FROM migration_mappings
            WHERE tenant_id = $1 AND kind = 'TITULAR' AND external_value = ANY($2::varchar[])`,
          [tenantId, values],
        )
      ).map((row) => row.external_value);

    /** Intermedias del cliente en el lote: la suya y las que dependen de ella. */
    async function stagedOf(batchId: string, client: number) {
      const rows = await sql<{
        id: string;
        external_id: string;
        entity: string;
        status: string;
        rejection_reason: string | null;
        payload_encrypted: string;
      }>(
        `SELECT id::text, external_id, entity, status, rejection_reason, payload_encrypted
           FROM migration_staging_records WHERE batch_id = $1`,
        [batchId],
      );
      return rows
        .map((row) => ({
          ...row,
          payload: crypto.decryptPayload<{
            raw: unknown;
            derived: { clientExternalId?: string; documentNumber?: string };
          }>(row.payload_encrypted),
        }))
        .filter(
          (row) =>
            row.external_id === `uisp:client:${client}` ||
            row.payload.derived.clientExternalId === `uisp:client:${client}`,
        );
    }

    /** Ninguna quedó aceptada ni conserva datos del origen. */
    function expectRedacted(rows: Awaited<ReturnType<typeof stagedOf>>) {
      expect(rows.length).toBeGreaterThan(1);
      expect(rows.map((row) => row.status)).toEqual(rows.map(() => 'RECHAZADO'));
      for (const row of rows) {
        expect(row.payload.raw).toBeNull();
        expect(row.payload.derived.documentNumber).toBeUndefined();
        expect(row.payload_encrypted.length).toBeLessThan(400);
      }
    }

    it('suprimido con el servicio real: se rechaza sin datos ni pendientes y el otro cliente entra', async () => {
      const [erasedClient, otherClient] = [run * 10 + 201, run * 10 + 202];
      const document = documentFor(201);
      const person = await promotedPerson(erasedClient);
      // La equivalencia de otra persona no es de este titular.
      const bystander = String(run * 10 + 299);
      await titularMapping(String(erasedClient), person.subscriberId);
      await titularMapping(bystander, randomUUID());

      await erase(await completeRequest(document, person.partyId));
      // El estado real tras suprimir: sin `external_id` ni huellas, y sin su equivalencia.
      const [erased] = await sql<{ external_id: string | null; hmac: string | null }>(
        `SELECT external_id, document_number_hmac AS hmac FROM subscribers WHERE id = $1`,
        [person.subscriberId],
      );
      expect(erased).toEqual({ external_id: null, hmac: null });
      await expect(mappingValues([String(erasedClient), bystander])).resolves.toEqual([bystander]);

      const second = await simulatedBatch([erasedClient, otherClient]);
      const own = await stagedOf(second, erasedClient);
      expectRedacted(own);
      for (const row of own) {
        expect(row.rejection_reason).toBe(
          row.entity === 'SUSCRIPTOR' ? 'TITULAR_ANONIMIZADO' : 'DEPENDE_DE_TITULAR_RECHAZADO',
        );
      }

      await promoteNow(second);
      await expect(rowsFor(document)).resolves.toEqual({ subscribers: 0, parties: 0 });
      await expect(rowsFor(documentFor(202))).resolves.toEqual({ subscribers: 1, parties: 1 });
      const [created] = await sql<{ subscribers: number; own: number }>(
        `SELECT COUNT(*)::int AS subscribers,
                COUNT(*) FILTER (WHERE external_id = $2)::int AS own
           FROM subscribers WHERE import_batch_id = $1`,
        [second, `uisp:client:${erasedClient}`],
      );
      expect(created).toEqual({ subscribers: 1, own: 0 });
      // Contratos, cobros, tickets y soportes del lote son solo los del otro cliente.
      const single = await simulatedBatch([run * 10 + 203]);
      await promoteNow(single);
      expect(await countsFor(second)).toEqual(await countsFor(single));

      // El ZIP del lote lo vuelve a traer: su borrado no se aplaza; el de un lote limpio sí.
      const purge = new MigrationPurgeService(ds, storage as never, audit as never, crypto);
      const postpone = (batchId: string) =>
        inTenant(() => purge.postponePurge(scope(), batchId, { days: 7, reason: 'OTRO' }, actorId));
      await expect(postpone(second)).rejects.toMatchObject({
        response: { code: 'MIGRATION_BATCH_ERASURE_PENDING' },
      });
      await expect(postpone(single)).resolves.toMatchObject({ id: single });
    });

    it('vuelto a registrar a mano tras la supresión: reimportarlo se rechaza', async () => {
      const client = run * 10 + 231;
      const person = await promotedPerson(client);
      await erase(await completeRequest(documentFor(231), person.partyId));
      await sql(
        `INSERT INTO subscribers
           (tenant_id, person_type, customer_segment, vat_treatment, address, created_by,
            document_type, document_number_encrypted, document_number_hmac, first_name, last_name,
            stratum, status)
         VALUES ($1, 'NATURAL', 'RESIDENTIAL', 'STANDARD', 'Sintética', $2, 'CC', 'sintetico', $3,
                 'Titular', 'Sintético', 1, 'LEAD')`,
        [tenantId, actorId, hmacPii(documentFor(231), hashKey)],
      );

      const again = await simulatedBatch([client]);

      const [own] = (await stagedOf(again, client)).filter((row) => row.entity === 'SUSCRIPTOR');
      expect(own!.rejection_reason).toBe('TITULAR_ANONIMIZADO');
    });

    it('la supresión quita a la persona de los informes de todos los lotes, también purgados', async () => {
      const [client, twin] = [run * 10 + 241, run * 10 + 242];
      // Sin equivalencia del método de pago: la conciliación la nombra con sus montos.
      const person = await promotedPerson(client, [randomUUID()]);
      // Otro cliente de UISP con su documento: queda pendiente de la equivalencia `TITULAR`.
      // Solo un suscriptor sin enlace a otro cliente se ofrece: se suelta mientras se simula.
      const link = (externalId: string | null) =>
        sql(`UPDATE subscribers SET external_id = $2 WHERE id = $1`, [
          person.subscriberId,
          externalId,
        ]);
      await link(null);
      const pending = await simulatedBatch([twin], [], { document: documentFor(241) });
      await link(`uisp:client:${client}`);
      await sql(`DELETE FROM migration_staging_records WHERE batch_id = $1`, [pending]);
      await sql(`UPDATE migration_batches SET purged_at = now() WHERE id = $1`, [pending]);
      const report = async (batchId: string) => {
        const [row] = await sql<{ counts: unknown; reconciliation: unknown }>(
          `SELECT counts, reconciliation FROM migration_batches WHERE id = $1`,
          [batchId],
        );
        return {
          counts: MigrationBatchCountsSchema.parse(row!.counts),
          reconciliation:
            row!.reconciliation === null
              ? null
              : MigrationReconciliationReportSchema.parse(row!.reconciliation),
        };
      };
      const titulares = async (batchId: string) =>
        (await report(batchId)).counts.pendientesEquivalencia.filter(
          (item) => item.kind === 'TITULAR',
        );
      expect(await titulares(pending)).toEqual([
        expect.objectContaining({
          externalValue: String(twin),
          candidateRef: person.subscriberId,
        }),
      ]);
      // Las entradas de otra persona, en los mismos informes.
      const otherPending = {
        kind: 'TITULAR',
        externalValue: '999999999',
        externalLabel: null,
        occurrences: 1,
        candidateRef: randomUUID(),
      };
      const money = { uisp: '1.00', iwana: '0.00' };
      const otherDifference = {
        subscriberId: randomUUID(),
        externalId: 'uisp:client:999999999',
        facturado: money,
        pagado: money,
        saldo: money,
      };
      await sql(
        `UPDATE migration_batches SET counts = jsonb_set(counts, '{pendientesEquivalencia}',
           (counts->'pendientesEquivalencia') || $2::jsonb) WHERE id = $1`,
        [pending, JSON.stringify([otherPending])],
      );
      await sql(
        `UPDATE migration_batches SET reconciliation = jsonb_set(reconciliation, '{diferencias}',
           (reconciliation->'diferencias') || $2::jsonb) WHERE id = $1`,
        [person.batchId, JSON.stringify([otherDifference])],
      );
      const before = await report(person.batchId);
      expect(before.reconciliation!.diferencias).toHaveLength(2);

      await erase(await completeRequest(documentFor(241), person.partyId));

      const after = await report(person.batchId);
      expect(after.reconciliation).toEqual({
        ...before.reconciliation,
        diferencias: [otherDifference],
      });
      expect(after.counts.entidades).toEqual(before.counts.entidades);
      expect(await titulares(pending)).toEqual([otherPending]);
      // Sigue reconocible como lote con un titular suprimido.
      await expect(
        runInTenantSchema(ds, schemaName, (qr) =>
          hasErasedTitular(qr, tenantId, person.batchId, after.counts),
        ),
      ).resolves.toBe(true);
    });

    /**
     * Detiene la supresión real en el paso de la importación, antes de que toque lotes e informes
     * o justo después: la transacción sigue abierta con sus bloqueos.
     */
    function pauseErasure(when: 'antes' | 'despues') {
      let reached!: () => void;
      let release!: () => void;
      const paused = new Promise<void>((resolve) => (reached = resolve));
      const gate = new Promise<void>((resolve) => (release = resolve));
      const original = MigrationTitularErasureParticipant.prototype.apply;
      const spy = jest
        .spyOn(MigrationTitularErasureParticipant.prototype, 'apply')
        .mockImplementation(async function (this: MigrationTitularErasureParticipant, ...args) {
          if (when === 'antes') {
            reached();
            await gate;
          }
          const result = await original.apply(this, args);
          if (when === 'despues') {
            reached();
            await gate;
          }
          return result;
        });
      return { paused, release, restore: () => spy.mockRestore() };
    }

    /** La barrera compite con las operaciones: si una falla o termina antes, no se cuelga. */
    const before = (barrier: Promise<unknown>, ...operations: Promise<unknown>[]) =>
      Promise.race([
        barrier,
        ...operations.map((operation) =>
          operation.then(() => {
            throw new Error('Una operación terminó antes de llegar a la barrera.');
          }),
        ),
      ]);

    /** Suelta las barreras y espera lo pendiente (cierra sus transacciones) antes de restaurar. */
    async function settle(
      release: () => void,
      pending: Promise<unknown>[],
      ...restore: Array<() => void>
    ) {
      release();
      await Promise.allSettled(pending);
      restore.forEach((undo) => undo());
    }

    async function someoneWaitsForALock() {
      // 600 × 50 ms: unos 30 s.
      for (let attempt = 0; attempt < 600; attempt += 1) {
        const [row] = (await ds.query(
          `SELECT COUNT(*)::int AS total FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event_type = 'Lock'`,
        )) as Array<{ total: number }>;
        if (row!.total > 0) return;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('Nadie llegó a esperar un bloqueo.');
    }

    /** La revalidación previa no corre: así la promoción llega con lo que se simuló antes. */
    const skipRestage = () =>
      jest.spyOn(simulation, 'restageForPromotion').mockResolvedValue(false);

    it('supresión en curso y promoción: la supresión termina y el lote no lo recrea', async () => {
      const [client, other] = [run * 10 + 251, run * 10 + 252];
      // Simulado antes de que existiera: su intermedia quedó aceptada.
      const stale = await simulatedBatch([client, other]);
      const person = await promotedPerson(client);
      const requestId = await completeRequest(documentFor(251), person.partyId);
      const restage = skipRestage();
      const pause = pauseErasure('antes');
      const pending: Promise<unknown>[] = [];
      try {
        const erasing = erase(requestId);
        pending.push(erasing);
        await before(pause.paused, erasing);
        const promoting = promoteNow(stale);
        pending.push(promoting);
        await before(someoneWaitsForALock(), erasing, promoting);
        pause.release();
        await Promise.all([erasing, promoting]);
      } finally {
        await settle(pause.release, pending, pause.restore, () => restage.mockRestore());
      }
      await expect(rowsFor(documentFor(251))).resolves.toEqual({ subscribers: 0, parties: 0 });
      await expect(rowsFor(documentFor(252))).resolves.toEqual({ subscribers: 1, parties: 1 });
      await expect(stagedOf(stale, client)).resolves.toEqual([]);
    });

    it('supresión en curso de quien solo es una ficha: la promoción la espera y no lo crea', async () => {
      const [client, other] = [run * 10 + 253, run * 10 + 254];
      const partyId = await runInTenantSchema(ds, schemaName, async (qr) => {
        const writer = new PartyWriteAdapter(config, new PrivacyMarksAdapter(ds));
        const created = await writer.ensurePartyWithRole(
          {
            partyType: 'NATURAL' as never,
            documentType: 'CC' as never,
            documentNumber: documentFor(253),
            displayName: 'Titular sintético',
          },
          'CUSTOMER' as never,
          { manager: qr.manager, actorUserId: actorId },
        );
        return created.partyId;
      });
      const requestId = await completeRequest(documentFor(253), partyId);
      const restage = skipRestage();
      const pause = pauseErasure('despues');
      const pending: Promise<unknown>[] = [];
      let batchId: string;
      try {
        const erasing = erase(requestId);
        pending.push(erasing);
        await before(pause.paused, erasing);
        // La supresión aún no confirma: la simulación lo acepta.
        batchId = await simulatedBatch([client, other]);
        const promoting = promoteNow(batchId);
        pending.push(promoting);
        await before(someoneWaitsForALock(), erasing, promoting);
        pause.release();
        await Promise.all([erasing, promoting]);
      } finally {
        await settle(pause.release, pending, pause.restore, () => restage.mockRestore());
      }
      await expect(rowsFor(documentFor(253))).resolves.toEqual({ subscribers: 0, parties: 0 });
      await expect(rowsFor(documentFor(254))).resolves.toEqual({ subscribers: 1, parties: 1 });
      const own = await stagedOf(batchId!, client);
      expectRedacted(own);
      expect(own.map((row) => row.rejection_reason)).toContain('TITULAR_ANONIMIZADO');
    });

    it('promoción en curso y supresión: la supresión espera, termina y no queda nada', async () => {
      const [client, other] = [run * 10 + 255, run * 10 + 256];
      const stale = await simulatedBatch([client, other]);
      const person = await promotedPerson(client);
      const requestId = await completeRequest(documentFor(255), person.partyId);
      const internals = promotion as unknown as {
        promoteTitular: (...args: unknown[]) => Promise<void>;
      };
      const original = internals.promoteTitular.bind(promotion);
      let reached!: () => void;
      let release!: () => void;
      const paused = new Promise<void>((resolve) => (reached = resolve));
      const gate = new Promise<void>((resolve) => (release = resolve));
      // Dentro de la transacción del titular, con la solicitud y el lote ya tomados.
      const holding = jest
        .spyOn(internals, 'promoteTitular')
        .mockImplementationOnce(async (...args) => {
          reached();
          await gate;
          await original(...args);
        });
      const restage = skipRestage();
      const pending: Promise<unknown>[] = [];
      try {
        const promoting = promoteNow(stale);
        pending.push(promoting);
        await before(paused, promoting);
        const erasing = erase(requestId);
        pending.push(erasing);
        await before(someoneWaitsForALock(), promoting, erasing);
        release();
        await Promise.all([promoting, erasing]);
      } finally {
        await settle(
          release,
          pending,
          () => holding.mockRestore(),
          () => restage.mockRestore(),
        );
      }
      await expect(rowsFor(documentFor(255))).resolves.toEqual({ subscribers: 0, parties: 0 });
      await expect(stagedOf(stale, client)).resolves.toEqual([]);
      await expect(stagedOf(person.batchId, client)).resolves.toEqual([]);
    });

    it.each([
      ['alta', 261],
      ['edición', 263],
    ] as const)(
      '%s de la equivalencia TITULAR durante la supresión: no queda',
      async (kind, at) => {
        const client = run * 10 + at;
        const person = await promotedPerson(client);
        const mappings = new MigrationMappingsService(
          ds,
          audit as never,
          new CrmMigrationTitularLookupAdapter(
            { activeMarks: jest.fn().mockResolvedValue({}) } as never,
            new PrivacyRequestsReadAdapter(ds),
          ),
          crypto,
          new MigrationTitularDisclosure(
            { consume: jest.fn().mockResolvedValue({ allowed: true }) } as never,
            audit as never,
            { recordLookup: jest.fn() } as never,
          ),
        );
        const actor = { id: actorId, role: 'ADMIN' };
        const input = { action: 'EQUIVALE' as const, targetRef: person.subscriberId };
        const create = () =>
          inTenant(() =>
            mappings.create(
              scope(),
              { ...input, kind: 'TITULAR', externalValue: String(client) },
              actor,
              true,
            ),
          );
        const existing = kind === 'edición' ? (await create()).id : null;
        const requestId = await completeRequest(documentFor(at), person.partyId);
        const pause = pauseErasure('despues');
        const pending: Promise<unknown>[] = [];
        try {
          const erasing = erase(requestId);
          pending.push(erasing);
          await before(pause.paused, erasing);
          const saving = (
            existing
              ? inTenant(() => mappings.update(scope(), existing, input, actor, true))
              : create()
          ).then(
            () => 'guardada',
            () => 'rechazada',
          );
          pending.push(saving);
          await before(someoneWaitsForALock(), erasing, saving);
          pause.release();
          await erasing;
          await expect(saving).resolves.toBe('rechazada');
        } finally {
          await settle(pause.release, pending, pause.restore);
        }
        await expect(mappingValues([String(client)])).resolves.toEqual([]);
      },
    );

    it('suprimido entre simular y promover: no se crea y sus intermedias quedan sin datos', async () => {
      const [erasedClient, otherClient] = [run * 10 + 211, run * 10 + 212];
      const batchId = await simulatedBatch([erasedClient, otherClient]);
      // La revalidación no corre si algo ya se promovió: aquí se salta para probar la promoción.
      const restage = jest.spyOn(simulation, 'restageForPromotion').mockResolvedValue(false);
      const requestId = await openRequest(documentFor(211));
      await sql(
        `UPDATE data_subject_requests
            SET status = 'RESUELTA', resolved_at = now(), erased_at = now() WHERE id = $1`,
        [requestId],
      );
      try {
        await promoteNow(batchId);
      } finally {
        restage.mockRestore();
      }
      await expect(rowsFor(documentFor(211))).resolves.toEqual({ subscribers: 0, parties: 0 });
      await expect(rowsFor(documentFor(212))).resolves.toEqual({ subscribers: 1, parties: 1 });
      const own = await stagedOf(batchId, erasedClient);
      expectRedacted(own);
      expect(own.map((row) => row.rejection_reason)).toContain('TITULAR_ANONIMIZADO');
    });

    it('solo cuenta la supresión cumplida del propio titular', async () => {
      const lookup = new CrmMigrationTitularLookupAdapter(
        { activeMarks: jest.fn() } as never,
        new PrivacyRequestsReadAdapter(ds),
      );
      const rollback = new Error('rollback');
      // Todo en una transacción que se deshace: no depende de otras pruebas ni deja restos.
      const scenario = runInTenantSchema(ds, schemaName, async (qr) => {
        const suppressed = async (document: string) => {
          const facts = await lookup.lookup(qr, {
            tenantId,
            documentHmacs: [],
            externalIds: [],
            suppressionCandidates: [
              suppressionCandidate({ documentType: 'CC', documentNumber: document }, (value) =>
                crypto.documentHmac(value),
              ),
            ],
          });
          return facts.suppressedHmacs.size === 1;
        };
        let next = 0;
        /** Solicitud con su ficha y un suscriptor enlazado sin anonimizar. */
        const seed = async (set: string, requesterKind = 'TITULAR') => {
          const [id, partyId, subscriberId] = [randomUUID(), randomUUID(), randomUUID()];
          const document = documentFor(270 + next++);
          await qr.query(
            `INSERT INTO party (id, party_type, document_type, document_number, display_name, status)
             VALUES ($1, 'NATURAL', 'CC', $2, 'Sintético', 'ACTIVE')`,
            [partyId, `sintetico-${partyId}`],
          );
          await qr.query(
            `INSERT INTO subscribers
               (id, tenant_id, party_id, person_type, customer_segment, vat_treatment, address,
                created_by, document_type, document_number_encrypted, first_name, last_name,
                stratum, status)
             VALUES ($1, $2, $3, 'NATURAL', 'RESIDENTIAL', 'STANDARD', 'Sintética', $4, 'CC',
                     'sintetico', 'Titular', 'Sintético', 1, 'LEAD')`,
            [subscriberId, tenantId, partyId, actorId],
          );
          await qr.query(
            `INSERT INTO data_subject_requests
               (id, requester_kind, kind, "right", status, received_at, due_at, party_id,
                requester_document_hmac, requester_document_type)
             VALUES ($1, $2, 'CONSULTA', 'SUPRIMIR', 'RADICADA', now(), current_date, $3, $4, 'CC')`,
            [id, requesterKind, partyId, crypto.documentHmac(document)],
          );
          await qr.query(`UPDATE data_subject_requests SET ${set} WHERE id = $1`, [id]);
          const anonymize = (markedBy: string) =>
            qr.query(
              `UPDATE subscribers SET anonymized_at = now(), anonymized_request_id = $2
                WHERE id = $1`,
              [subscriberId, markedBy],
            );
          return { id, document, anonymize };
        };
        const verified = `identity_verified_at = now(), identity_verified_by = '${actorId}',
                          identity_verification_method = 'DOCUMENTO_PRESENCIAL'`;
        const resolved = `${verified}, status = 'RESUELTA', resolved_at = now()`;
        const erased = `${resolved}, erased_at = now()`;
        const denied = `status = 'NO_PROCEDENTE', resolved_at = now(),
                        legal_basis = 'DEBER_LEGAL_CONSERVACION', ${verified}`;
        const notLegitimated = `status = 'NO_PROCEDENTE', resolved_at = now(),
                                legal_basis = 'SOLICITANTE_NO_LEGITIMADO'`;

        await expect(suppressed((await seed(erased)).document)).resolves.toBe(true);
        // En trámite, o resuelta dejando los datos solo bloqueados.
        const open = await seed(`${verified}, status = 'EN_TRAMITE'`);
        await expect(suppressed(open.document)).resolves.toBe(false);
        await expect(suppressed((await seed(resolved)).document)).resolves.toBe(false);
        // Negada por conservación: cuenta solo cuando su ficha se anonimiza después.
        const retained = await seed(denied);
        await expect(suppressed(retained.document)).resolves.toBe(false);
        await retained.anonymize(randomUUID());
        await expect(suppressed(retained.document)).resolves.toBe(true);
        // Negada por otra causa, con identidad verificada o sin verificar.
        for (const set of [notLegitimated, `${notLegitimated}, ${verified}`]) {
          const other = await seed(set);
          await other.anonymize(randomUUID());
          await expect(suppressed(other.document)).resolves.toBe(false);
        }
        // La huella de un representante no es la del titular.
        const representative = await seed(erased, 'REPRESENTANTE');
        await expect(suppressed(representative.document)).resolves.toBe(false);
        // Minimizada: coincidía y deja de hacerlo al perder la huella.
        const minimized = await seed(erased);
        await expect(suppressed(minimized.document)).resolves.toBe(true);
        await qr.query(
          `UPDATE data_subject_requests
              SET requester_document_hmac = NULL, requester_document_encrypted = NULL,
                  requester_document_type = NULL, requester_name_encrypted = NULL,
                  requester_contact_encrypted = NULL, minimized_at = now(),
                  retention_closed_at = now()
            WHERE id = $1`,
          [minimized.id],
        );
        await expect(suppressed(minimized.document)).resolves.toBe(false);
        // Anonimizado por el CLI, sin `erased_at`: la marca lleva la solicitud.
        const byCli = await seed(`${verified}, status = 'EN_TRAMITE'`);
        await expect(suppressed(byCli.document)).resolves.toBe(false);
        await byCli.anonymize(byCli.id);
        await expect(suppressed(byCli.document)).resolves.toBe(true);
        // Igual cuando lo anonimizado es su expediente.
        const byFile = await seed(`${verified}, status = 'EN_TRAMITE'`);
        await expect(suppressed(byFile.document)).resolves.toBe(false);
        await qr.query(
          `INSERT INTO expediente_records
             (tenant_id, full_name, created_by, anonymized_at, anonymized_request_id)
           VALUES ($1, 'Sintético', $2, now(), $3)`,
          [tenantId, actorId, byFile.id],
        );
        await expect(suppressed(byFile.document)).resolves.toBe(true);
        throw rollback;
      });
      await expect(scenario).rejects.toBe(rollback);
    });
  });

  describe('spec MOD09 adjuntos §2.3: adjuntos de comentarios de tickets', () => {
    const attachmentObjectKey = (assetId: string) => `${schemaName}/ticket_attachment/${assetId}`;

    async function attachmentsOf(batchId: string) {
      return sql<{
        id: string;
        external_id: string;
        filename: string;
        content_type: string;
        size_bytes: number;
        media_asset_id: string;
        comment_body: string;
        comment_internal: boolean;
        ticket_external_id: string;
      }>(
        `SELECT a.id::text, a.external_id, a.filename, a.content_type, a.size_bytes,
                a.media_asset_id::text, c.body AS comment_body, c.is_internal AS comment_internal,
                t.external_id AS ticket_external_id
           FROM ticket_comment_attachments a
           JOIN ticket_comments c ON c.id = a.comment_id AND c.ticket_id = a.ticket_id
           JOIN support_tickets t ON t.id = a.ticket_id
          WHERE a.import_batch_id = $1
          ORDER BY a.external_id`,
        [batchId],
      );
    }

    async function assetsOf(ids: string[]) {
      return (await ds.query(
        `SELECT id::text, asset_status, usage, deleted_at FROM public.media_assets
          WHERE id = ANY($1::uuid[]) ORDER BY id`,
        [ids],
      )) as Array<{ id: string; asset_status: string; usage: string; deleted_at: Date | null }>;
    }

    async function commentsOf(ticketExternalId: string) {
      return sql<{ id: string; body: string }>(
        `SELECT c.id::text, c.body FROM ticket_comments c
           JOIN support_tickets t ON t.id = c.ticket_id
          WHERE t.external_id = $1 ORDER BY c.created_at`,
        [ticketExternalId],
      );
    }

    it('criterios 5 y 6: importa PNG, PDF y MP4 en su comentario; ausente e inválido se cuentan y el comentario queda; repetir no duplica', async () => {
      const clientId = run * 10 + 30;
      const firstAttachmentId = clientId * 100;
      const batchId = await simulatedBatch(
        [clientId],
        [],
        syntheticTicketAttachments(firstAttachmentId),
      );
      await expect(promoteNow(batchId)).resolves.toBe('CONCILIADO');

      const report = MigrationBatchReportSchema.parse(await batches.getReport(scope(), batchId));
      expect(report.promotion?.adjuntosTickets).toEqual({
        importados: 3,
        existentes: 0,
        noImportados: { ARCHIVO_AUSENTE: 1, TIPO_NO_PERMITIDO: 1 },
      });
      const ticketExternalId = `uisp:ticket:${syntheticFirstTicketId(clientId)}`;
      // Los dos comentarios se importan aunque el segundo tenga sus dos adjuntos rechazados.
      expect((await commentsOf(ticketExternalId)).map((row) => row.body)).toEqual([
        'Comentario sintético con foto, acta y video',
        'Comentario sintético con adjunto ausente e inválido',
      ]);

      const rows = await attachmentsOf(batchId);
      expect(
        rows.map(({ external_id, filename, content_type, size_bytes, comment_body }) => ({
          external_id,
          filename,
          content_type,
          size_bytes,
          comment_body,
        })),
      ).toEqual([
        {
          external_id: `uisp:ticket_attachment:${firstAttachmentId}`,
          filename: 'foto sintética.png',
          content_type: 'image/png',
          size_bytes: syntheticAttachmentBytes.png().length,
          comment_body: 'Comentario sintético con foto, acta y video',
        },
        {
          external_id: `uisp:ticket_attachment:${firstAttachmentId + 1}`,
          filename: 'acta.pdf',
          content_type: 'application/pdf',
          size_bytes: syntheticAttachmentBytes.pdf().length,
          comment_body: 'Comentario sintético con foto, acta y video',
        },
        {
          external_id: `uisp:ticket_attachment:${firstAttachmentId + 2}`,
          filename: 'video.mp4',
          content_type: 'video/mp4',
          size_bytes: syntheticAttachmentBytes.mp4().length,
          comment_body: 'Comentario sintético con foto, acta y video',
        },
      ]);
      expect(new Set(rows.map((row) => row.ticket_external_id))).toEqual(
        new Set([ticketExternalId]),
      );
      // Importados: AVAILABLE tras la firma; el objeto en claro en el bucket privado (como B).
      const assets = await assetsOf(rows.map((row) => row.media_asset_id));
      expect(assets).toHaveLength(3);
      for (const asset of assets) {
        expect(asset).toMatchObject({
          asset_status: 'AVAILABLE',
          usage: 'ticket_attachment',
          deleted_at: null,
        });
      }
      const pngRow = rows.find((row) => row.content_type === 'image/png')!;
      expect(objects.get(attachmentObjectKey(pngRow.media_asset_id))).toEqual(
        syntheticAttachmentBytes.png(),
      );

      // Reintento del job sobre el mismo lote: nada se duplica.
      await sql(
        `UPDATE migration_batches
            SET status = 'CARGADO', promotion = jsonb_set(promotion, '{procesamiento}', '"FALLIDO"'::jsonb),
                reconciled_at = NULL
          WHERE id = $1`,
        [batchId],
      );
      await expect(promoteNow(batchId)).resolves.toBe('CONCILIADO');
      expect(await attachmentsOf(batchId)).toHaveLength(3);
      const retried = MigrationBatchReportSchema.parse(await batches.getReport(scope(), batchId));
      expect(retried.promotion?.adjuntosTickets).toEqual(report.promotion?.adjuntosTickets);

      // Reimportar el mismo ZIP en otro lote: el ticket existe, sus adjuntos también.
      const second = await simulatedBatch(
        [clientId],
        [],
        syntheticTicketAttachments(firstAttachmentId),
      );
      await expect(promoteNow(second)).resolves.toBe('CONCILIADO');
      const secondReport = MigrationBatchReportSchema.parse(
        await batches.getReport(scope(), second),
      );
      expect(secondReport.promotion?.adjuntosTickets).toEqual({
        importados: 0,
        existentes: 3,
        noImportados: { COMENTARIO_NO_IMPORTADO: 2 },
      });
      const [{ total }] = (await sql<{ total: number }>(
        `SELECT COUNT(*)::int AS total FROM ticket_comment_attachments WHERE external_id = ANY($1::varchar[])`,
        [[0, 1, 2, 3, 4].map((n) => `uisp:ticket_attachment:${firstAttachmentId + n}`)],
      )) as [{ total: number }];
      expect(total).toBe(3);

      // Criterio 7: el segundo lote no creó adjuntos; el primero retira los suyos con su archivo.
      await expect(reversion.revert(scope(), second, actorId)).resolves.toMatchObject({
        status: 'REVERTIDO',
        adjuntosTicketsRetirados: 0,
      });
      const result = MigrationRevertResultSchema.parse(
        await reversion.revert(scope(), batchId, actorId),
      );
      expect(result.adjuntosTicketsRetirados).toBe(3);
      expect(result.retirados.TICKET).toBe(2);
      expect(await attachmentsOf(batchId)).toHaveLength(0);
      for (const asset of await assetsOf(rows.map((row) => row.media_asset_id))) {
        expect(asset.deleted_at).not.toBeNull();
      }
      for (const row of rows)
        expect(objects.has(attachmentObjectKey(row.media_asset_id))).toBe(false);
    });

    it('D4: un comentario de UISP solo con adjuntos se importa con texto vacío y conserva su adjunto', async () => {
      const clientId = run * 10 + 32;
      const firstAttachmentId = clientId * 100;
      const png = syntheticAttachmentBytes.png();
      const batchId = await simulatedBatch([clientId], [], {
        ticketActivity: [
          {
            id: 1,
            public: true,
            createdAt: '2023-03-01T10:00:00-0500',
            comment: {
              body: '   ',
              attachments: [
                {
                  id: firstAttachmentId,
                  filename: 'solo.png',
                  mimeType: 'image/png',
                  size: png.length,
                },
              ],
            },
          },
        ],
        ticketFiles: { 'solo.png': png },
      });
      await expect(promoteNow(batchId)).resolves.toBe('CONCILIADO');

      const report = MigrationBatchReportSchema.parse(await batches.getReport(scope(), batchId));
      expect(report.promotion?.adjuntosTickets).toEqual({
        importados: 1,
        existentes: 0,
        noImportados: {},
      });
      const ticketExternalId = `uisp:ticket:${syntheticFirstTicketId(clientId)}`;
      expect((await commentsOf(ticketExternalId)).map((row) => row.body)).toEqual(['']);
      const rows = await attachmentsOf(batchId);
      expect(rows.map(({ external_id, comment_body }) => ({ external_id, comment_body }))).toEqual([
        { external_id: `uisp:ticket_attachment:${firstAttachmentId}`, comment_body: '' },
      ]);
    });

    it('criterio 7: un adjunto añadido a mano en un comentario importado bloquea la reversión sin borrar nada', async () => {
      const clientId = run * 10 + 31;
      const firstAttachmentId = clientId * 100;
      const batchId = await simulatedBatch(
        [clientId],
        [],
        syntheticTicketAttachments(firstAttachmentId),
      );
      await promoteNow(batchId);
      const imported = await attachmentsOf(batchId);
      expect(imported).toHaveLength(3);
      const ticketExternalId = `uisp:ticket:${syntheticFirstTicketId(clientId)}`;
      const [comment] = await commentsOf(ticketExternalId);
      const [ticket] = await sql<{ id: string }>(
        `SELECT id::text FROM support_tickets WHERE external_id = $1`,
        [ticketExternalId],
      );

      // Adjunto manual (como la subida del portal: activo en cuarentena y fila sin lote).
      const manualAssetId = await runInTenantSchema(ds, schemaName, async (qr) => {
        const file = {
          buffer: syntheticAttachmentBytes.pdf(),
          declaredContentType: 'application/pdf',
          originalName: 'manual.pdf',
        };
        const inspection = media.inspect(file);
        if (!inspection.ok) throw new Error('inspección sintética inválida');
        const { mediaAssetId } = await media.store(
          {
            manager: qr.manager,
            tenantSchema: schemaName,
            actorId,
            initialStatus: 'QUARANTINED',
          },
          file,
          inspection,
        );
        await qr.query(
          `INSERT INTO ticket_comment_attachments (
             tenant_id, ticket_id, comment_id, media_asset_id, filename, content_type, size_bytes,
             uploaded_by_user_id)
           VALUES ($1, $2, $3, $4, 'manual.pdf', 'application/pdf', $5, $6)`,
          [tenantId, ticket!.id, comment!.id, mediaAssetId, inspection.sizeBytes, actorId],
        );
        return mediaAssetId;
      });

      const blocked = await reversion
        .revert(scope(), batchId, actorId)
        .catch((error: unknown) => error);
      expect(blocked).toMatchObject({
        response: {
          code: 'MIGRATION_REVERT_BLOCKED',
          message: expect.stringContaining('1 adjunto añadido a mano en un ticket importado'),
          details: {
            blockers: expect.arrayContaining([{ motivo: 'TICKET_POSTERIOR', cantidad: 1 }]),
          },
        },
      });
      // Nada se tocó: filas, activos y objetos de importados y manual siguen.
      expect(await attachmentsOf(batchId)).toHaveLength(3);
      const [{ manual }] = (await sql<{ manual: number }>(
        `SELECT COUNT(*)::int AS manual FROM ticket_comment_attachments
          WHERE media_asset_id = $1 AND import_batch_id IS NULL`,
        [manualAssetId],
      )) as [{ manual: number }];
      expect(manual).toBe(1);
      const assetIds = [...imported.map((row) => row.media_asset_id), manualAssetId];
      for (const asset of await assetsOf(assetIds)) expect(asset.deleted_at).toBeNull();
      for (const id of assetIds) expect(objects.has(attachmentObjectKey(id))).toBe(true);
      expect((await countsFor(batchId)).tickets).toBe(2);

      // Quitado el manual (lo hace una persona; aquí por SQL), la reversión retira los importados.
      await sql(`DELETE FROM ticket_comment_attachments WHERE media_asset_id = $1`, [
        manualAssetId,
      ]);
      await ds.query(`DELETE FROM public.media_assets WHERE id = $1`, [manualAssetId]);
      objects.delete(attachmentObjectKey(manualAssetId));
      await expect(reversion.revert(scope(), batchId, actorId)).resolves.toMatchObject({
        status: 'REVERTIDO',
        adjuntosTicketsRetirados: 3,
      });
      for (const row of imported)
        expect(objects.has(attachmentObjectKey(row.media_asset_id))).toBe(false);
    });
  });

  describe('spec 2026-11-15 «usuarios» §2.6–§2.8: atribución al personal de iWana', () => {
    const userIds: string[] = [];
    // Números de UISP únicos por corrida (enteros que caben en integer).
    const uisp = (offset: number) => run * 100 + offset;
    const T1 = '2023-03-01T08:00:00-0500';
    const T2 = '2023-03-02T09:30:00-0500';

    async function seedUser(): Promise<string> {
      const id = randomUUID();
      await sql(
        `INSERT INTO users (
           id, email, email_hmac, password_hash, role, status, tenant_id,
           mfa_enabled, mfa_required, is_operational_resource,
           password_reset_required, failed_login_attempts, locked_until,
           email_verified, created_at, updated_at
         ) VALUES ($1, $2, $3, $4, 'SUPPORT', 'ACTIVE', $5,
                   false, false, false, false, 0, NULL, false, now(), now())`,
        [
          id,
          `uisp-attr-${id.slice(0, 8)}@example.invalid`,
          createHash('sha256').update(id).digest('hex'),
          '!'.repeat(60),
          tenantId,
        ],
      );
      userIds.push(id);
      return id;
    }

    const linkUser = (number: number, userId: string) =>
      sql(
        `INSERT INTO migration_mappings
           (tenant_id, source_system, kind, external_value, action, target_ref, created_by)
         VALUES ($1, 'UISP', 'USUARIO', $2, 'EQUIVALE', $3, $4)`,
        [tenantId, String(number), userId, actorId],
      );

    async function ticketState(batchId: string) {
      const [ticket] = await sql<{ id: string; assigned: string | null; created_by: string }>(
        `SELECT id::text, assigned_user_id::text AS assigned, created_by_user_id::text AS created_by
           FROM support_tickets WHERE import_batch_id = $1 AND subject = 'Ticket sintético con tareas'`,
        [batchId],
      );
      const comments = await sql<{ body: string; author: string | null }>(
        `SELECT body, author_user_id::text AS author FROM ticket_comments
          WHERE ticket_id = $1 ORDER BY body`,
        [ticket!.id],
      );
      const payments = await sql<{ external_id: string; created_by: string }>(
        `SELECT external_id, created_by::text FROM billing_payments
          WHERE import_batch_id = $1 ORDER BY external_id`,
        [batchId],
      );
      return {
        ticket: ticket!,
        authors: Object.fromEntries(comments.map((c) => [c.body, c.author])),
        payments: payments.map((p) => p.created_by),
      };
    }

    async function unlinkedObservation(batchId: string): Promise<number | undefined> {
      const [row] = await sql<{ n: number | null }>(
        `SELECT (counts->'observaciones'->>'USUARIO_UISP_SIN_ENLAZAR')::int AS n
           FROM migration_batches WHERE id = $1`,
        [batchId],
      );
      return row?.n ?? undefined;
    }

    afterAll(async () => {
      if (!ds?.isInitialized || userIds.length === 0) return;
      await sql(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [userIds]);
    });

    it('promueve con asignado, autores, creador y registrador enlazados; cuenta los no enlazados', async () => {
      const ana = await seedUser();
      const luis = await seedUser();
      const deleted = await seedUser();
      await sql(`UPDATE users SET deleted_at = now() WHERE id = $1`, [deleted]);
      await linkUser(uisp(1), ana);
      await linkUser(uisp(2), luis);
      await linkUser(uisp(3), deleted);
      const batchId = await simulatedBatch([run * 10 + 20], [], {
        ticketAssignedUserId: uisp(2),
        ticketActivity: [
          { id: 1, userId: uisp(1), public: true, createdAt: T1, comment: { body: 'Abre' } },
          { id: 2, userId: uisp(4), public: false, comment: { body: 'Sin enlazar' } },
          { id: 3, userId: uisp(3), public: true, createdAt: T2, comment: { body: 'Borrado' } },
        ],
        paymentUserIds: [uisp(2), uisp(4)],
      });
      await expect(promoteNow(batchId)).resolves.toBe('CONCILIADO');

      const state = await ticketState(batchId);
      expect(state.ticket.assigned).toBe(luis);
      expect(state.ticket.created_by).toBe(ana);
      expect(state.authors).toEqual({ Abre: ana, 'Sin enlazar': actorId, Borrado: actorId });
      expect(state.payments).toEqual([luis, actorId]);
      const [other] = await sql<{ assigned: string | null; created_by: string }>(
        `SELECT assigned_user_id::text AS assigned, created_by_user_id::text AS created_by
           FROM support_tickets WHERE import_batch_id = $1 AND subject = 'Ticket sintético sin tareas'`,
        [batchId],
      );
      expect(other).toEqual({ assigned: null, created_by: actorId });
      // uisp(3) apunta a un usuario borrado y uisp(4) no tiene equivalencia.
      expect(await unlinkedObservation(batchId)).toBe(2);
      const report = MigrationBatchReportSchema.parse(await batches.getReport(scope(), batchId));
      expect(report.counts?.observaciones).toMatchObject({ USUARIO_UISP_SIN_ENLAZAR: 2 });
      expect(JSON.stringify(report.counts)).not.toContain(String(uisp(4)));
    });

    it('sin equivalencias queda como hoy; «Actualizar autores» corrige, respeta y es idempotente', async () => {
      const ana = await seedUser();
      const luis = await seedUser();
      const someone = await seedUser();
      const batchId = await simulatedBatch([run * 10 + 21], [], {
        ticketAssignedUserId: uisp(12),
        ticketActivity: [
          { id: 1, userId: uisp(11), public: true, createdAt: T1, comment: { body: 'Abre' } },
          { id: 2, userId: uisp(13), public: false, comment: { body: 'Otro' } },
          { id: 3, userId: null, public: true, createdAt: T2, comment: { body: 'Cliente' } },
        ],
        paymentUserIds: [uisp(12), uisp(11)],
      });
      await expect(promoteNow(batchId)).resolves.toBe('CONCILIADO');
      const before = await ticketState(batchId);
      expect(before.ticket).toMatchObject({ assigned: null, created_by: actorId });
      // Ola B: el comentario sin `userId` es del cliente (`author_user_id` NULL), no del importador.
      expect(before.authors).toEqual({ Abre: actorId, Otro: actorId, Cliente: null });
      expect(before.payments).toEqual([actorId, actorId]);
      expect(await unlinkedObservation(batchId)).toBe(3);

      // Sin equivalencias todavía: no cambia nada.
      await expect(promotion.refreshAuthors(scope(), batchId, actorId)).resolves.toEqual({
        tickets: 0,
        comentarios: 0,
        pagos: 0,
        respetados: 0,
        sinEnlazar: 3,
      });

      await linkUser(uisp(11), ana);
      await linkUser(uisp(12), luis);
      await linkUser(uisp(13), luis);
      // Alguien lo asignó a mano después de importar: se respeta.
      await sql(`UPDATE support_tickets SET assigned_user_id = $2 WHERE id = $1`, [
        before.ticket.id,
        someone,
      ]);

      await expect(promotion.refreshAuthors(scope(), batchId, actorId)).resolves.toEqual({
        tickets: 1,
        comentarios: 2,
        pagos: 2,
        respetados: 1,
        sinEnlazar: 0,
      });
      const after = await ticketState(batchId);
      expect(after.ticket).toMatchObject({ assigned: someone, created_by: ana });
      expect(after.authors).toEqual({ Abre: ana, Otro: luis, Cliente: null });
      expect(after.payments).toEqual([luis, ana]);
      expect(await unlinkedObservation(batchId)).toBeUndefined();

      // Repetir no cambia nada nuevo y vuelve a contar lo respetado.
      await expect(promotion.refreshAuthors(scope(), batchId, actorId)).resolves.toEqual({
        tickets: 0,
        comentarios: 0,
        pagos: 0,
        respetados: 1,
        sinEnlazar: 0,
      });
      expect(await ticketState(batchId)).toEqual(after);

      // §2.8: revertir el lote retira lo importado pero no borra usuarios.
      await reversion.revert(scope(), batchId, actorId);
      const [left] = await sql<{ n: number }>(
        `SELECT COUNT(*)::int AS n FROM users WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL`,
        [[ana, luis, someone]],
      );
      expect(left!.n).toBe(3);
      const [mappings] = await sql<{ n: number }>(
        `SELECT COUNT(*)::int AS n FROM migration_mappings
          WHERE tenant_id = $1 AND kind = 'USUARIO' AND external_value = ANY($2::varchar[])`,
        [tenantId, [String(uisp(11)), String(uisp(12)), String(uisp(13))]],
      );
      expect(mappings!.n).toBe(3);
    });

    it('«Actualizar autores» respeta cambios manuales en creador, autor de comentario y registrador, y audita cada fila', async () => {
      const ana = await seedUser();
      const luis = await seedUser();
      const someone = await seedUser();
      const batchId = await simulatedBatch([run * 10 + 22], [], {
        ticketAssignedUserId: uisp(22),
        ticketActivity: [
          { id: 1, userId: uisp(21), public: true, createdAt: T1, comment: { body: 'Abre' } },
          { id: 2, userId: uisp(23), public: false, comment: { body: 'Otro' } },
        ],
        paymentUserIds: [uisp(22), uisp(21)],
      });
      await expect(promoteNow(batchId)).resolves.toBe('CONCILIADO');
      const before = await ticketState(batchId);
      expect(before.ticket).toMatchObject({ assigned: null, created_by: actorId });
      expect(before.authors).toEqual({ Abre: actorId, Otro: actorId });
      expect(before.payments).toEqual([actorId, actorId]);

      await linkUser(uisp(21), ana);
      await linkUser(uisp(22), luis);
      await linkUser(uisp(23), luis);
      // Cambios manuales posteriores a la importación, uno por columna re-atribuible.
      await sql(`UPDATE support_tickets SET created_by_user_id = $2 WHERE id = $1`, [
        before.ticket.id,
        someone,
      ]);
      await sql(
        `UPDATE ticket_comments SET author_user_id = $2 WHERE ticket_id = $1 AND body = 'Otro'`,
        [before.ticket.id, someone],
      );
      const [firstPayment] = await sql<{ id: string }>(
        `SELECT id::text FROM billing_payments WHERE import_batch_id = $1 ORDER BY external_id LIMIT 1`,
        [batchId],
      );
      await sql(`UPDATE billing_payments SET created_by = $2 WHERE id = $1`, [
        firstPayment!.id,
        someone,
      ]);
      audit.logWithin.mockClear();

      await expect(promotion.refreshAuthors(scope(), batchId, actorId)).resolves.toEqual({
        tickets: 1,
        comentarios: 1,
        pagos: 1,
        respetados: 3,
        sinEnlazar: 0,
      });
      const after = await ticketState(batchId);
      // Asignado vacío se completa; creador, comentario «Otro» y primer pago se respetan.
      expect(after.ticket).toMatchObject({ assigned: luis, created_by: someone });
      expect(after.authors).toEqual({ Abre: ana, Otro: someone });
      expect(after.payments).toEqual([someone, ana]);

      // S-4: una entrada de auditoría por fila cambiada, con ids de usuario y sin PII.
      const rowEntries = audit.logWithin.mock.calls
        .map(
          ([entry]) =>
            entry as { entityType: string; entityId: string; oldValue: unknown; newValue: unknown },
        )
        .filter((entry) => entry.entityType !== 'MigrationBatch');
      expect(rowEntries).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            entityType: 'SupportTicket',
            entityId: before.ticket.id,
            oldValue: { assigned_user_id: null },
            newValue: expect.objectContaining({
              assigned_user_id: luis,
              origen: 'ACTUALIZAR_AUTORES',
              batchId,
            }),
          }),
          expect.objectContaining({
            entityType: 'TicketComment',
            oldValue: { author_user_id: actorId },
            newValue: expect.objectContaining({ author_user_id: ana }),
          }),
          expect.objectContaining({
            entityType: 'BillingPayment',
            oldValue: { created_by: actorId },
            newValue: expect.objectContaining({ created_by: ana }),
          }),
        ]),
      );
      expect(rowEntries).toHaveLength(3);
      expect(JSON.stringify(rowEntries)).not.toContain('Abre');

      // Repetir: nada nuevo, ninguna entrada por fila.
      audit.logWithin.mockClear();
      await expect(promotion.refreshAuthors(scope(), batchId, actorId)).resolves.toMatchObject({
        tickets: 0,
        comentarios: 0,
        pagos: 0,
        respetados: 3,
      });
      expect(
        audit.logWithin.mock.calls.filter(
          ([entry]) => (entry as { entityType: string }).entityType !== 'MigrationBatch',
        ),
      ).toHaveLength(0);
    });

    describe('spec ola B «historial del ticket» §3.1–§3.5', () => {
      const T3 = '2023-03-03T10:00:00-0500';
      const T4 = '2023-03-03T11:00:00-0500';
      const iso = (value: string) => new Date(value).toISOString();

      /** Ticket con asignación, reasignación y cierre, y un comentario del cliente (sin `userId`). */
      const historyActivity = (a: number, b: number) => [
        { id: 1, userId: a, createdAt: T1, assignment: { assignedUserId: a } },
        { id: 2, userId: b, createdAt: T2, assignment: { assignedUserId: b } },
        { id: 3, userId: b, createdAt: T3, statusChange: { status: 3 } },
        { id: 4, public: true, createdAt: T4, comment: { body: 'Consulta del cliente' } },
      ];

      async function ticketId(batchId: string): Promise<string> {
        const [row] = await sql<{ id: string }>(
          `SELECT id::text FROM support_tickets
            WHERE import_batch_id = $1 AND subject = 'Ticket sintético con tareas'`,
          [batchId],
        );
        return row!.id;
      }

      const importedEvents = (batchId: string, ticket: string) =>
        sql<{
          type: string;
          occurred_at: Date;
          actor: string | null;
          payload: Record<string, unknown>;
          batch: string | null;
        }>(
          `SELECT event_type::text AS type, occurred_at, actor_user_id::text AS actor, payload,
                  import_batch_id::text AS batch
             FROM ticket_timeline_events
            WHERE ticket_id = $1 AND import_batch_id = $2
            ORDER BY occurred_at, event_type::text`,
          [ticket, batchId],
        );

      it('promueve el historial con actores sin resolver, «Actualizar autores» los completa sin duplicar', async () => {
        const ana = await seedUser();
        const luis = await seedUser();
        // Ana (usuario A) tiene equivalencia al promover; Luis (usuario B) todavía no.
        await linkUser(uisp(31), ana);
        const batchId = await simulatedBatch([run * 10 + 23], [], {
          ticketAssignedUserId: uisp(32),
          ticketActivity: historyActivity(uisp(31), uisp(32)),
        });
        await expect(promoteNow(batchId)).resolves.toBe('CONCILIADO');
        const ticket = await ticketId(batchId);

        const before = await importedEvents(batchId, ticket);
        expect(before.map((event) => event.type)).toEqual(['ASSIGNED', 'REASSIGNED', 'CLOSED']);
        expect(before.map((event) => event.occurred_at.toISOString())).toEqual([
          iso(T1),
          iso(T2),
          iso(T3),
        ]);
        expect(before.every((event) => event.batch === batchId)).toBe(true);
        expect(before.map((event) => event.actor)).toEqual([ana, null, null]);
        expect(before[0]!.payload).toEqual({ assignedUserId: ana });
        expect(before[1]!.payload).toEqual({
          previousAssignedUserId: ana,
          assignedUserId: null,
        });
        // El comentario del cliente nunca cae en quien importó (spec §3.3).
        const [comment] = await sql<{ kind: string; author: string | null }>(
          `SELECT author_kind AS kind, author_user_id::text AS author
             FROM ticket_comments WHERE ticket_id = $1 AND body = 'Consulta del cliente'`,
          [ticket],
        );
        expect(comment).toEqual({ kind: 'CUSTOMER', author: null });
        // Todo el ticket del lote: solo esos tres eventos, ninguno sin marca de lote.
        const [all] = await sql<{ n: number }>(
          `SELECT COUNT(*)::int AS n FROM ticket_timeline_events WHERE ticket_id = $1`,
          [ticket],
        );
        expect(all!.n).toBe(3);

        await linkUser(uisp(32), luis);
        await promotion.refreshAuthors(scope(), batchId, actorId);
        const after = await importedEvents(batchId, ticket);
        // Se reconstruyen, no se duplican: siguen tres, con fecha y tipo iguales.
        expect(after.map((event) => event.type)).toEqual(['ASSIGNED', 'REASSIGNED', 'CLOSED']);
        expect(after.map((event) => event.occurred_at.toISOString())).toEqual([
          iso(T1),
          iso(T2),
          iso(T3),
        ]);
        expect(after.map((event) => event.actor)).toEqual([ana, luis, luis]);
        expect(after[0]!.payload).toEqual({ assignedUserId: ana });
        expect(after[1]!.payload).toEqual({
          previousAssignedUserId: ana,
          assignedUserId: luis,
        });
        expect((await ticketState(batchId)).ticket.assigned).toBe(luis);
        expect((await ticketState(batchId)).authors).toEqual({ 'Consulta del cliente': null });

        // Repetir tampoco duplica.
        await promotion.refreshAuthors(scope(), batchId, actorId);
        expect(await importedEvents(batchId, ticket)).toHaveLength(3);
        const [again] = await sql<{ n: number }>(
          `SELECT COUNT(*)::int AS n FROM ticket_timeline_events WHERE import_batch_id = $1`,
          [batchId],
        );
        expect(again!.n).toBe(3);
      });

      it('un evento posterior sin lote bloquea la reversión (TICKET_POSTERIOR); sin él, retira los eventos y los tickets', async () => {
        const ana = await seedUser();
        await linkUser(uisp(33), ana);
        const batchId = await simulatedBatch([run * 10 + 24], [], {
          ticketActivity: historyActivity(uisp(33), uisp(33)),
        });
        await expect(promoteNow(batchId)).resolves.toBe('CONCILIADO');
        const ticket = await ticketId(batchId);
        expect(await importedEvents(batchId, ticket)).toHaveLength(3);

        // Un evento de iWana (sin `import_batch_id`) sobre el ticket importado.
        const [manual] = await sql<{ id: string }>(
          `INSERT INTO ticket_timeline_events (ticket_id, tenant_id, event_type, payload, actor_user_id, occurred_at)
           VALUES ($1, $2, 'COMMENT_ADDED', '{}'::jsonb, $3, now()) RETURNING id::text`,
          [ticket, tenantId, ana],
        );
        await expect(reversion.revert(scope(), batchId, actorId)).rejects.toMatchObject({
          response: {
            code: 'MIGRATION_REVERT_BLOCKED',
            details: { blockers: [{ motivo: 'TICKET_POSTERIOR', cantidad: 1 }] },
          },
        });
        // Nada se tocó: el ticket y los tres eventos importados siguen.
        expect((await countsFor(batchId)).tickets).toBe(2);
        expect(await importedEvents(batchId, ticket)).toHaveLength(3);

        // Los eventos importados por sí solos no bloquean: sin el manual, la reversión retira todo.
        await sql(`DELETE FROM ticket_timeline_events WHERE id = $1`, [manual!.id]);
        await reversion.revert(scope(), batchId, actorId);
        const [events] = await sql<{ n: number }>(
          `SELECT COUNT(*)::int AS n FROM ticket_timeline_events
            WHERE import_batch_id = $1 OR ticket_id = $2`,
          [batchId, ticket],
        );
        expect(events!.n).toBe(0);
        expect((await countsFor(batchId)).tickets).toBe(0);
      });
    });
  });

  describe('spec 2026-11-28 ola C — titular completo', () => {
    const noteBody = 'Cliente con cobro por visita; llamar por la tarde.';
    const extraAttributes = [
      { key: 'referencia', name: 'Referencia', value: 'Vecino de la tienda' },
      { key: 'visitas', name: 'Visitas', value: 3 },
      { key: 'vacio', name: 'Vacío', value: '   ' },
    ];
    const importedBody = [
      'Importada de UISP',
      noteBody,
      '',
      'Referencia: Vecino de la tienda',
      'Visitas: 3',
    ].join('\n');

    const importedNotes = (batchId: string) =>
      sql<{
        subscriber_id: string;
        body_encrypted: string;
        created_by: string;
        external_id: string;
        import_batch_id: string;
      }>(
        `SELECT subscriber_id::text, body_encrypted, created_by::text, external_id,
                import_batch_id::text
           FROM subscriber_note WHERE import_batch_id = $1`,
        [batchId],
      );
    const notesOf = (subscriberId: string) =>
      sql<{ body_encrypted: string; external_id: string | null; import_batch_id: string | null }>(
        `SELECT body_encrypted, external_id, import_batch_id::text
           FROM subscriber_note WHERE subscriber_id = $1 ORDER BY created_at, id`,
        [subscriberId],
      );
    const decrypt = (blob: string) => {
      const { activeKey, previousKey } = loadPiiAesGcmKeyPair(config);
      return decryptAes256Gcm(blob, activeKey, previousKey);
    };
    /** Nota escrita «en iWana»: sin lote ni `external_id`. */
    const insertManualNote = async (subscriberId: string, body: string) => {
      const { activeKey } = loadPiiAesGcmKeyPair(config);
      const [row] = await sql<{ body_encrypted: string }>(
        `INSERT INTO subscriber_note (subscriber_id, body_encrypted, created_by)
         VALUES ($1, $2, $3) RETURNING body_encrypted`,
        [subscriberId, encryptAes256Gcm(body, activeKey), actorId],
      );
      return row!.body_encrypted;
    };
    /** Limpieza de prueba: las notas escritas a mano solo se borran por la vía de la supresión. */
    const purgeNotes = async (subscriberId: string) => {
      await runInTenantSchema(ds, schemaName, async (qr) => {
        await qr.startTransaction();
        try {
          await qr.query(`SELECT set_config('iwana.titular_erasure', 'on', true)`);
          await qr.query(`DELETE FROM subscriber_note WHERE subscriber_id = $1`, [subscriberId]);
          await qr.commitTransaction();
        } catch (error) {
          await qr.rollbackTransaction();
          throw error;
        }
      });
    };
    const subscriberOf = async (batchId: string) =>
      (
        await sql<{ id: string; party_id: string }>(
          `SELECT id::text, party_id::text FROM subscribers WHERE import_batch_id = $1`,
          [batchId],
        )
      )[0]!;

    it('CA-C1: la nota y los atributos entran como una nota interna cifrada del lote', async () => {
      const clientId = run * 10 + 40;
      const batchId = await simulatedBatch([clientId], [], { note: noteBody, extraAttributes });
      await expect(promoteNow(batchId)).resolves.toBe('CONCILIADO');
      const subscriber = await subscriberOf(batchId);

      const rows = await importedNotes(batchId);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        subscriber_id: subscriber.id,
        external_id: `uisp:client_note:${clientId}`,
        import_batch_id: batchId,
        created_by: actorId,
      });
      expect(rows[0]!.body_encrypted).not.toContain('Importada');
      expect(decrypt(rows[0]!.body_encrypted)).toBe(importedBody);
      // Documento y estrato no se copian a la nota.
      expect(decrypt(rows[0]!.body_encrypted)).not.toMatch(
        new RegExp(`${documentFor(40)}|Estrato|Cédula`, 'u'),
      );
      expect((await notesOf(subscriber.id)).map((note) => note.external_id)).toEqual([
        `uisp:client_note:${clientId}`,
      ]);
    });

    it('CA-C1: sin nota ni atributos extra no se escribe nota; solo atributos también la crea', async () => {
      const plain = await simulatedBatch([run * 10 + 41]);
      await promoteNow(plain);
      expect(await importedNotes(plain)).toHaveLength(0);

      const onlyAttribute = await simulatedBatch([run * 10 + 42], [], {
        extraAttributes: [{ key: 'referencia', name: 'Referencia', value: 'Solo atributo' }],
      });
      await promoteNow(onlyAttribute);
      const rows = await importedNotes(onlyAttribute);
      expect(rows).toHaveLength(1);
      expect(decrypt(rows[0]!.body_encrypted)).toBe('Importada de UISP\nReferencia: Solo atributo');
    });

    it('CA-C2: el aviso de facturación queda en metadata y ningún nombre de contacto nuevo se guarda', async () => {
      const clientId = run * 10 + 43;
      const billingEmail = `facturacion-${run}@example.invalid`;
      const billingName = `Persona Facturacion ${run}`;
      const alternateName = `Persona Alterna ${run}`;
      const batchId = await simulatedBatch([clientId], [], {
        extraContacts: [
          // Alterno: el primer secundario con teléfono (su nombre ya se guardaba antes de la ola).
          { phone: `313${run}`, name: alternateName, isBilling: false },
          // Secundario no alterno y con aviso de facturación: solo el correo viaja.
          { email: billingEmail, name: billingName, isBilling: true },
        ],
      });
      await expect(promoteNow(batchId)).resolves.toBe('CONCILIADO');
      const subscriber = await subscriberOf(batchId);
      const { activeKey, previousKey } = loadPiiAesGcmKeyPair(config);

      const contacts = await sql<{
        type: string;
        is_primary: boolean;
        value_encrypted: string;
        metadata: unknown;
      }>(
        `SELECT type, is_primary, value_encrypted, metadata
           FROM party_contact WHERE party_id = $1 ORDER BY is_primary DESC, type, created_at`,
        [subscriber.party_id],
      );
      const byValue = new Map(
        contacts.map((row) => [
          decryptAes256Gcm(row.value_encrypted, activeKey, previousKey),
          row.metadata,
        ]),
      );
      // Principal (correo y teléfono) con isBilling y el correo secundario con la bandera.
      expect(byValue.get('titular@example.invalid')).toEqual({ avisosFacturacion: true });
      expect(byValue.get('3000000000')).toEqual({ avisosFacturacion: true });
      expect(byValue.get(billingEmail)).toEqual({ avisosFacturacion: true });
      // El teléfono del alterno no lleva bandera.
      expect(byValue.get(`313${run}`) ?? null).toBeNull();
      // metadata no guarda nada más que la bandera.
      for (const row of contacts) {
        expect(JSON.stringify(row.metadata ?? {})).not.toMatch(/Persona|example\.invalid|3000/u);
      }

      // `party_contact` no tiene columna de nombre y el nombre no alterno no está en ninguna fila.
      const columns = await sql<{ column_name: string }>(
        `SELECT column_name FROM information_schema.columns
          WHERE table_schema = $1 AND table_name = 'party_contact'`,
        [schemaName],
      );
      expect(columns.map((column) => column.column_name).filter((n) => /name/iu.test(n))).toEqual(
        [],
      );
      const partyContactDump = await sql<{ dump: string }>(
        `SELECT row_to_json(c)::text AS dump FROM party_contact c WHERE party_id = $1`,
        [subscriber.party_id],
      );
      const [subscriberDump] = await sql<{ dump: string; alt: string | null }>(
        `SELECT row_to_json(s)::text AS dump, alt_contact_name AS alt
           FROM subscribers s WHERE id = $1`,
        [subscriber.id],
      );
      expect(partyContactDump.map((row) => row.dump).join('\n')).not.toContain(billingName);
      expect(subscriberDump!.dump).not.toContain(billingName);
      expect(subscriberDump!.alt).toBe(alternateName);
    });

    it('CA-C2: sin isBilling en el principal no se escribe metadata', async () => {
      const batchId = await simulatedBatch([run * 10 + 44], [], { primaryIsBilling: false });
      await promoteNow(batchId);
      const subscriber = await subscriberOf(batchId);
      const contacts = await sql<{ metadata: unknown }>(
        `SELECT metadata FROM party_contact WHERE party_id = $1`,
        [subscriber.party_id],
      );
      expect(contacts.length).toBeGreaterThan(0);
      for (const row of contacts) expect(row.metadata ?? null).toBeNull();
    });

    it('CA-C3: promover otra vez el mismo cliente no crea otra nota', async () => {
      const clientId = run * 10 + 45;
      const first = await simulatedBatch([clientId], [], { note: noteBody, extraAttributes });
      await promoteNow(first);
      const subscriber = await subscriberOf(first);
      expect(await notesOf(subscriber.id)).toHaveLength(1);

      // Reintento del job sobre el mismo lote.
      await sql(
        `UPDATE migration_batches
            SET status = 'CARGADO', promotion = jsonb_set(promotion, '{procesamiento}', '"FALLIDO"'::jsonb),
                reconciled_at = NULL
          WHERE id = $1`,
        [first],
      );
      await expect(promoteNow(first)).resolves.toBe('CONCILIADO');
      expect(await notesOf(subscriber.id)).toHaveLength(1);

      // Segundo lote con el mismo cliente: el titular ya existe por external_id.
      const second = await simulatedBatch([clientId], [], { note: noteBody, extraAttributes });
      await expect(promoteNow(second)).resolves.toBe('CONCILIADO');
      expect(await importedNotes(second)).toHaveLength(0);
      const total = await sql<{ total: number }>(
        `SELECT COUNT(*)::int AS total FROM subscriber_note WHERE external_id = $1`,
        [`uisp:client_note:${clientId}`],
      );
      expect(total[0]!.total).toBe(1);
      await expect(reversion.revert(scope(), second, actorId)).resolves.toBeDefined();
      expect(await notesOf(subscriber.id)).toHaveLength(1);
    });

    it('CA-C4: revertir el lote borra la nota importada', async () => {
      const batchId = await simulatedBatch([run * 10 + 46], [], { note: noteBody });
      await promoteNow(batchId);
      const subscriber = await subscriberOf(batchId);
      expect(await notesOf(subscriber.id)).toHaveLength(1);
      await expect(reversion.revert(scope(), batchId, actorId)).resolves.toMatchObject({
        status: 'REVERTIDO',
      });
      expect(await notesOf(subscriber.id)).toHaveLength(0);
      expect(await importedNotes(batchId)).toHaveLength(0);
      await expect(
        sql(`SELECT 1 FROM subscribers WHERE id = $1`, [subscriber.id]),
      ).resolves.toHaveLength(0);
    });

    it('CA-C4: fuera de la reversión el DELETE sigue fallando y una nota posterior bloquea', async () => {
      const batchId = await simulatedBatch([run * 10 + 47], [], { note: noteBody });
      await promoteNow(batchId);
      const subscriber = await subscriberOf(batchId);
      const appendOnly = {
        driverError: expect.objectContaining({ hint: 'SUBSCRIBER_NOTE_APPEND_ONLY' }),
      };

      // Nota escrita «a mano» sobre el titular del lote: el DELETE directo sin GUC falla.
      await insertManualNote(subscriber.id, 'Nota escrita en iWana después de importar');
      await expect(
        sql(`DELETE FROM subscriber_note WHERE subscriber_id = $1 AND import_batch_id IS NULL`, [
          subscriber.id,
        ]),
      ).rejects.toMatchObject(appendOnly);
      // Tampoco la importada se puede borrar sin el GUC de la reversión.
      await expect(
        sql(`DELETE FROM subscriber_note WHERE import_batch_id = $1`, [batchId]),
      ).rejects.toMatchObject(appendOnly);
      await expect(
        sql(`UPDATE subscriber_note SET body_encrypted = 'x' WHERE import_batch_id = $1`, [
          batchId,
        ]),
      ).rejects.toMatchObject(appendOnly);
      expect(await notesOf(subscriber.id)).toHaveLength(2);

      // La nota posterior es la única que bloquea: la importada del propio lote no cuenta.
      await expect(reversion.revert(scope(), batchId, actorId)).rejects.toMatchObject({
        response: {
          code: 'MIGRATION_REVERT_BLOCKED',
          details: { blockers: [{ motivo: 'SOPORTE_POSTERIOR', cantidad: 1 }] },
        },
      });
      expect(await notesOf(subscriber.id)).toHaveLength(2);
      expect((await countsFor(batchId)).subscribers).toBe(1);

      // Retirada la nota posterior (vía de supresión) la reversión procede.
      await runInTenantSchema(ds, schemaName, async (qr) => {
        await qr.startTransaction();
        try {
          await qr.query(`SELECT set_config('iwana.titular_erasure', 'on', true)`);
          await qr.query(
            `DELETE FROM subscriber_note WHERE subscriber_id = $1 AND import_batch_id IS NULL`,
            [subscriber.id],
          );
          await qr.commitTransaction();
        } catch (error) {
          await qr.rollbackTransaction();
          throw error;
        }
      });
      await expect(reversion.revert(scope(), batchId, actorId)).resolves.toMatchObject({
        status: 'REVERTIDO',
      });
      expect(await notesOf(subscriber.id)).toHaveLength(0);
    });

    it('CA-C5: suprimir el titular reemplaza el cuerpo de la nota importada por el marcador', async () => {
      const batchId = await simulatedBatch([run * 10 + 48], [], { note: noteBody });
      await promoteNow(batchId);
      const subscriber = await subscriberOf(batchId);
      const [before] = await importedNotes(batchId);
      expect(decrypt(before!.body_encrypted)).toBe('Importada de UISP\n' + noteBody);

      const { activeKey, previousKey } = loadPiiAesGcmKeyPair(config);
      const participant = new CrmTitularErasureParticipant(config, storage as never);
      const erasureScope = {
        partyId: null,
        subscriberIds: [subscriber.id],
        expedienteIds: [],
        userIds: [],
        cryptoKeys: {
          hashKey: resolvePiiHashKey(config),
          activeEncryptionKey: activeKey,
          previousEncryptionKey: previousKey ?? null,
        },
        requestId: randomUUID(),
      };
      // La supresión es irreversible (titular anonimizado, filas de solo lectura): se aplica
      // dentro de una transacción que se revierte, para no dejar un titular inservible en la
      // base compartida; el cuerpo se lee antes del ROLLBACK.
      const { applied, after } = await TenantContext.run(
        { tenantId, schemaName, tenantSlug: tenantSlug! },
        () =>
          runInTenantSchema(ds, schemaName, async (qr) => {
            await qr.startTransaction();
            try {
              await qr.query(`SELECT set_config('iwana.titular_erasure', 'on', true)`);
              const result = await participant.apply(erasureScope, qr, 'apply');
              const rows = (await qr.query(
                `SELECT body_encrypted, external_id, import_batch_id::text
                   FROM subscriber_note WHERE import_batch_id = $1`,
                [batchId],
              )) as Array<{
                body_encrypted: string;
                external_id: string;
                import_batch_id: string;
              }>;
              return { applied: result, after: rows[0]! };
            } finally {
              await qr.rollbackTransaction();
            }
          }),
      );
      expect(applied.find((row) => row.table === 'subscriber_note')).toMatchObject({
        changed: 1,
        residual: 0,
      });
      expect(after.body_encrypted).not.toBe(before!.body_encrypted);
      expect(decrypt(after.body_encrypted)).toBe('ANONIMIZADO');
      // La fila conserva su identidad de importación.
      expect(after).toMatchObject({
        external_id: before!.external_id,
        import_batch_id: batchId,
      });
      // Tras el ROLLBACK la nota sigue intacta y el lote se puede revertir.
      expect(decrypt((await importedNotes(batchId))[0]!.body_encrypted)).toContain('Importada');
    });

    it('CA-C6: un titular complementado recibe la nota y conserva las suyas; revertir borra solo la importada', async () => {
      const clientId = run * 10 + 49;
      const document = documentFor(49);
      const ownPhone = `314${run}`;
      const { activeKey } = loadPiiAesGcmKeyPair(config);
      const hashKey = resolvePiiHashKey(config);
      const party = new PartyWriteAdapter(config, new PrivacyMarksAdapter(ds));
      const subscriberId = randomUUID();
      const partyId = await runInTenantSchema(ds, schemaName, async (qr) => {
        const ensured = await party.ensurePartyWithRole(
          {
            partyType: 'NATURAL' as never,
            documentType: 'CC' as never,
            documentNumber: document,
            displayName: 'Titular Propio',
          },
          'CUSTOMER' as never,
          { manager: qr.manager, actorUserId: actorId },
        );
        await qr.query(
          `INSERT INTO subscribers (
             id, tenant_id, party_id, person_type, customer_segment, document_type,
             document_number_encrypted, document_number_hmac, first_name, last_name, stratum,
             phone_encrypted, phone_hmac, vat_treatment, address, status, created_by)
           VALUES ($1, $2, $3, 'NATURAL', 'RESIDENTIAL', 'CC', $4, $5, 'Titular', 'Propio', 3,
             $6, $7, 'EXCLUDED', 'Sin dirección registrada', 'PROSPECT', $8)`,
          [
            subscriberId,
            tenantId,
            ensured.partyId,
            encryptAes256Gcm(document, activeKey),
            crypto.documentHmac(document),
            encryptAes256Gcm(ownPhone, activeKey),
            hmacPii(ownPhone, hashKey),
            actorId,
          ],
        );
        return ensured.partyId;
      });
      await sql(
        `INSERT INTO migration_mappings
           (tenant_id, source_system, kind, external_value, action, target_ref, created_by)
         VALUES ($1, 'UISP', 'TITULAR', $2, 'EQUIVALE', $3, $4)`,
        [tenantId, String(clientId), subscriberId, actorId],
      );
      const ownBody = await insertManualNote(subscriberId, 'Nota propia escrita en iWana');

      try {
        const batchId = await simulatedBatch([clientId], [], { note: noteBody, extraAttributes });
        await expect(promoteNow(batchId)).resolves.toBe('CONCILIADO');
        expect((await countsFor(batchId)).subscribers).toBe(0);

        const notes = await notesOf(subscriberId);
        expect(notes).toHaveLength(2);
        // La previa queda intacta: mismo cuerpo cifrado, sin lote ni external_id.
        expect(notes[0]).toEqual({
          body_encrypted: ownBody,
          external_id: null,
          import_batch_id: null,
        });
        expect(notes[1]).toMatchObject({
          external_id: `uisp:client_note:${clientId}`,
          import_batch_id: batchId,
        });
        expect(decrypt(notes[1]!.body_encrypted)).toBe(importedBody);

        // Reimportar el mismo ZIP no duplica la nota importada ni toca la previa.
        const again = await simulatedBatch([clientId], [], { note: noteBody, extraAttributes });
        await expect(promoteNow(again)).resolves.toBe('CONCILIADO');
        expect(await notesOf(subscriberId)).toHaveLength(2);
        await expect(reversion.revert(scope(), again, actorId)).resolves.toBeDefined();
        expect(await notesOf(subscriberId)).toHaveLength(2);

        // Revertir el lote que complementó borra solo la importada.
        await expect(reversion.revert(scope(), batchId, actorId)).resolves.toMatchObject({
          status: 'REVERTIDO',
        });
        const after = await notesOf(subscriberId);
        expect(after).toEqual([
          { body_encrypted: ownBody, external_id: null, import_batch_id: null },
        ]);
      } finally {
        await purgeNotes(subscriberId);
        await sql(`DELETE FROM subscribers WHERE id = $1`, [subscriberId]);
        await runInTenantSchema(ds, schemaName, (qr) =>
          party.removeOrphanImportedParties([partyId], 'CUSTOMER' as never, {
            manager: qr.manager,
          }),
        );
      }
    });
  });
});
