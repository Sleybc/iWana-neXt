import { createHmac, randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test, TestingModule } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import {
  AuditLog,
  dataSourceOptions,
  ExecutionOrderActivity,
  ExecutionOrderOutboxEvent,
  ExecutionOrderStatusTransition,
  NonRealizationCause,
  PlatformUser,
  runInTenantSchema,
  ScheduleEvent,
  ScheduleRescheduleLog,
  TenantContext,
  User,
  VisitRequest,
  WorkOrder,
  WorkOrderTask,
} from '@iwana/db';
import {
  canonicalizeCrmInstallationVisitEvent,
  ConsentStatus,
  ConsentType,
  CRM_INSTALLATION_VISIT_JOB_NAME,
  type CrmInstallationVisitEvent,
  ExpedienteStatus,
  NetworkType,
  SubscriberStatus,
  TenantStatus,
  UserRole,
  VatConcept,
  VatResponsibility,
  WfmWorkType,
  WorkOrderPriority,
  WorkOrderSourceContext,
} from '@iwana/shared';
import {
  decryptAes256Gcm,
  encryptAes256Gcm,
  parseEncryptionKeyHex,
} from '../../../../common/crypto/aes-gcm.util';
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
import { ScheduleConflictService } from '../../../wfm/services/schedule-conflict.service';
import { InstallationSchedulingReadAdapter } from '../installation-scheduling-read.adapter';
import { ScheduleEventsService } from '../../../wfm/services/schedule-events.service';
import { WorkOrdersService } from '../../../wfm/services/work-orders.service';
import { EXECUTION_ORDER_SCHEDULING_PORT } from '../../../tasks/ports/execution-order-scheduling.port';
import type { JwtPayload } from '../../../auth/interfaces/jwt-payload.interface';
import { InstallationStageSyncService } from '../../installation-stage/installation-stage-sync.service';
import { InstallationVisitEventsProcessor } from '../../installation-stage/installation-visit-events.processor';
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
import { CompletenessCalculator } from '../completeness-calculator.service';
import { CrmActorReadAdapter } from '../crm-actor-read.adapter';
import { ExpedienteSectionCompletenessService } from '../expediente-section-completeness.service';
import { ExpedienteService } from '../expediente.service';
import { StatusTransitionService } from '../status-transition.service';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../../packages/database/test/ephemeral-schema';
import { permissionsFor } from '../../../access-control/tests/role-permissions';

const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const schemaName = ephemeralSchemaName('tenant_mod05_descarte_');
const tenantId = randomUUID();
const tenantSlug = `mod05-descarte-${randomUUID().slice(0, 8)}`;
const actorId = '00000000-0000-4000-8000-0000000000d1';
// Quien descarta no es quien creó la oportunidad: la anulación queda a su nombre.
const discarderId = '00000000-0000-4000-8000-0000000000d2';
const systemActorId = '00000000-0000-0000-0000-000000000000';
const planId = '7d3f6b1e-2c4a-4e8b-9f10-5a6b7c8d9e05';
const encryptionKeyHex = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const hashKeyHex = 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789';
const encryptionKey = parseEncryptionKeyHex(encryptionKeyHex);
const signingKey = Buffer.alloc(32, 7);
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
 * de inyección también queda probado; solo se simulan el catálogo comercial y el correo. CA9: la
 * etapa sigue a la visita con las mismas piezas, la agenda real y su outbox.
 */
describeWithDb('Descarte y visita de instalación de la oportunidad — PostgreSQL real', () => {
  let moduleRef: TestingModule | undefined;
  let dataSource: DataSource;
  let tenantDataSource: DataSource | undefined;
  let subscribersService: SubscribersService;
  let expedienteService: ExpedienteService;
  let autoCreation: ContractAutoCreationService;
  let scheduleEvents: ScheduleEventsService;
  let visitEvents: InstallationVisitEventsProcessor;

  const inTenant = <T>(fn: () => Promise<T>) =>
    TenantContext.run({ tenantId, schemaName, tenantSlug }, fn);
  const query = <T>(sql: string, params: unknown[] = []) =>
    runInTenantSchema(dataSource, schemaName, (qr) => qr.query(sql, params)) as Promise<T>;
  const transition = (id: string, targetStatus: ExpedienteStatus, actor = actorId) =>
    inTenant(() =>
      expedienteService.transitionStatus(id, { targetStatus, reason: 'Motivo sintético' }, actor),
    );
  const discard = (id: string) => transition(id, ExpedienteStatus.DESCARTADO, discarderId);

  /** Oportunidad en «En cotización» con los requisitos para pasar a «Listo para instalación». */
  async function createQuoted(documentNumber?: string): Promise<ExpedienteRecord> {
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
        documentNumber ?? `79${randomUUID().replace(/\D/g, '').slice(0, 6).padEnd(6, '0')}`,
        encryptionKey,
      ),
      address: 'Dirección sintética de integración',
      municipality: 'Municipio sintético',
      phonePrimaryEncrypted: encryptAes256Gcm('3000000001', encryptionKey),
      feasibility: 'VIABLE',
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
    return expediente;
  }

  /**
   * Oportunidad con prospecto y contrato automático en borrador, en «Instalación agendada» o, sin
   * `scheduled`, en «Listo para instalación».
   */
  async function arrange(
    scheduled = true,
  ): Promise<{ expedienteId: string; subscriberId: string }> {
    const expediente = await createQuoted();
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
    if (scheduled) await transition(expediente.id, ExpedienteStatus.INSTALACION_AGENDADA);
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
            ScheduleEvent,
            ScheduleRescheduleLog,
            VisitRequest,
            WorkOrder,
            WorkOrderTask,
            NonRealizationCause,
            ExecutionOrderActivity,
            ExecutionOrderOutboxEvent,
            ExecutionOrderStatusTransition,
            AuditLog,
            User,
            PlatformUser,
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
      new SubscriberStatusTransitionService(dataSource, auditService, fiscal, privacyAuthorization),
      auditService,
      new PartyWriteAdapter(testConfig, new PrivacyMarksAdapter(dataSource)),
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
      Object.assign(new CrmActorReadAdapter(dataSource), {
        findById: async () => ({ id: actorId, name: 'Actor descarte', role: null }),
      }),
      eventEmitter,
      subscribersService,
      new LegalTextsService(dataSource, auditService),
      undefined,
      undefined,
      moduleRef.get(WfmInstallationVisitReadPort, { strict: false }),
    );

    scheduleEvents = new ScheduleEventsService(
      dataSource,
      { getTimezone: async () => 'UTC' } as never,
      {
        resolve: async () => ({ status: 'OPEN', startTime: '00:00', endTime: '23:59' }),
        resolveWithManager: async () => ({ status: 'OPEN', startTime: '00:00', endTime: '23:59' }),
      } as never,
      new ScheduleConflictService(dataSource),
      new WorkOrdersService(dataSource),
      { findExpedienteId: async () => null } as never,
      auditService,
      moduleRef.get(EXECUTION_ORDER_SCHEDULING_PORT, { strict: false }),
      {
        findAccountStateWithManager: async () => ({
          status: 'ACTIVE',
          role: 'TECHNICIAN',
          deletedAt: null,
        }),
      } as never,
      new InstallationSchedulingReadAdapter(),
    );
    visitEvents = new InstallationVisitEventsProcessor(
      {
        get: (key: string) =>
          key === 'INTERNAL_QUEUE_SIGNING_KEY' ? signingKey.toString('base64') : undefined,
      } as never,
      {
        findTenantLifecycleById: async (id: string) =>
          id === tenantId
            ? { id, slug: tenantSlug, schemaName, status: TenantStatus.ACTIVE, deletedAt: null }
            : null,
      } as never,
      new InstallationStageSyncService(
        dataSource,
        moduleRef.get(WfmInstallationVisitReadPort, { strict: false }),
        expedienteService,
      ),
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

  it('CA-7: un requisito borrado tras validar no cambia la etapa ni crea el suscriptor', async () => {
    const { id } = await createQuoted();
    const validator = new StatusTransitionService(
      dataSource,
      new CompletenessCalculator(dataSource, new ExpedienteSectionCompletenessService(), {
        findByExpedienteId: async () => [],
      } as never),
      {} as never,
    );
    await expect(
      inTenant(() => validator.validateTransition(id, ExpedienteStatus.LISTO_PARA_INSTALACION)),
    ).resolves.toMatchObject({ valid: true });
    await query(`UPDATE expediente_records SET address = NULL WHERE id = $1`, [id]);

    await expect(transition(id, ExpedienteStatus.LISTO_PARA_INSTALACION)).rejects.toMatchObject({
      status: 400,
      response: {
        code: 'INVALID_STATUS_TRANSITION',
        missingFields: ['Dirección: Dirección principal'],
      },
    });

    await expect(
      query('SELECT status::text AS status FROM expediente_records WHERE id = $1', [id]),
    ).resolves.toEqual([{ status: ExpedienteStatus.EN_COTIZACION }]);
    await expect(
      query('SELECT id FROM subscribers WHERE expediente_id = $1', [id]),
    ).resolves.toEqual([]);
  });

  it('CA-9: el suscriptor nuevo queda con la dirección y el documento de la oportunidad', async () => {
    const documentNumber = '7900000009';
    const { id } = await createQuoted(documentNumber);

    await transition(id, ExpedienteStatus.LISTO_PARA_INSTALACION);

    const [row] = await query<Array<{ address: string; city: string; document: string }>>(
      `SELECT s.address, s.city, p.document_number AS document
         FROM subscribers s JOIN party p ON p.id = s.party_id WHERE s.expediente_id = $1`,
      [id],
    );
    expect(row).toMatchObject({
      address: 'Dirección sintética de integración',
      city: 'Municipio sintético',
    });
    expect(decryptAes256Gcm(row!.document, encryptionKey)).toBe(documentNumber);
  });

  it('6.7: volver a autorizar el tratamiento quita el bloqueo que dejó la revocación', async () => {
    const { expedienteId } = await arrange();
    // Bloqueada por consentimiento: revocado o sin el mínimo vigente.
    const blocked = async () => {
      const found = await inTenant(() => expedienteService.findById(expedienteId));
      const readiness = (
        found as unknown as {
          provisioningReadiness: { message: string; missingRequirements: string[] };
        }
      ).provisioningReadiness;
      return (
        readiness.message.includes('consentimiento') ||
        readiness.missingRequirements.includes('Consentimientos mínimos vigentes')
      );
    };
    const authorize = (consentType: ConsentType) =>
      inTenant(() =>
        expedienteService.createConsent(
          expedienteId,
          { consentType, status: ConsentStatus.ACEPTADO, channel: 'WEB' } as never,
          actorId,
          null,
        ),
      );
    Object.assign(expedienteService, {
      privacyPurposeReadPort: {
        enabledPurposes: async () => ['TRATAMIENTO_CONTRACTUAL', 'CONTACTO_COMERCIAL'],
      },
    });
    await query(`UPDATE expediente_records SET identity_verified = 'VERIFIED' WHERE id = $1`, [
      expedienteId,
    ]);
    expect(await blocked()).toBe(false);
    const [consent] = await query<Array<{ id: string }>>(
      'SELECT id::text AS id FROM consent_records WHERE expediente_id = $1',
      [expedienteId],
    );

    // Con suscriptor el retiro ya no se hace aquí.
    await expect(
      inTenant(() =>
        expedienteService.revokeConsent(expedienteId, consent!.id, 'Motivo sintético', actorId),
      ),
    ).rejects.toMatchObject({ response: { code: 'CONSENT_MANAGED_BY_SUBSCRIBER' } });
    // Oportunidad que ya quedó marcada antes de esa regla: volver a autorizar debe desbloquearla.
    await query(
      `UPDATE consent_records SET status = 'RECHAZADO', accepted = false, revoked_at = now()
        WHERE id = $1`,
      [consent!.id],
    );
    await query('UPDATE expediente_records SET data_consent_revoked = true WHERE id = $1', [
      expedienteId,
    ]);
    expect(await blocked()).toBe(true);

    await authorize(ConsentType.CONTACTO_COMERCIAL);
    expect(await blocked()).toBe(true);

    await authorize(ConsentType.TRATAMIENTO_DATOS);
    expect(await blocked()).toBe(false);
  });

  it('6.8: descartada y cliente activo no vuelven a una etapa abierta; reactivar y descartar siguen', async () => {
    const { expedienteId } = await arrange(false);
    const toReady = () => transition(expedienteId, ExpedienteStatus.LISTO_PARA_INSTALACION);
    const closed = { response: { code: 'EXPEDIENTE_STAGE_CLOSED' } };

    await discard(expedienteId);
    await expect(toReady()).rejects.toMatchObject(closed);

    await inTenant(() => expedienteService.reactivate(expedienteId, actorId));
    expect((await state(expedienteId)).expediente).toBe(ExpedienteStatus.LISTO_PARA_INSTALACION);

    await query(`UPDATE expediente_records SET status = 'CLIENTE_ACTIVO' WHERE id = $1`, [
      expedienteId,
    ]);
    await expect(toReady()).rejects.toMatchObject(closed);

    await discard(expedienteId);
    expect((await state(expedienteId)).expediente).toBe(ExpedienteStatus.DESCARTADO);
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

  describe('CA9: la etapa sigue a la visita de instalación', () => {
    const dispatcher: JwtPayload = {
      sub: actorId,
      email: 'agenda@example.invalid',
      role: UserRole.NOC,
      tenantId,
      schemaName,
      jti: '00000000-0000-4000-8000-0000000000d3',
      type: 'tenant',
    };
    const deliver = (event: CrmInstallationVisitEvent) =>
      visitEvents.process({
        name: CRM_INSTALLATION_VISIT_JOB_NAME,
        data: {
          tenantId,
          envelope: event,
          signature: createHmac('sha256', signingKey)
            .update(canonicalizeCrmInstallationVisitEvent(tenantId, event))
            .digest('hex'),
        },
      } as never);
    /** Avisos que el worker reenviaría a CRM: lo que MOD11 dejó en su outbox, en orden. */
    const outbox = (expedienteId: string) =>
      query<Array<Omit<CrmInstallationVisitEvent, 'occurredAt'> & { occurredAt: Date }>>(
        `SELECT o.event_id::text AS "eventId", o.event_type AS "eventType",
                o.aggregate_id::text AS "executionOrderId", eo.origin_ref_id AS "expedienteId",
                o.aggregate_version AS "aggregateVersion", o.occurred_at AS "occurredAt"
           FROM execution_order_outbox_events o JOIN execution_orders eo ON eo.id = o.aggregate_id
          WHERE eo.origin_ref_id = $1 AND eo.origin_context = 'CRM'
          ORDER BY eo.created_at, o.aggregate_version`,
        [expedienteId],
      ).then((rows) =>
        rows.map(
          (row): CrmInstallationVisitEvent => ({
            ...row,
            occurredAt: row.occurredAt.toISOString(),
          }),
        ),
      );
    const deliverLast = async (expedienteId: string) =>
      deliver((await outbox(expedienteId)).at(-1)!);
    const historyOf = (expedienteId: string) =>
      query<Array<{ from: string; to: string; reason: string }>>(
        `SELECT from_status::text AS "from", to_status::text AS "to", reason FROM status_changes
          WHERE expediente_id = $1 ORDER BY changed_at`,
        [expedienteId],
      );
    const visitHistory = async (expedienteId: string) => (await historyOf(expedienteId)).slice(1);
    const scheduled = {
      from: 'LISTO_PARA_INSTALACION',
      to: 'INSTALACION_AGENDADA',
      reason: 'Visita de instalación agendada.',
    };
    const returned = (reason: string) => ({
      from: 'INSTALACION_AGENDADA',
      to: 'LISTO_PARA_INSTALACION',
      reason,
    });

    let day = 2;
    function window() {
      day += 1;
      const start = new Date();
      start.setUTCDate(start.getUTCDate() + day);
      start.setUTCHours(15, 0, 0, 0);
      return {
        scheduledStartAt: start.toISOString(),
        scheduledEndAt: new Date(start.getTime() + 3_600_000).toISOString(),
      };
    }
    const schedule = (expedienteId: string) =>
      inTenant(() =>
        scheduleEvents.create(
          {
            type: WfmWorkType.INSTALLATION,
            title: 'Visita sintética',
            ...window(),
            assignedUserId: actorId,
            expedienteId,
            workOrder: {
              type: WfmWorkType.INSTALLATION,
              priority: WorkOrderPriority.NORMAL,
              sourceContext: WorkOrderSourceContext.CRM,
              sourceRef: expedienteId,
              summary: 'Instalación sintética',
            },
          },
          dispatcher,
          [...permissionsFor(dispatcher)],
        ),
      );
    const cancelVisit = (eventId: string) =>
      inTenant(() => scheduleEvents.cancel(eventId, dispatcher));
    async function insertCause(label: string): Promise<string> {
      const [cause] = await query<Array<{ id: string }>>(
        `INSERT INTO non_realization_causes (tenant_id, code, label, category)
         VALUES ($1, $2, $3, 'CUSTOMER') RETURNING id::text AS id`,
        [tenantId, `CAUSA-${randomUUID().slice(0, 8)}`, label],
      );
      return cause!.id;
    }
    async function failVisit(eventId: string, expedienteId: string, causeId: string | null) {
      await query(
        `INSERT INTO visit_requests
           (tenant_id, status, origin_context, origin_ref, work_type, priority, title,
            expediente_id, schedule_event_id, requested_by_user_id)
         VALUES ($1, 'SCHEDULED', 'CRM', $2::text, 'INSTALLATION', 'NORMAL', 'Solicitud sintética',
                 $2::uuid, $3, $4)`,
        [tenantId, expedienteId, eventId, actorId],
      );
      await inTenant(() =>
        scheduleEvents.moveToPending(
          eventId,
          {
            intent: 'FAILED_ATTEMPT',
            failureCause: 'CUSTOMER',
            failureReason: 'Texto libre que no sale de la agenda',
            nonRealizationCauseId: causeId,
          },
          dispatcher,
        ),
      );
    }
    /** Cierre en campo ya proyectado en la agenda por el worker, con su aviso. */
    async function closeOrder(
      event: ScheduleEvent,
      expedienteId: string,
      status: 'NOT_EXECUTED' | 'COMPLETED',
      reason: string,
    ): Promise<CrmInstallationVisitEvent> {
      const orderId = event.executionOrderId!;
      await query('UPDATE execution_orders SET status = $2, version = version + 1 WHERE id = $1', [
        orderId,
        status,
      ]);
      await query(
        `INSERT INTO execution_order_status_transitions
           (tenant_id, execution_order_id, from_status, to_status, changed_at, changed_by, reason)
         VALUES ($1, $2, 'IN_PROGRESS', $3, now(), $4, $5)`,
        [tenantId, orderId, status, actorId, reason],
      );
      await query('UPDATE schedule_events SET status = $2 WHERE id = $1', [
        event.id,
        status === 'COMPLETED' ? 'COMPLETED' : 'CANCELLED',
      ]);
      return {
        eventId: randomUUID(),
        eventType: 'ExecutionOrderClosedV1',
        executionOrderId: orderId,
        expedienteId,
        aggregateVersion: 9,
        occurredAt: new Date().toISOString(),
      };
    }

    it('agendar, cancelar y volver a agendar mueven la etapa sin duplicar suscriptor ni contrato', async () => {
      const { expedienteId } = await arrange(false);
      const before = await state(expedienteId);

      const first = await schedule(expedienteId);
      await expect(deliverLast(expedienteId)).resolves.toBe('SCHEDULED');
      expect((await state(expedienteId)).expediente).toBe('INSTALACION_AGENDADA');

      await inTenant(async () => {
        const current = await scheduleEvents.getById(first.id, dispatcher, []);
        await scheduleEvents.reschedule(
          first.id,
          {
            ...window(),
            reason: 'Cambio sintético',
            expectedUpdatedAt: current.updatedAt.toISOString(),
          },
          dispatcher,
        );
      });
      await expect(deliverLast(expedienteId)).resolves.toBe('NO_CHANGE');

      await cancelVisit(first.id);
      await expect(deliverLast(expedienteId)).resolves.toBe('RETURNED');
      expect(await state(expedienteId)).toEqual(before);
      // El retroceso queda a nombre del sistema, legible en la línea de tiempo y en la auditoría.
      const timeline = await inTenant(() =>
        expedienteService.getTimelinePage(expedienteId, 1, 20, 'pipeline'),
      );
      expect(timeline.data.events[0]).toMatchObject({
        toStatus: 'LISTO_PARA_INSTALACION',
        actor: { userId: systemActorId, name: 'Sistema', role: null },
      });
      expect(
        await query(
          `SELECT user_id::text AS "userId", new_value->>'toStatus' AS "to",
                  new_value->>'systemActor' AS "systemActor"
             FROM audit_logs
            WHERE entity_type = 'ExpedienteRecord' AND entity_id = $1 AND new_value ? 'toStatus'
            ORDER BY created_at`,
          [expedienteId],
        ),
      ).toEqual([
        { userId: actorId, to: 'LISTO_PARA_INSTALACION', systemActor: null },
        { userId: null, to: 'INSTALACION_AGENDADA', systemActor: 'installation-stage-sync' },
        { userId: null, to: 'LISTO_PARA_INSTALACION', systemActor: 'installation-stage-sync' },
      ]);
      const [subscribers] = await query<Array<{ total: number }>>(
        'SELECT count(*)::int AS total FROM subscribers WHERE expediente_id = $1',
        [expedienteId],
      );
      expect(subscribers!.total).toBe(1);

      await schedule(expedienteId);
      await expect(deliverLast(expedienteId)).resolves.toBe('SCHEDULED');

      expect((await outbox(expedienteId)).map((event) => event.eventType)).toEqual([
        'VisitScheduledV1',
        'VisitWindowChangedV1',
        'ExecutionOrderCancelledV1',
        'VisitScheduledV1',
      ]);
      expect(await visitHistory(expedienteId)).toEqual([
        scheduled,
        returned('Visita cancelada.'),
        scheduled,
      ]);
      expect(
        await query(
          `SELECT changed_by::text AS "changedBy" FROM status_changes
            WHERE expediente_id = $1 ORDER BY changed_at`,
          [expedienteId],
        ),
      ).toEqual(
        [actorId, systemActorId, systemActorId, systemActorId].map((changedBy) => ({ changedBy })),
      );
      expect(
        await query(
          'SELECT 1 FROM crm_conversion_failures WHERE expediente_id = $1 AND resolved_at IS NULL',
          [expedienteId],
        ),
      ).toEqual([]);
    }, 60_000);

    it('un intento fallido con causa de catálogo devuelve la etapa con su etiqueta y sin el texto libre', async () => {
      const { expedienteId } = await arrange();
      const event = await schedule(expedienteId);
      await failVisit(event.id, expedienteId, await insertCause('Cliente ausente'));

      await expect(deliverLast(expedienteId)).resolves.toBe('RETURNED');
      expect((await historyOf(expedienteId)).at(-1)).toEqual(
        returned('Instalación no realizada: Cliente ausente.'),
      );
    }, 60_000);

    it('un cierre en campo como no ejecutada toma la causa elegida del catálogo', async () => {
      const { expedienteId } = await arrange();
      const causeId = await insertCause('Acometida no disponible');
      const closed = await closeOrder(
        await schedule(expedienteId),
        expedienteId,
        'NOT_EXECUTED',
        causeId.toUpperCase(),
      );
      await expect(deliver(closed)).resolves.toBe('RETURNED');
      expect((await historyOf(expedienteId)).at(-1)).toEqual(
        returned('Instalación no realizada: Acometida no disponible.'),
      );
    }, 60_000);

    it('un motivo de cierre en texto libre nunca llega al historial', async () => {
      const { expedienteId } = await arrange();
      const closed = await closeOrder(
        await schedule(expedienteId),
        expedienteId,
        'NOT_EXECUTED',
        'Texto libre sintético',
      );
      await expect(deliver(closed)).resolves.toBe('RETURNED');
      expect((await historyOf(expedienteId)).at(-1)).toEqual(returned('Instalación no realizada.'));
    }, 60_000);

    it('una instalación ejecutada no mueve la etapa: la cierra la activación del servicio', async () => {
      const { expedienteId } = await arrange();
      const closed = await closeOrder(
        await schedule(expedienteId),
        expedienteId,
        'COMPLETED',
        'EXECUTED',
      );
      await expect(deliver(closed)).resolves.toBe('NO_CHANGE');
      expect((await state(expedienteId)).expediente).toBe('INSTALACION_AGENDADA');
    }, 60_000);

    it('avisos desordenados y repetidos convergen al estado real sin duplicar historial', async () => {
      const { expedienteId } = await arrange(false);
      const first = await schedule(expedienteId);
      await cancelVisit(first.id);
      await schedule(expedienteId);
      const events = await outbox(expedienteId);
      expect(events).toHaveLength(3);

      // La cancelación llega después de la visita nueva, y todo se entrega dos veces.
      for (const event of [events[2]!, events[1]!, events[0]!, ...events]) await deliver(event);

      expect((await state(expedienteId)).expediente).toBe('INSTALACION_AGENDADA');
      expect(await visitHistory(expedienteId)).toEqual([scheduled]);
    }, 60_000);

    it('avisos simultáneos dejan un solo cambio de etapa', async () => {
      const { expedienteId } = await arrange(false);
      await schedule(expedienteId);
      const [event] = await outbox(expedienteId);
      await Promise.all([deliver(event!), deliver(event!), deliver(event!)]);
      expect(await visitHistory(expedienteId)).toEqual([scheduled]);
    }, 60_000);

    it('una visita agendada mientras se aplica la cancelación deja la etapa agendada', async () => {
      const { expedienteId } = await arrange();
      await cancelVisit((await schedule(expedienteId)).id);
      const port = moduleRef!.get(WfmInstallationVisitReadPort, { strict: false });
      let raced = false;
      const slow = new InstallationStageSyncService(
        dataSource,
        {
          getInstallationVisitProgress: async (id: string) => {
            const seen = await port.getInstallationVisitProgress(id);
            if (!raced) {
              raced = true;
              // La visita nueva y su aviso caben entre la lectura y el cambio de etapa.
              await schedule(expedienteId);
              await expect(deliverLast(expedienteId)).resolves.toBe('NO_CHANGE');
            }
            return seen;
          },
        } as never,
        expedienteService,
      );

      await expect(inTenant(() => slow.sync(expedienteId))).resolves.toBe('SCHEDULED');

      expect((await state(expedienteId)).expediente).toBe('INSTALACION_AGENDADA');
      expect((await visitHistory(expedienteId)).slice(-2)).toEqual([
        returned('Visita cancelada.'),
        scheduled,
      ]);
    }, 60_000);

    it('la ruta de usuario solo pasa a «Instalación agendada» con una visita vigente', async () => {
      const { expedienteId } = await arrange(false);
      await query(
        'UPDATE expediente_records SET ticket_id = $2, work_order_id = $3 WHERE id = $1',
        [expedienteId, randomUUID(), randomUUID()],
      );
      const route = new StatusTransitionService(
        dataSource,
        {} as never,
        moduleRef!.get(WfmInstallationVisitReadPort, { strict: false }),
      );
      const validate = () =>
        inTenant(() =>
          route.validateTransition(expedienteId, ExpedienteStatus.INSTALACION_AGENDADA),
        );
      const required = { response: { code: 'EXPEDIENTE_INSTALLATION_VISIT_REQUIRED' } };

      await expect(validate()).rejects.toMatchObject(required);
      const event = await schedule(expedienteId);
      await expect(validate()).resolves.toEqual({ valid: true });
      await cancelVisit(event.id);
      await expect(validate()).rejects.toMatchObject(required);
    }, 60_000);

    it.each(['portal y luego aviso', 'aviso y luego portal', 'a la vez'])(
      'convive con el portal: %s dejan un solo cambio de etapa',
      async (order) => {
        const { expedienteId } = await arrange(false);
        await schedule(expedienteId);
        const portal = () => transition(expedienteId, ExpedienteStatus.INSTALACION_AGENDADA);
        const signal = () => deliverLast(expedienteId);

        if (order === 'a la vez') await Promise.all([portal(), signal()]);
        else if (order.startsWith('portal')) await portal().then(signal);
        else await signal().then(portal);

        expect((await state(expedienteId)).expediente).toBe('INSTALACION_AGENDADA');
        expect(await visitHistory(expedienteId)).toHaveLength(1);
      },
      60_000,
    );

    it.each(['CLIENTE_ACTIVO', 'DESCARTADO'])(
      'una oportunidad en %s no se mueve al agendar ni al cancelar',
      async (status) => {
        const { expedienteId } = await arrange();
        const move = () =>
          query('UPDATE expediente_records SET status = $2 WHERE id = $1', [expedienteId, status]);
        // Una oportunidad descartada ya no admite visitas nuevas (MOD05 §5.1): se descarta después.
        const scheduleFirst = status === 'DESCARTADO' ? await schedule(expedienteId) : null;
        await move();
        const before = await historyOf(expedienteId);
        const event = scheduleFirst ?? (await schedule(expedienteId));
        await expect(deliverLast(expedienteId)).resolves.toBe('NO_CHANGE');
        await cancelVisit(event.id);
        await expect(deliverLast(expedienteId)).resolves.toBe('NO_CHANGE');
        expect((await state(expedienteId)).expediente).toBe(status);
        expect(await historyOf(expedienteId)).toEqual(before);
      },
      60_000,
    );
  });
});
