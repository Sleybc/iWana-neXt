import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test, TestingModule } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { AuditLog, dataSourceOptions, runInTenantSchema, TenantContext } from '@iwana/db';
import {
  ConsentStatus,
  ConsentType,
  ExpedienteStatus,
  NetworkType,
  SubscriberStatus,
  VatConcept,
  VatResponsibility,
} from '@iwana/shared';
import { encryptAes256Gcm, parseEncryptionKeyHex } from '../../../../common/crypto/aes-gcm.util';
import { AuditService } from '../../../audit/audit.service';
import { PlatformAuditService } from '../../../audit/platform-audit.service';
import { DataAuthorizationEntity } from '../../../privacy/entities/data-authorization.entity';
import { LegalTextEntity } from '../../../privacy/entities/legal-text.entity';
import { PartyPrivacyMarkEntity } from '../../../privacy/entities/party-privacy-mark.entity';
import { PrivacyAuthorizationAdapter } from '../../../privacy/authorizations/privacy-authorization.adapter';
import { LegalTextsService } from '../../../privacy/legal-texts/legal-texts.service';
import { PrivacyMarksAdapter } from '../../../privacy/marks/privacy-marks.adapter';
import { Party } from '../../../parties/entities/party.entity';
import { PartyContact } from '../../../parties/entities/party-contact.entity';
import { PartyRole } from '../../../parties/entities/party-role.entity';
import { PartyWriteAdapter } from '../../../parties/adapters/party-write.adapter';
import { PartyReadAdapter } from '../../../parties/adapters/party-read.adapter';
import { CommercialCatalogReadAdapter } from '../../../commercial/ports/commercial-catalog-read.adapter';
import { CatalogItem } from '../../../commercial/entities/catalog-item.entity';
import { WfmInstallationVisitReadModule } from '../../../wfm/wfm-installation-visit-read.module';
import { WfmInstallationVisitReadPort } from '../../../wfm/ports/wfm-installation-visit-read.port';
import { ContractAutoCreationPort } from '../../ports/contract-auto-creation.port';
import { ContractAutoCreationService } from '../../contracts/contract-auto-creation.service';
import { ContractsService } from '../../contracts/contracts.service';
import { Contract } from '../../contracts/entities/contract.entity';
import { SalesAttribution } from '../../attributions/entities/sales-attribution.entity';
import { Subscriber } from '../../subscribers/entities/subscriber.entity';
import { SubscriberCancellationListener } from '../../subscribers/listeners/subscriber-cancellation.listener';
import { SubscriberCreationService } from '../../subscribers/subscriber-creation.service';
import { SubscriberFiscalCompletenessService } from '../../subscribers/subscriber-fiscal-completeness.service';
import { SubscriberStatusTransitionService } from '../../subscribers/subscriber-status-transition.service';
import { SubscribersService } from '../../subscribers/subscribers.service';
import { VatTreatmentService } from '../../subscribers/vat-treatment.service';
import { ExpedienteRecord } from '../entities/expediente-record.entity';
import { ContactAttempt } from '../entities/contact-attempt.entity';
import { ConsentRecord } from '../entities/consent-record-v2.entity';
import { CoverageCheck } from '../entities/coverage-check.entity';
import { StatusChange } from '../entities/status-change.entity';
import { CrmConversionFailure } from '../entities/crm-conversion-failure.entity';
import { ExpedienteService } from '../expediente.service';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../../packages/database/test/ephemeral-schema';

const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const schemaName = ephemeralSchemaName('tenant_mod05_descarte_');
const tenantId = randomUUID();
const tenantSlug = `mod05-descarte-${randomUUID().slice(0, 8)}`;
const actorId = '00000000-0000-4000-8000-0000000000d1';
// Quien descarta no es quien creó la oportunidad: la anulación queda a su nombre.
const discarderId = '00000000-0000-4000-8000-0000000000d2';
const planId = '7d3f6b1e-2c4a-4e8b-9f10-5a6b7c8d9e05';
const encryptionKeyHex = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const hashKeyHex = 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789';
const encryptionKey = parseEncryptionKeyHex(encryptionKeyHex);
const testConfig = {
  getOrThrow: (key: string) => {
    if (key === 'MFA_ENCRYPTION_KEY') return encryptionKeyHex;
    if (key === 'PII_HASH_KEY') return hashKeyHex;
    throw new Error('Configuración de prueba no reconocida.');
  },
  get: () => undefined,
} as unknown as ConfigService;

/**
 * Spec MOD05 cierre de oportunidad, R6 y CA8: descarte con visita vigente y anulación del contrato
 * en borrador. El puerto de visitas se resuelve de su módulo real (WFM → MOD11), así que el cableado
 * de inyección también queda probado; solo se simulan el catálogo comercial y el correo.
 */
describeWithDb('Descarte de la oportunidad — PostgreSQL real', () => {
  let moduleRef: TestingModule | undefined;
  let dataSource: DataSource;
  let tenantDataSource: DataSource | undefined;
  let subscribersService: SubscribersService;
  let expedienteService: ExpedienteService;
  let autoCreation: ContractAutoCreationService;

  const inTenant = <T>(fn: () => Promise<T>) =>
    TenantContext.run({ tenantId, schemaName, tenantSlug }, fn);
  const query = <T>(sql: string, params: unknown[] = []) =>
    runInTenantSchema(dataSource, schemaName, (qr) => qr.query(sql, params)) as Promise<T>;
  const transition = (id: string, targetStatus: ExpedienteStatus, actor = actorId) =>
    inTenant(() =>
      expedienteService.transitionStatus(id, { targetStatus, reason: 'Motivo sintético' }, actor),
    );
  const discard = (id: string) => transition(id, ExpedienteStatus.DESCARTADO, discarderId);

  /** Oportunidad en «Instalación agendada» con prospecto y contrato automático en borrador. */
  async function arrange(): Promise<{ expedienteId: string; subscriberId: string }> {
    const expediente = Object.assign(new ExpedienteRecord(), {
      id: randomUUID(),
      tenantId,
      status: ExpedienteStatus.EN_COTIZACION,
      previousStatus: null,
      statusChangedAt: new Date(),
      fullName: 'Persona sintética descarte',
      firstName: 'Persona',
      lastName: 'Sintética descarte',
      documentType: 'CC',
      personType: 'PERSONA_NATURAL',
      stratum: 2,
      documentNumberEncrypted: encryptAes256Gcm(
        `79${randomUUID().replace(/\D/g, '').slice(0, 6).padEnd(6, '0')}`,
        encryptionKey,
      ),
      address: 'Dirección sintética de integración',
      municipality: 'Municipio sintético',
      interestedPlanId: planId,
      source: 'DESCARTE_INTEGRATION',
      createdBy: actorId,
    });
    await runInTenantSchema(dataSource, schemaName, async (qr) => {
      await qr.manager.save(ExpedienteRecord, expediente);
      await qr.manager.save(
        ConsentRecord,
        Object.assign(new ConsentRecord(), {
          tenantId,
          expedienteId: expediente.id,
          legacyProspectId: expediente.id,
          consentType: ConsentType.TRATAMIENTO_DATOS,
          status: ConsentStatus.ACEPTADO,
          legacyAccepted: true,
          channel: 'WEB',
          obtainedAt: new Date('2026-12-01T12:00:00.000Z'),
          ipAddress: '127.0.0.1',
          legalTextVersion: 'privacy-v1',
          evidenceRef: null,
          revokedAt: null,
          revokedReason: null,
          revokedBy: null,
        }),
      );
    });
    await transition(expediente.id, ExpedienteStatus.LISTO_PARA_INSTALACION);
    const [subscriber] = await query<Array<{ id: string }>>(
      'SELECT id::text AS id FROM subscribers WHERE expediente_id = $1',
      [expediente.id],
    );
    // Con los datos fiscales completos se reintenta y se crea el contrato automático.
    await inTenant(() =>
      subscribersService.update(
        subscriber!.id,
        { vatResponsibility: VatResponsibility.NO_RESPONSABLE },
        actorId,
      ),
    );
    await transition(expediente.id, ExpedienteStatus.INSTALACION_AGENDADA);
    const created = await contractsOf(expediente.id);
    expect(created).toEqual([{ status: 'DRAFT', deleted: false, id: expect.any(String) }]);
    return { expedienteId: expediente.id, subscriberId: subscriber!.id };
  }

  const insertEvent = (expedienteId: string, status: string, type = 'INSTALLATION') =>
    query(
      `INSERT INTO schedule_events
         (tenant_id, type, status, title, scheduled_start_at, scheduled_end_at, assigned_user_id,
          expediente_id, created_by)
       VALUES ($1, $2, $3, 'Visita sintética', now(), now() + interval '2 hours', $4, $5, $4)`,
      [tenantId, type, status, actorId, expedienteId],
    );
  /** OT despachada sin cita (ADR-091 D5). */
  const insertOrder = (expedienteId: string, status: string) =>
    query(
      `INSERT INTO execution_orders
         (tenant_id, execution_order_number, origin_context, origin_ref_id, customer_display_label,
          work_type, work_summary, status)
       VALUES ($1, $2, 'CRM', $3, 'Cliente sintético', 'INSTALLATION', 'Orden sintética', $4)`,
      [tenantId, `OTE-${randomUUID().slice(0, 12)}`, expedienteId, status],
    );
  const contractsOf = (expedienteId: string) =>
    query<Array<{ id: string; status: string; deleted: boolean }>>(
      `SELECT c.id::text AS id, c.status::text AS status, c.deleted_at IS NOT NULL AS deleted
         FROM contracts c JOIN subscribers s ON s.id = c.subscriber_id
        WHERE s.expediente_id = $1 ORDER BY c.created_at`,
      [expedienteId],
    );

  async function state(expedienteId: string) {
    const [row] = await query<Array<{ expediente: string; subscriber: string }>>(
      `SELECT e.status::text AS expediente, s.status::text AS subscriber
         FROM expediente_records e JOIN subscribers s ON s.expediente_id = e.id WHERE e.id = $1`,
      [expedienteId],
    );
    const [discards] = await query<Array<{ total: number }>>(
      `SELECT count(*)::int AS total FROM status_changes
        WHERE expediente_id = $1 AND to_status = 'DESCARTADO'`,
      [expedienteId],
    );
    const failures = await query<unknown[]>(
      `SELECT error_code FROM crm_conversion_failures
        WHERE expediente_id = $1 AND resolved_at IS NULL
          AND event_name = 'crm.expediente.discarded'`,
      [expedienteId],
    );
    return {
      ...row,
      contracts: await contractsOf(expedienteId),
      discards: discards!.total,
      failures: failures.length,
    };
  }

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [
        TypeOrmModule.forRoot({
          ...dataSourceOptions,
          autoLoadEntities: true,
          entities: [
            AuditLog,
            Party,
            PartyContact,
            PartyRole,
            Subscriber,
            ExpedienteRecord,
            ContactAttempt,
            ConsentRecord,
            CoverageCheck,
            StatusChange,
            SalesAttribution,
            CrmConversionFailure,
            Contract,
            CatalogItem,
            DataAuthorizationEntity,
            LegalTextEntity,
            PartyPrivacyMarkEntity,
          ],
          migrations: [],
          logging: false,
          extra: { ...dataSourceOptions.extra, max: 8, min: 1 },
        }),
        WfmInstallationVisitReadModule,
      ],
    }).compile();
    dataSource = moduleRef.get(DataSource);
    await dataSource.query(`CREATE SCHEMA "${schemaName}"`);
    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, $2, $3, $4, 'ACTIVE', $5)`,
      [
        tenantId,
        'MOD05 descarte integration',
        tenantSlug,
        schemaName,
        'integration@example.invalid',
      ],
    );
    tenantDataSource = createTenantDataSource(
      dataSource,
      schemaName,
      `mod05-descarte-${schemaName}`,
    );
    await tenantDataSource.initialize();
    await applyTenantMigrationsInOrder(tenantDataSource);
    await tenantDataSource.destroy();
    tenantDataSource = undefined;
    await dataSource.query(
      `INSERT INTO "${schemaName}".legal_texts (id, type, version, sha256, content, published_at)
       VALUES ('00000000-0000-4000-8000-000000000099', 'AUTORIZACION', 'privacy-v1', repeat('a', 64),
               'Texto legal sintético', now())`,
    );

    const auditService = new AuditService(dataSource, {
      log: jest.fn().mockResolvedValue(undefined),
    } as unknown as PlatformAuditService);
    const privacyAuthorization = new PrivacyAuthorizationAdapter(dataSource);
    const privacyMarks = new PrivacyMarksAdapter(dataSource);
    const fiscal = new SubscriberFiscalCompletenessService();
    subscribersService = new SubscribersService(
      dataSource,
      testConfig,
      new VatTreatmentService(),
      new SubscriberStatusTransitionService(dataSource, auditService, fiscal),
      auditService,
      new PartyWriteAdapter(testConfig),
      new CommercialCatalogReadAdapter(dataSource),
      privacyAuthorization,
      privacyAuthorization,
      new LegalTextsService(dataSource, auditService),
      privacyMarks,
      undefined,
      new PartyReadAdapter(dataSource, testConfig),
    );
    const contracts = new ContractsService(
      dataSource,
      {
        createSnapshot: jest.fn().mockResolvedValue({
          planId,
          name: 'Fibra sintética 300',
          downloadSpeed: 300,
          uploadSpeed: 150,
          technology: 'FTTH',
          monthlyPrice: 95000,
          installationFee: 60000,
          vatConcept: VatConcept.INTERNET_ACCESS,
          networkType: NetworkType.FIXED,
          snapshotAt: new Date('2026-12-01T00:00:00Z'),
        }),
        getItemVatTreatments: jest.fn().mockResolvedValue([]),
      } as never,
      {} as never,
      auditService,
      {} as never,
      testConfig,
      fiscal,
      {} as never,
      {
        hasActive: jest.fn().mockResolvedValue({
          active: true,
          authorizationId: null,
          legalTextVersion: null,
          legacyUnverified: false,
        }),
      } as never,
      privacyMarks,
    );
    autoCreation = new ContractAutoCreationService(
      dataSource,
      contracts,
      auditService,
      { sendMail: jest.fn() } as never,
      testConfig,
      { emailOf: jest.fn().mockResolvedValue(null) } as never,
    );
    // Lo que en la app resuelve `moduleRef.get(Puerto, { strict: false })`.
    const lateBound = {
      get: (token: unknown) =>
        token === ContractAutoCreationPort
          ? autoCreation
          : { retryPendingActivation: async () => 'NOTHING_PENDING' },
    } as never;
    Object.assign(subscribersService, { moduleRef: lateBound });

    const eventEmitter = new EventEmitter2();
    const creation = new SubscriberCreationService(
      dataSource,
      testConfig,
      subscribersService,
      eventEmitter,
      auditService,
      lateBound,
    );
    const cancellation = new SubscriberCancellationListener(subscribersService, lateBound);
    eventEmitter.on('crm.expediente.ready-for-installation', (event) =>
      creation.handleExpedienteReadyForInstallation(event),
    );
    eventEmitter.on('crm.expediente.discarded', (event) => cancellation.handle(event));
    expedienteService = new ExpedienteService(
      dataSource,
      testConfig,
      auditService,
      { calculate: jest.fn().mockResolvedValue({ overall: 100 }) } as never,
      { findById: jest.fn().mockResolvedValue({ name: 'Actor descarte' }) } as never,
      eventEmitter,
      subscribersService,
      new LegalTextsService(dataSource, auditService),
      undefined,
      undefined,
      moduleRef.get(WfmInstallationVisitReadPort, { strict: false }),
    );
  }, 180_000);

  afterAll(async () => {
    if (tenantDataSource?.isInitialized) await tenantDataSource.destroy();
    if (dataSource?.isInitialized) {
      await dataSource.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
      await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenantId]);
    }
    await moduleRef?.close();
  });

  async function expectVisitActiveAndUntouched(expedienteId: string): Promise<void> {
    const before = await state(expedienteId);
    const rejection = await discard(expedienteId).catch((error: unknown) => error);
    expect(rejection).toBeInstanceOf(ConflictException);
    expect((rejection as ConflictException).getResponse()).toMatchObject({
      code: 'EXPEDIENTE_DISCARD_VISIT_ACTIVE',
    });
    expect(before).toMatchObject({
      expediente: ExpedienteStatus.INSTALACION_AGENDADA,
      subscriber: SubscriberStatus.PROSPECT,
      contracts: [{ status: 'DRAFT', deleted: false }],
      discards: 0,
    });
    expect(await state(expedienteId)).toEqual(before);
  }

  it.each(['SCHEDULED', 'RESCHEDULED', 'EN_ROUTE', 'IN_PROGRESS'])(
    'CA8: con una cita en %s responde 409 y nada cambia',
    async (status) => {
      const { expedienteId } = await arrange();
      await insertEvent(expedienteId, status);
      await expectVisitActiveAndUntouched(expedienteId);
    },
    60_000,
  );

  it('CA8: con una OT de instalación abierta sin cita responde 409; anulada la OT, descarta', async () => {
    const { expedienteId } = await arrange();
    await insertOrder(expedienteId, 'CREATED');
    await expectVisitActiveAndUntouched(expedienteId);

    await query(
      `UPDATE execution_orders SET status = 'CANCELLED', is_annulled = true WHERE origin_ref_id = $1`,
      [expedienteId],
    );
    await discard(expedienteId);
    expect(await state(expedienteId)).toMatchObject({ expediente: ExpedienteStatus.DESCARTADO });
  }, 60_000);

  it('CA8: con la cita cancelada descarta, cancela al prospecto y anula el borrador a nombre de quien descarta', async () => {
    const { expedienteId } = await arrange();
    await insertEvent(expedienteId, 'CANCELLED');
    await insertOrder(expedienteId, 'CANCELLED');
    // Ni un borrador de agenda ni una cita vencida, borrada o de otro trabajo son visita vigente.
    await insertEvent(expedienteId, 'DRAFT');
    await insertEvent(expedienteId, 'EXPIRED');
    await insertEvent(expedienteId, 'SCHEDULED', 'SUPPORT');
    await insertEvent(expedienteId, 'SCHEDULED');
    await query(
      `UPDATE schedule_events SET deleted_at = now()
        WHERE expediente_id = $1 AND status = 'SCHEDULED' AND type = 'INSTALLATION'`,
      [expedienteId],
    );

    await discard(expedienteId);

    const after = await state(expedienteId);
    expect(after).toMatchObject({
      expediente: ExpedienteStatus.DESCARTADO,
      subscriber: SubscriberStatus.CANCELLED,
      contracts: [{ status: 'DRAFT', deleted: true }],
      discards: 1,
      failures: 0,
    });
    expect(
      await query(
        `SELECT user_id::text AS user_id FROM audit_logs
          WHERE entity_type = 'Contract' AND entity_id = $1 AND action::text = 'DELETE'`,
        [after.contracts[0]!.id],
      ),
    ).toEqual([{ user_id: discarderId }]);
  }, 60_000);

  it('un contrato creado a mano para el prospecto también se anula, aunque no guarde la oportunidad', async () => {
    const { expedienteId, subscriberId } = await arrange();
    await query('UPDATE contracts SET source_expediente_id = NULL WHERE subscriber_id = $1', [
      subscriberId,
    ]);
    await discard(expedienteId);
    expect((await state(expedienteId)).contracts).toMatchObject([{ deleted: true }]);
  }, 60_000);

  it('un contrato activo no se toca y no rompe el descarte', async () => {
    const { expedienteId, subscriberId } = await arrange();
    await query(`UPDATE contracts SET status = 'ACTIVE' WHERE subscriber_id = $1`, [subscriberId]);

    await discard(expedienteId);

    expect(await state(expedienteId)).toMatchObject({
      expediente: ExpedienteStatus.DESCARTADO,
      contracts: [{ status: 'ACTIVE', deleted: false }],
      failures: 0,
    });
  }, 60_000);

  it('B1: el borrador automático de un suscriptor que ya está activo no se toca', async () => {
    const { expedienteId, subscriberId } = await arrange();
    await query(`UPDATE subscribers SET status = 'ACTIVE' WHERE id = $1`, [subscriberId]);
    const before = await state(expedienteId);

    await discard(expedienteId);

    expect(await state(expedienteId)).toEqual({
      ...before,
      expediente: ExpedienteStatus.DESCARTADO,
      subscriber: SubscriberStatus.ACTIVE,
      discards: 1,
      failures: 0,
    });
    expect(before.contracts).toMatchObject([{ status: 'DRAFT', deleted: false }]);
  }, 60_000);

  it('si la anulación falla, deja el fallo registrado sin cancelar al prospecto y el reintento completa ambos', async () => {
    const { expedienteId } = await arrange();
    const remove = jest
      .spyOn(autoCreation, 'removeDraftForExpediente')
      .mockRejectedValueOnce(new Error('fallo transitorio sintético'));

    await discard(expedienteId);
    expect(await state(expedienteId)).toMatchObject({
      expediente: ExpedienteStatus.DESCARTADO,
      subscriber: SubscriberStatus.PROSPECT,
      contracts: [{ status: 'DRAFT', deleted: false }],
      failures: 1,
    });

    await expect(
      inTenant(() => expedienteService.retryConversionEvent(expedienteId, discarderId)),
    ).resolves.toMatchObject({ retried: true, resolved: true });
    expect(await state(expedienteId)).toMatchObject({
      subscriber: SubscriberStatus.CANCELLED,
      contracts: [{ deleted: true }],
      failures: 0,
    });
    remove.mockRestore();
  }, 60_000);

  const discardAudits = (contractId: string) =>
    query<Array<{ user_id: string }>>(
      `SELECT user_id::text AS user_id FROM audit_logs
        WHERE entity_type = 'Contract' AND entity_id = $1 AND action::text = 'DELETE'`,
      [contractId],
    );

  it('CA8: una visita de otro tenant o de otra oportunidad no bloquea el descarte', async () => {
    const { expedienteId } = await arrange();
    const otherTenant = randomUUID();
    await query(
      `INSERT INTO schedule_events
         (tenant_id, type, status, title, scheduled_start_at, scheduled_end_at, assigned_user_id,
          expediente_id, created_by)
       VALUES ($1, 'INSTALLATION', 'SCHEDULED', 'Visita de otro tenant', now(),
               now() + interval '2 hours', $2, $3, $2)`,
      [otherTenant, actorId, expedienteId],
    );
    await query(
      `INSERT INTO execution_orders
         (tenant_id, execution_order_number, origin_context, origin_ref_id, customer_display_label,
          work_type, work_summary, status)
       VALUES ($1, $2, 'CRM', $3, 'Cliente sintético', 'INSTALLATION', 'Orden de otro tenant',
               'CREATED')`,
      [otherTenant, `OTE-${randomUUID().slice(0, 12)}`, expedienteId],
    );
    await insertEvent(randomUUID(), 'SCHEDULED');
    await insertOrder(randomUUID(), 'CREATED');

    await discard(expedienteId);

    expect(await state(expedienteId)).toMatchObject({ expediente: ExpedienteStatus.DESCARTADO });
  }, 60_000);

  it('CA8: la OT de instalación abierta bloquea aunque su origen guarde el uuid en mayúsculas y con espacios', async () => {
    const { expedienteId } = await arrange();
    await insertOrder(` ${expedienteId.toUpperCase()} `, 'ASSIGNED');
    await expectVisitActiveAndUntouched(expedienteId);
  }, 60_000);

  it('CA8: también se rechaza el descarte desde «Listo para instalación» con una OT abierta', async () => {
    const { expedienteId } = await arrange();
    await transition(expedienteId, ExpedienteStatus.LISTO_PARA_INSTALACION);
    await insertOrder(expedienteId, 'IN_PROGRESS');

    await expect(discard(expedienteId)).rejects.toMatchObject({
      response: { code: 'EXPEDIENTE_DISCARD_VISIT_ACTIVE' },
    });
    expect(await state(expedienteId)).toMatchObject({
      expediente: ExpedienteStatus.LISTO_PARA_INSTALACION,
      subscriber: SubscriberStatus.PROSPECT,
      contracts: [{ status: 'DRAFT', deleted: false }],
      discards: 0,
    });
  }, 60_000);

  it('descartar dos veces no repite el descarte, el fallo ni la anulación del contrato', async () => {
    const { expedienteId } = await arrange();
    await discard(expedienteId);
    const first = await state(expedienteId);

    await expect(discard(expedienteId)).resolves.toMatchObject({
      status: ExpedienteStatus.DESCARTADO,
    });

    const second = await state(expedienteId);
    expect(second).toEqual(first);
    expect(second).toMatchObject({ discards: 1, failures: 0, contracts: [{ deleted: true }] });
    expect(await discardAudits(second.contracts[0]!.id)).toEqual([{ user_id: discarderId }]);
  }, 60_000);

  it('anular el borrador dos veces es idempotente: un solo registro de auditoría', async () => {
    const { expedienteId } = await arrange();
    await discard(expedienteId);
    const [contract] = (await state(expedienteId)).contracts;

    await inTenant(() => autoCreation.removeDraftForExpediente(expedienteId, actorId));
    await inTenant(() => autoCreation.removeDraftForExpediente(expedienteId, actorId));

    expect(await discardAudits(contract!.id)).toEqual([{ user_id: discarderId }]);
    expect((await state(expedienteId)).contracts).toEqual([contract]);
  }, 60_000);

  it('un reintento tras el fallo, repetido, no duplica la anulación ni deja fallos', async () => {
    const { expedienteId } = await arrange();
    const remove = jest
      .spyOn(autoCreation, 'removeDraftForExpediente')
      .mockRejectedValueOnce(new Error('fallo transitorio sintético'));
    await discard(expedienteId);
    remove.mockRestore();

    await inTenant(() => expedienteService.retryConversionEvent(expedienteId, discarderId));
    await inTenant(() => expedienteService.retryConversionEvent(expedienteId, discarderId));

    const after = await state(expedienteId);
    expect(after).toMatchObject({ subscriber: SubscriberStatus.CANCELLED, failures: 0 });
    expect(await discardAudits(after.contracts[0]!.id)).toHaveLength(1);
  }, 60_000);

  const reactivate = (id: string) => inTenant(() => expedienteService.reactivate(id, actorId));

  it('R1: descartada desde «Instalación agendada» tras cancelar la visita, reactivar la deja en «Listo para instalación» con prospecto y contrato nuevo', async () => {
    const { expedienteId } = await arrange();
    await insertEvent(expedienteId, 'CANCELLED');
    await discard(expedienteId);
    await reactivate(expedienteId);

    expect(await state(expedienteId)).toMatchObject({
      expediente: ExpedienteStatus.LISTO_PARA_INSTALACION,
      subscriber: SubscriberStatus.PROSPECT,
      contracts: [
        { status: 'DRAFT', deleted: true },
        { status: 'DRAFT', deleted: false },
      ],
    });
    expect(
      await query(
        `SELECT to_status::text AS to_status FROM status_changes
          WHERE expediente_id = $1 AND from_status = 'DESCARTADO'`,
        [expedienteId],
      ),
    ).toEqual([{ to_status: ExpedienteStatus.LISTO_PARA_INSTALACION }]);

    // Un segundo ciclo, ya desde «Listo para instalación», tampoco choca con
    // uq_contracts_source_expediente.
    await discard(expedienteId);
    await reactivate(expedienteId);
    expect((await state(expedienteId)).contracts.map((contract) => contract.deleted)).toEqual([
      true,
      true,
      false,
    ]);
  }, 60_000);

  it('R1: con una visita agendada mientras estaba descartada conserva «Instalación agendada» y recupera el contrato, también por reintento', async () => {
    const { expedienteId } = await arrange();
    await discard(expedienteId);
    await insertEvent(expedienteId, 'SCHEDULED');
    const create = jest
      .spyOn(autoCreation, 'createForExpediente')
      .mockRejectedValueOnce(new Error('fallo transitorio sintético'));

    await reactivate(expedienteId);
    expect(await state(expedienteId)).toMatchObject({
      expediente: ExpedienteStatus.INSTALACION_AGENDADA,
      subscriber: SubscriberStatus.PROSPECT,
      contracts: [{ deleted: true }],
    });

    await expect(
      inTenant(() => expedienteService.retryConversionEvent(expedienteId, actorId)),
    ).resolves.toMatchObject({ retried: true, resolved: true });
    create.mockRestore();
    expect(await state(expedienteId)).toMatchObject({
      expediente: ExpedienteStatus.INSTALACION_AGENDADA,
      contracts: [{ deleted: true }, { status: 'DRAFT', deleted: false }],
    });
  }, 60_000);

  it('R1: con visita vigente y sin fallos, la propia reactivación recupera el contrato', async () => {
    const { expedienteId } = await arrange();
    await discard(expedienteId);
    await insertOrder(expedienteId, 'CREATED');
    await reactivate(expedienteId);
    expect(await state(expedienteId)).toMatchObject({
      expediente: ExpedienteStatus.INSTALACION_AGENDADA,
      subscriber: SubscriberStatus.PROSPECT,
      contracts: [{ deleted: true }, { status: 'DRAFT', deleted: false }],
    });
  }, 60_000);
});
